// Keep the Lottie view and its props inspectable without loading the native renderer.
jest.mock('lottie-react-native', () => ({__esModule: true, default: 'LottieView'}));
