const React = require('react');
const {View} = require('react-native');

module.exports = React.forwardRef(function LottieMock(props, ref) {
  React.useImperativeHandle(ref, () => ({play: jest.fn(), reset: jest.fn()}), []);
  return React.createElement(View, props);
});
