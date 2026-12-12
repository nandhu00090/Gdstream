module.exports = {
  moduleNameMapper: {
    '^@shopify/flash-list$': '<rootDir>/testUtils/flashListMock.js',
    '^@nguyenduy1412/react-native-blur$': '<rootDir>/testUtils/blurMock.js',
    '^lottie-react-native$': '<rootDir>/testUtils/lottieMock.js',
    '^\\./firebaseConfig$': '<rootDir>/scripts/jest-firebase-config.cjs',
  },
  preset: '@react-native/jest-preset',
};
