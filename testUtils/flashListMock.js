// Jest has no Fabric layout pass. Delegate cell rendering to the RN list mock
// while keeping a distinct component for checking which implementation Home chose.
const React = require('react');
const {FlatList} = require('react-native');
const FlashList = React.forwardRef((props, ref) => React.createElement(FlatList, {...props, ref}));
module.exports = {FlashList};
