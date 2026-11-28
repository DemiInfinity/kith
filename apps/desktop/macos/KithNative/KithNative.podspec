Pod::Spec.new do |s|
  s.name         = "KithNative"
  s.version      = "0.1.0"
  s.summary      = "Kith's own native module for the desktop app: Keychain, randomness, the sign-in sheet."
  s.license      = "AGPL-3.0-only"
  s.homepage     = "https://github.com/kith"
  s.author       = "Kith"
  s.source       = { :path => "." }
  s.platforms    = { :osx => "14.0" }
  s.source_files = "*.{h,m,mm,swift}"
  s.frameworks   = "AuthenticationServices", "Security", "AppKit"
  s.dependency "React-Core"
end
