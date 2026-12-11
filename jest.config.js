module.exports = {
  moduleNameMapper: {
    '^lottie-react-native$': '<rootDir>/testUtils/lottieMock.js',
    '^\\./firebaseConfig$': '<rootDir>/scripts/jest-firebase-config.cjs',
  },
  preset: '@react-native/jest-preset',
};
