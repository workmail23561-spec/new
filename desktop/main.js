// Crypto Screener Pro — десктопная оболочка (Electron)
// Запуск: npm run app   (после npm install)
// Сервер поднимается внутри процесса, окно открывает http://127.0.0.1:<port>

import { app, BrowserWindow, shell, Menu, dialog } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let mainWindow = null;
let serverHandle = null;

// Один экземпляр приложения
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  function buildMenu() {
    const template = [
      {
        label: 'Файл',
        submenu: [
          { role: 'quit', label: 'Выход' }
        ]
      },
      {
        label: 'Вид',
        submenu: [
          { label: 'Перезагрузить', accelerator: 'CmdOrCtrl+R', click: (w) => (mainWindow || w)?.webContents.reload() },
          { type: 'separator' },
          { role: 'zoomIn', label: 'Увеличить' },
          { role: 'zoomOut', label: 'Уменьшить' },
          { role: 'resetZoom', label: 'Сброс масштаба' },
          { type: 'separator' },
          { role: 'togglefullscreen', label: 'Полный экран' }
        ]
      },
      {
        label: 'Сервис',
        submenu: [
          {
            label: 'Инструменты разработчика',
            accelerator: 'CmdOrCtrl+Shift+I',
            click: () => mainWindow?.webContents.toggleDevTools()
          },
          {
            label: 'Открыть в браузере',
            click: () => mainWindow && shell.openExternal(mainWindow.webContents.getURL())
          }
        ]
      },
      {
        label: 'Справка',
        submenu: [
          {
            label: 'О приложении',
            click: () => dialog.showMessageBox(mainWindow ?? undefined, {
              type: 'info',
              title: 'О приложении',
              message: 'Crypto Screener Pro',
              detail: 'Скринер криптовалют: Binance, Bybit, OKX, Gate.io, KuCoin, MEXC, Bitget, MetaStock.\nСпот и фьючерсы, 15 таймфреймов, фильтры, сортировка и рисование на графике.\n\nДанные: LIVE при доступе к интернету, иначе DEMO.'
            })
          }
        ]
      }
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  }

  async function createWindow() {
    // Случайный свободный порт, чтобы не конфликтовать с другими приложениями
    const { server, port } = await startServer({ port: 0, host: '127.0.0.1' });
    serverHandle = server;

    mainWindow = new BrowserWindow({
      width: 1500,
      height: 950,
      minWidth: 1000,
      minHeight: 620,
      backgroundColor: '#0b0e14',
      title: 'Crypto Screener Pro',
      icon: path.join(__dirname, 'icon.png'),
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false
      }
    });

    mainWindow.once('ready-to-show', () => mainWindow?.show());

    // Внешние ссылки открывать в системном браузере
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });

    mainWindow.on('closed', () => { mainWindow = null; });

    await mainWindow.loadURL(`http://127.0.0.1:${port}`);
    buildMenu();
  }

  app.whenReady().then(createWindow).catch(err => {
    dialog.showErrorBox('Crypto Screener Pro', 'Не удалось запустить приложение:\n' + (err?.message || err));
    app.quit();
  });

  app.on('window-all-closed', () => {
    try { serverHandle?.close(); } catch {}
    app.quit();
  });

  app.on('before-quit', () => {
    try { serverHandle?.close(); } catch {}
  });
}
