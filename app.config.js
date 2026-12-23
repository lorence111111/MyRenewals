const isWindows = process.platform === 'win32';

module.exports = ({ config }) => ({
  ...config,
  plugins: [
    ...(config.plugins ?? []),
    [
      'expo-build-properties',
      {
        android: isWindows ? { cmakeVersion: '3.31.6' } : {},
      },
    ],
  ],
});