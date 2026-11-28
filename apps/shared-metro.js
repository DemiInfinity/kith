// Shared Metro set-up for the React Native apps in this monorepo (apps/desktop, apps/mobile).
//
// Each app has its own node_modules: its react and react-native versions differ from the web
// client's (at the repo root) and from each other's. packages/core and packages/ui are used from
// source and have no node_modules of their own. So a bare import in a shared package ("react",
// "react-native", "@kith/core") is resolved as if it were made from inside the app: there's exactly
// one React in each bundle, the app's own, never the web client's at the root.
// Relative imports inside the packages resolve normally.

const path = require("path");

/** @param {import("metro-config").InputConfigT} config @param {string} appDir */
function withKithPackages(config, appDir) {
  const repo = path.resolve(appDir, "../..");
  const inApp = (p) => p.startsWith(appDir + path.sep);
  const appEntry = path.join(appDir, "package.json");
  const previous = config.resolver && config.resolver.resolveRequest;
  return {
    ...config,
    watchFolders: [...(config.watchFolders || []), path.join(repo, "packages")],
    resolver: {
      ...config.resolver,
      nodeModulesPaths: [path.join(appDir, "node_modules")],
      resolveRequest(context, moduleName, platform) {
        const bare = !moduleName.startsWith(".") && !path.isAbsolute(moduleName);
        const ctx = bare && !inApp(context.originModulePath) ? { ...context, originModulePath: appEntry } : context;
        return previous ? previous(ctx, moduleName, platform) : ctx.resolveRequest(ctx, moduleName, platform);
      },
    },
  };
}

module.exports = { withKithPackages };
