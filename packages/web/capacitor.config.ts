import type { CapacitorConfig } from '@capacitor/cli';
import { KeyboardResize } from '@capacitor/keyboard';

const config: CapacitorConfig = {
  appId: 'com.breathinflow.app',
  appName: 'Breath in Flow',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  ios: {
    // The page pads itself for the notch and the home indicator. With system insets as well, turning
    // the phone leaves a strip of background and pushes the header down.
    contentInset: 'never',
    backgroundColor: '#103d35',
  },
  android: {
    backgroundColor: '#103d35',
    allowMixedContent: false,
  },
  plugins: {
    // The splash and Android's solid bars are dark green, so both start with light icons.
    SystemBars: { style: 'DARK' },
    // See makeRoomForKeyboard in src/utils/inputMethods.ts.
    Keyboard: { resize: KeyboardResize.None },
  },
};

export default config;
