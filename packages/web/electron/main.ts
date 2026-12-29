import { app, BrowserWindow, dialog, shell, screen } from 'electron';
import { join } from 'path';
import { pathToFileURL } from 'url';

// The built directory structure
//
// ├─┬ dist-electron
// │ ├─┬ main
// │ │ └── main.js       > Electron-Main
// │ └─┬ preload
// │   └── preload.js    > Preload-Scripts
// ├─┬ dist
// │ └── index.html      > Electron-Renderer
//
const devUrl = app.isPackaged ? undefined : process.env.VITE_DEV_SERVER_URL;
process.env.DIST_ELECTRON = join(__dirname, '..');
process.env.DIST = join(process.env.DIST_ELECTRON, '../dist');
process.env.VITE_PUBLIC = devUrl ? join(process.env.DIST_ELECTRON, '../public') : process.env.DIST;

let mainWindow: BrowserWindow | null = null;

const preload = join(__dirname, '../preload/preload.js');
const indexHtml = join(process.env.DIST, 'index.html');

async function createWindow() {
  const primaryDisplay = screen.getPrimaryDisplay();
  const { height } = primaryDisplay.workAreaSize;

  const win = new BrowserWindow({
    width: 450,
    height: Math.round(height * 0.67),
    minWidth: 400,
    minHeight: 600,
    title: 'Breath in Flow',
    icon: join(process.env.VITE_PUBLIC!, 'icons/icon-512.png'),
    webPreferences: {
      preload,
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
    titleBarStyle: 'default',
    backgroundColor: '#103d35',
    show: false, // Show when ready to prevent flash
  });

  mainWindow = win;
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:') || url.startsWith('http:')) {
      void shell.openExternal(url).catch((error) => {
        console.error('Failed to open external URL:', error);
      });
    }
    return { action: 'deny' };
  });

  // An outside link, or a file dropped on the window, must not replace the app and end a session.
  // The privacy page and reloads stay inside the app, and support email opens the mail app.
  const allowedOrigin = devUrl ? new URL(devUrl).origin : null;
  const appRoot = allowedOrigin ? null : new URL('./', pathToFileURL(indexHtml)).href;
  win.webContents.on('will-navigate', (event) => {
    if (event.url.startsWith('mailto:')) return;
    if (allowedOrigin) {
      try {
        if (new URL(event.url).origin === allowedOrigin) return;
      } catch {
        // Block malformed navigation URLs.
      }
      event.preventDefault();
      return;
    }
    if (appRoot && !event.url.startsWith(appRoot)) event.preventDefault();
  });

  while (!win.isDestroyed()) {
    try {
      if (devUrl) await win.loadURL(devUrl);
      else await win.loadFile(indexHtml);
      break;
    } catch (error) {
      if (win.isDestroyed()) return;
      console.error('Failed to load Breath in Flow:', error);
      const { response } = await dialog.showMessageBox({
        type: 'error',
        message: 'Breath in Flow couldn’t open.',
        buttons: ['Retry', 'Quit'],
        defaultId: 0,
        cancelId: 1,
      });
      if (response !== 0) {
        app.quit();
        return;
      }
    }
  }

  if (devUrl && !win.isDestroyed()) {
    win.webContents.openDevTools();
    win.webContents.on('before-input-event', (_event, input) => {
      if (input.meta && input.alt && input.key.toLowerCase() === 'i') {
        win.webContents.toggleDevTools();
      }
    });
  }
}

function focusWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
}

function showWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) return focusWindow();
  void createWindow().catch((error) => {
    console.error('Failed to create the main window:', error);
    dialog.showErrorBox('Breath in Flow', 'The app couldn’t start. Please reopen Breath in Flow.');
    app.quit();
  });
}

// A second instance would open the same profile without being able to save to it
// reliably, so show the window that is already open instead.
if (app.requestSingleInstanceLock()) {
  app.on('second-instance', focusWindow);
  app.whenReady().then(() => {
    showWindow();
    app.on('activate', showWindow);
  });
} else {
  app.quit();
}

app.on('window-all-closed', () => {
  app.quit();
});
