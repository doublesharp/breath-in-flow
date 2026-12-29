import { contextBridge } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  isElectron: true,
});

declare global {
  interface Window {
    electronAPI?: {
      platform: string;
      isElectron: boolean;
    };
  }
}
