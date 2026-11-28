// Metro for the phone app: Expo's defaults, plus packages/ from source with this app's own React
// (see ../shared-metro.js).

const { getDefaultConfig } = require("expo/metro-config");
const { withKithPackages } = require("../shared-metro");

module.exports = withKithPackages(getDefaultConfig(__dirname), __dirname);
