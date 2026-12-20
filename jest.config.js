module.exports = {
  moduleNameMapper: {
    '^react-native-(gesture-handler|reanimated|worklets)$': '<rootDir>/testUtils/watchMotionMock.js',
    '^@shopify/flash-list$': '<rootDir>/testUtils/flashListMock.js',
    '^@nguyenduy1412/react-native-blur$': '<rootDir>/testUtils/blurMock.js',
    '^lottie-react-native$': '<rootDir>/testUtils/lottieMock.js',
    '^\\./firebaseConfig$': '<rootDir>/scripts/jest-firebase-config.cjs',
  },
  preset: '@react-native/jest-preset',
};
