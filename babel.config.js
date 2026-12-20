module.exports = api => ({
  presets: ['module:@react-native/babel-preset'],
  plugins: api.env('test') ? [] : ['react-native-worklets/plugin'],
});
