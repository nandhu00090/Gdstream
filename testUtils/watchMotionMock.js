// Jest has no UI runtime. Keep the real gesture callbacks and animated style
// calculations, with synchronous completion for springs and bridge callbacks.
const React = require('react');
const {View, Text} = require('react-native');

function animate(to, _options, finished) {
  finished?.(true);
  return to;
}

function Pan() {
  const gesture = {};
  for (const key of ['enabled', 'withTestId', 'maxPointers', 'minDistance', 'activeOffsetY',
    'failOffsetX', 'failOffsetY', 'hitSlop', 'activeOffsetX', 'onTouchesDown', 'onTouchesMove', 'onBegin', 'onStart', 'onUpdate', 'onEnd']) {
    gesture[key] = value => {
      gesture.config[key] = value;
      return gesture;
    };
  }
  gesture.config = {};
  return gesture;
}

module.exports = {
  View, Text,
  createAnimatedComponent: component => component,
  useAnimatedProps: fn => fn(),
  Easing: require('react-native').Easing,
  Gesture: {Pan, Race: (...gestures) => ({config: gestures[0].config, gestures})},
  GestureDetector: ({children}) => children,
  ReduceMotion: {Never: 'never'},
  useSharedValue: value => React.useRef({value}).current,
  useAnimatedStyle: fn => Object.defineProperties({}, Object.fromEntries(
    Object.keys(fn()).map(key => [key, {enumerable: true, get: () => fn()[key]}]))),
  cancelAnimation: () => {},
  withSpring: jest.fn(animate),
  withTiming: jest.fn(animate),
  scheduleOnRN: (fn, ...args) => fn(...args),
  runOnUISync: (fn, ...args) => fn(...args),
  scheduleOnUI: (fn, ...args) => fn(...args),
};
