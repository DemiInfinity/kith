// KithNative: the parts of the Mac the desktop app needs for its first slice.
//
//   randomBytes      SecRandomCopyBytes, for the sign-in verifier.
//   keychain*        The server address and the session token, as generic passwords in the
//                    login Keychain under this app's bundle id (never in plain files).
//   startAuthSession ASWebAuthenticationSession: the sign-in page in the person's browser (so
//                    passkeys work), closed when it reaches the app's own scheme.
//   fixedServer/app  Constants from Info.plist (KithServer, KithApp), so a build can have its
//                    server baked in and say which app it is.
//
// The rest of the Tauri app's native features (EventKit, Kokoro, notifications, music, files,
// the mini call window, the global shortcut) come over as more modules here, phase by phase
// (docs/react-native.md).

#import <AppKit/AppKit.h>
#import <AuthenticationServices/AuthenticationServices.h>
#import <Security/Security.h>
#import <React/RCTBridgeModule.h>

@interface KithNative : NSObject <RCTBridgeModule, ASWebAuthenticationPresentationContextProviding>
@property (nonatomic, strong) ASWebAuthenticationSession *authSession;
@end

@implementation KithNative

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup { return NO; }

- (NSDictionary *)constantsToExport
{
  NSDictionary *info = [[NSBundle mainBundle] infoDictionary];
  NSString *server = [info[@"KithServer"] isKindOfClass:[NSString class]] ? info[@"KithServer"] : @"";
  NSString *app = [info[@"KithApp"] isEqualToString:@"parent"] ? @"parent" : @"child";
  return @{ @"fixedServer": server, @"app": app };
}

#pragma mark - Randomness

RCT_EXPORT_METHOD(randomBytes:(nonnull NSNumber *)count resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)
{
  NSUInteger n = MIN(MAX(count.unsignedIntegerValue, 1u), 1024u);
  NSMutableData *data = [NSMutableData dataWithLength:n];
  if (SecRandomCopyBytes(kSecRandomDefault, n, data.mutableBytes) != errSecSuccess) {
    reject(@"random", @"No random bytes", nil);
    return;
  }
  resolve([data base64EncodedStringWithOptions:0]);
}

#pragma mark - Keychain

// The data-protection keychain (tied to the app's team, no "allow access" prompts after an update)
// needs a Developer ID signature with a keychain group. An ad hoc build doesn't have one, so it
// falls back to the login keychain, where the item's access list names this app.
static BOOL KithDataProtectionKeychain(void)
{
  static BOOL ok;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    NSDictionary *probe = @{
      (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
      (__bridge id)kSecAttrService: @"app.kith.desktop.probe",
      (__bridge id)kSecUseDataProtectionKeychain: @YES,
      (__bridge id)kSecMatchLimit: (__bridge id)kSecMatchLimitOne,
    };
    ok = SecItemCopyMatching((__bridge CFDictionaryRef)probe, NULL) != errSecMissingEntitlement;
  });
  return ok;
}

- (NSMutableDictionary *)keychainQuery:(NSString *)key
{
  NSString *service = [[NSBundle mainBundle] bundleIdentifier] ?: @"app.kith.desktop";
  NSMutableDictionary *q = [@{
    (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService: service,
    (__bridge id)kSecAttrAccount: key,
  } mutableCopy];
  if (KithDataProtectionKeychain()) q[(__bridge id)kSecUseDataProtectionKeychain] = @YES;
  return q;
}

RCT_EXPORT_METHOD(keychainGet:(NSString *)key resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)
{
  NSMutableDictionary *q = [self keychainQuery:key];
  q[(__bridge id)kSecReturnData] = @YES;
  q[(__bridge id)kSecMatchLimit] = (__bridge id)kSecMatchLimitOne;
  CFTypeRef out = NULL;
  OSStatus st = SecItemCopyMatching((__bridge CFDictionaryRef)q, &out);
  if (st == errSecItemNotFound) { resolve([NSNull null]); return; }
  if (st != errSecSuccess) { reject(@"keychain", [NSString stringWithFormat:@"Keychain read failed (%d)", (int)st], nil); return; }
  NSData *data = (__bridge_transfer NSData *)out;
  resolve([[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: [NSNull null]);
}

RCT_EXPORT_METHOD(keychainSet:(NSString *)key value:(NSString *)value resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)
{
  NSMutableDictionary *q = [self keychainQuery:key];
  SecItemDelete((__bridge CFDictionaryRef)q);
  q[(__bridge id)kSecValueData] = [value dataUsingEncoding:NSUTF8StringEncoding];
  // Only on this Mac, only while it's unlocked; never synced through iCloud Keychain. (The login
  // keychain never syncs anyway; the attribute is for the data-protection one.)
  if (KithDataProtectionKeychain()) q[(__bridge id)kSecAttrAccessible] = (__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly;
  OSStatus st = SecItemAdd((__bridge CFDictionaryRef)q, NULL);
  if (st != errSecSuccess) { reject(@"keychain", [NSString stringWithFormat:@"Keychain write failed (%d)", (int)st], nil); return; }
  resolve([NSNull null]);
}

RCT_EXPORT_METHOD(keychainDelete:(NSString *)key resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)
{
  SecItemDelete((__bridge CFDictionaryRef)[self keychainQuery:key]);
  resolve([NSNull null]);
}

#pragma mark - Sign-in sheet

RCT_EXPORT_METHOD(startAuthSession:(NSString *)urlString callbackScheme:(NSString *)scheme resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)
{
  NSURL *url = [NSURL URLWithString:urlString];
  NSString *s = url.scheme.lowercaseString;
  // Only the Kith server's own sign-in page, over https (or http at home, as the app allows).
  if (!url || !([s isEqualToString:@"https"] || [s isEqualToString:@"http"])) { reject(@"auth", @"Bad sign-in address", nil); return; }
  if (!([scheme isEqualToString:@"kith"] || [scheme isEqualToString:@"kith-parent"])) { reject(@"auth", @"Bad callback scheme", nil); return; }
  dispatch_async(dispatch_get_main_queue(), ^{
    [self.authSession cancel];
    __weak KithNative *weakSelf = self;
    ASWebAuthenticationSession *session = [[ASWebAuthenticationSession alloc] initWithURL:url callbackURLScheme:scheme
      completionHandler:^(NSURL *callbackURL, NSError *error) {
        weakSelf.authSession = nil;
        if (callbackURL) { resolve(callbackURL.absoluteString); return; }
        if (error.code == ASWebAuthenticationSessionErrorCodeCanceledLogin) { resolve([NSNull null]); return; }
        reject(@"auth", error.localizedDescription ?: @"Signing in didn't work", error);
      }];
    session.presentationContextProvider = self;
    // Share the browser's sign-in (Pocket ID's passkey session), like signing in on the web.
    session.prefersEphemeralWebBrowserSession = NO;
    self.authSession = session;
    if (![session start]) { self.authSession = nil; reject(@"auth", @"Couldn't open the sign-in window", nil); }
  });
}

- (ASPresentationAnchor)presentationAnchorForWebAuthenticationSession:(ASWebAuthenticationSession *)session
{
  return NSApp.keyWindow ?: NSApp.windows.firstObject;
}

@end
