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
};

export default config;
