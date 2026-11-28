// Metro for the desktop app: React Native's defaults, plus packages/ from source with this app's
// own React (see ../shared-metro.js). The CLI's platform plugin (from react-native-macos's
// react-native.config.js) maps "react-native" to react-native-macos for the macOS bundle.

const { getDefaultConfig, mergeConfig } = require("@react-native/metro-config");
const { withKithPackages } = require("../shared-metro");

module.exports = withKithPackages(mergeConfig(getDefaultConfig(__dirname), {}), __dirname);
