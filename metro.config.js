const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * @type {import('@react-native/metro-config').MetroConfig}
 */
require('./scripts/build-config.cjs').writeFirebase();
const config = {resolver: {blockList: [/[/\\]\.onyx-build[/\\]/, /[/\\]\.env(?:\..*)?$/, /\.keystore$/]}};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
