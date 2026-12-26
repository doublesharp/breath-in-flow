import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.breathinflow.app',
  appName: 'Breath in Flow',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  ios: {
    // iOS specific settings
    contentInset: 'automatic',
    backgroundColor: '#103d35',
  },
  android: {
    // Android specific settings
    backgroundColor: '#103d35',
    allowMixedContent: false,
  },
  plugins: {
    // The splash and Android's solid bars are dark green, so both start with light icons.
    SystemBars: { style: 'DARK' },
  },
};

export default config;
