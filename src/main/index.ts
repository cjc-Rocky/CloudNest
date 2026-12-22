import { app, BrowserWindow, ipcMain, Menu, nativeImage, session, Tray } from 'electron';
import path from 'node:path';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import QRCode from 'qrcode';
import type {
  AuthStatus,
  DownloadEvent,
  FolderEntry,
  IpcResult,
  LibrarySnapshot,
  QrPoll,
  QrStart,
  SourceDraft,
} from '../shared/types';
import { IPC } from '../shared/ipc';
import { AuthManager } from './cloud/auth-manager';
import { CloudClient } from './cloud/cloud-client';
import { DemoCloudClient } from './cloud/demo-client';
import { CloudError } from './cloud/errors';
import { createQrSession, type QrSession } from './cloud/protocol';
import { LibraryManager } from './library-manager';
import { MediaService, registerMediaScheme } from './media-service';
import { runE2E } from './e2e-hook';

const isDevMode = !app.isPackaged;
const debugMode = isDevMode && Boolean(process.env.CLOUDNEST_DEBUG_FILE);

function debugLog(message: string): void {
  if (!debugMode) return;
  const file = process.env.CLOUDNEST_DEBUG_FILE;
  if (!file) return;
  try {
    appendFileSync(file, `${new Date().toISOString()} ${message}\n`, 'utf8');
  } catch {
    // Debug-only helper.
  }
}

if (debugMode) {
  process.on('uncaughtException', (error) => {
    debugLog(`uncaught: ${error.stack ?? error.message}`);
  });
  process.on('unhandledRejection', (error) => {
    debugLog(`unhandled: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  });
}
debugLog(`main loaded, electron=${process.versions.electron ?? 'none'}, node=${process.versions.node}`);

const demoMode = isDevMode && process.env.CLOUDNEST_DEMO === '1';
if (isDevMode && process.env.CLOUDNEST_USER_DATA) {
  try {
    app.setPath('userData', path.resolve(process.env.CLOUDNEST_USER_DATA));
    debugLog(`userData set to ${process.env.CLOUDNEST_USER_DATA}`);
  } catch (error) {
    debugLog(`setPath failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

registerMediaScheme();
debugLog('scheme registered');

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let auth: AuthManager;
let gateway: CloudClient | DemoCloudClient;
let library: LibraryManager;
let media: MediaService;
let qrSession: QrSession | null = null;

function ok<T>(value: T): IpcResult<T> {
  return { ok: true, value };
}

function fail(error: unknown, fallback = '操作没有成功，请稍后重试'): IpcResult<never> {
  const message = error instanceof Error && error.message ? error.message : fallback;
  return { ok: false, error: message };
}

function send(channel: string, payload: unknown): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(channel, payload);
}

function disposeQr(): void {
  qrSession?.dispose();
  qrSession = null;
}

async function finishLogin(): Promise<void> {
  let quota = null;
  try {
    await gateway.resolveHost();
    quota = await gateway.getQuota();
  } catch (error) {
    if (error instanceof CloudError && error.authExpired) throw error;
    // Offline startup still works with the cached index.
  }
  await library.loadForAccount();
  await auth.setQuota(quota);
  if (library.getSnapshot().sources.length > 0) void library.refresh();
}

async function bootSession(): Promise<void> {
  if (!auth.getStatus().authenticated) return;
  try {
    await gateway.resolveHost();
    const quota = await gateway.getQuota();
    if (quota) await auth.setQuota(quota);
  } catch {
    // AuthManager emits an auth change if the session turns out to be invalid.
  }
  const snapshot = library.getSnapshot();
  if (snapshot.sources.length > 0 && auth.getStatus().authenticated) void library.refresh();
}

function registerIpc(): void {
  ipcMain.handle(IPC.authGetState, (): AuthStatus => auth.getStatus());
  ipcMain.handle(IPC.authStartQr, async (): Promise<IpcResult<QrStart>> => {
    try {
      disposeQr();
      const session = await createQrSession();
      const qrDataUrl = await QRCode.toDataURL(session.content, {
        errorCorrectionLevel: 'M',
        margin: 2,
        width: 560,
        color: { dark: '#153B32', light: '#FFFFFF' },
      });
      qrSession = session;
      return ok({ qrDataUrl, expiresAt: session.expiresAt });
    } catch (error) {
      return fail(error, '暂时无法生成登录二维码，请稍后重试');
    }
  });
  ipcMain.handle(IPC.authPollQr, async (): Promise<IpcResult<QrPoll>> => {
    const session = qrSession;
    if (!session) return ok({ state: 'none', message: '请先生成二维码' });
    try {
      const result = await session.poll();
      if (result.state === 'done' && result.credential) {
        disposeQr();
        await auth.acceptCredential(result.credential.authorization, result.credential.userDomainId, false);
        await finishLogin();
        return ok({ state: 'done', message: '登录成功' });
      }
      if (result.state === 'expired' || result.state === 'cancelled' || result.state === 'error') {
        disposeQr();
      }
      return ok({ state: result.state, message: result.message });
    } catch (error) {
      if (error instanceof CloudError && error.authExpired) {
        disposeQr();
        return fail(error);
      }
      // Network blips are reported as a temporary waiting state by the protocol layer.
      return fail(error, '扫码状态查询失败，请稍后重试');
    }
  });
  ipcMain.handle(IPC.authCancelQr, (): void => {
    disposeQr();
  });
  ipcMain.handle(IPC.authLoginWithToken, async (_event, token: unknown): Promise<IpcResult<AuthStatus>> => {
    try {
      disposeQr();
      if (typeof token !== 'string' || token.length > 65_536) {
        return fail(new Error('授权凭据过长或格式不正确'));
      }
      const text = token.trim();
      if (!text) return fail(new Error('请粘贴授权凭据'));
      const normalized = text.replace(/^Basic\s+/i, '').replace(/\s+/g, '');
      await auth.acceptCredential(normalized, '', false);
      await finishLogin();
      return ok(auth.getStatus());
    } catch (error) {
      if (error instanceof CloudError && error.authExpired) {
        await auth.logout();
        return fail(new Error('这串授权凭据已失效，请重新获取或使用扫码登录'));
      }
      return fail(error, '授权凭据无效');
    }
  });
  ipcMain.handle(IPC.authLogout, async (): Promise<void> => {
    disposeQr();
    const previousHash = auth.getAccountHash();
    await library.clearAccountData(previousHash);
    await auth.logout();
    if (gateway instanceof CloudClient) gateway.resetHost();
  });
  ipcMain.handle(IPC.cloudListFolders, async (_event, parentId: unknown): Promise<IpcResult<FolderEntry[]>> => {
    try {
      if (parentId !== undefined && parentId !== null && (typeof parentId !== 'string' || parentId.length > 512)) {
        return fail(new Error('文件夹标识无效'));
      }
      const id = typeof parentId === 'string' && parentId ? parentId : '/';
      return ok(await gateway.listFoldersOnly(id));
    } catch (error) {
      return fail(error, '读取文件夹失败，请稍后重试');
    }
  });
  ipcMain.handle(IPC.libraryGetState, (): LibrarySnapshot => library.getSnapshot());
  ipcMain.handle(
    IPC.librarySetSources,
    async (_event, drafts: unknown): Promise<IpcResult<LibrarySnapshot>> => {
      try {
        if (!Array.isArray(drafts)) return fail(new Error('文件夹列表无效'));
        const snapshot = await library.setSources(drafts as SourceDraft[]);
        return ok(snapshot);
      } catch (error) {
        return fail(error, '保存文件夹失败');
      }
    },
  );
  ipcMain.handle(IPC.libraryRefresh, async (): Promise<IpcResult<{ started: boolean; message?: string }>> => {
    try {
      return ok(await library.refresh());
    } catch (error) {
      return fail(error);
    }
  });
  ipcMain.handle(IPC.libraryToggleFavorite, async (_event, id: unknown): Promise<LibrarySnapshot> => {
    return library.toggleFavorite(typeof id === 'string' && id.length <= 512 ? id : '');
  });
  ipcMain.handle(IPC.mediaDownload, async (_event, id: unknown): Promise<IpcResult<{ canceled: boolean; path?: string }>> => {
    try {
      if (typeof id !== 'string' || id.length > 512) return fail(new Error('文件标识无效'));
      return ok(await media.download(id));
    } catch (error) {
      return fail(error, '下载失败，请稍后重试');
    }
  });
  ipcMain.handle(IPC.mediaOpenExternally, async (_event, id: unknown): Promise<IpcResult<{ started: boolean }>> => {
    try {
      if (typeof id !== 'string' || id.length > 512) return fail(new Error('文件标识无效'), '无法打开这个文件');
      return ok(await media.openExternally(id));
    } catch (error) {
      return fail(error);
    }
  });
  ipcMain.handle(IPC.appGetInfo, () => ({
    version: app.getVersion(),
    demo: demoMode,
    dataPath: app.getPath('userData'),
  }));
}

function createWindow(): void {
  const preloadPath = path.join(__dirname, 'preload.cjs');
  const iconPath = path.join(app.getAppPath(), 'build', 'icon.ico');
  const rendererPath = path.join(__dirname, 'renderer', 'index.html');
  const allowedRendererUrl = pathToFileURL(rendererPath).href;
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 700,
    show: false,
    backgroundColor: '#F6F2E9',
    title: '云巢',
    icon: iconPath,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#FFFFFF', symbolColor: '#4F5A55', height: 42 },
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: !app.isPackaged,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      navigateOnDragDrop: false,
      safeDialogs: true,
    },
  });
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    mainWindow?.hide();
    debugLog('window hidden to tray');
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== allowedRendererUrl) event.preventDefault();
  });
  mainWindow.webContents.on('will-redirect', (event, url) => {
    if (url !== allowedRendererUrl) event.preventDefault();
  });
  void mainWindow.loadFile(rendererPath);
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function quitApp(): void {
  isQuitting = true;
  app.quit();
}

function createTray(): void {
  if (tray && !tray.isDestroyed()) return;
  try {
    // nativeImage cannot load .ico from inside an asar; the packaged build also
    // ships the same icon in resources/ via electron-builder extraResources.
    const iconPath = app.isPackaged
      ? path.join(process.resourcesPath, 'icon.ico')
      : path.join(app.getAppPath(), 'build', 'icon.ico');
    const icon = nativeImage.createFromPath(iconPath);
    tray = new Tray(icon);
    tray.setToolTip('云巢 · 点击打开');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: '打开云巢', click: () => showMainWindow() },
        { type: 'separator' },
        { label: '退出云巢', click: () => quitApp() },
      ]),
    );
    tray.on('click', () => showMainWindow());
    tray.on('double-click', () => showMainWindow());
    debugLog('tray created');
  } catch (error) {
    debugLog(`tray create failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });

  app.whenReady().then(async () => {
    debugLog('app ready');
    Menu.setApplicationMenu(null);
    // The renderer needs no browser permissions: no camera, microphone, clipboard reads,
    // notifications, geolocation, HID or serial access.
    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    app.on('web-contents-created', (_event, contents) => {
      contents.on('will-attach-webview', (event) => event.preventDefault());
    });
    const userDataPath = app.getPath('userData');
    let lastAuthPayload = '';
    auth = new AuthManager({
      demo: demoMode,
      userDataPath,
      onChanged: (status) => {
        const payload = JSON.stringify(status);
        if (payload === lastAuthPayload) return;
        lastAuthPayload = payload;
        send(IPC.authChanged, status);
      },
    });
    if (demoMode) {
      const manifest = process.env.CLOUDNEST_DEMO_MANIFEST ?? '';
      const assets = process.env.CLOUDNEST_DEMO_ASSETS ?? '';
      gateway = new DemoCloudClient(manifest, assets);
    } else {
      gateway = new CloudClient(auth);
    }
    library = new LibraryManager({
      auth,
      gateway,
      userDataPath,
      onChanged: (snapshot) => send(IPC.libraryChanged, snapshot),
      onProgress: (progress) => send(IPC.libraryProgress, progress),
    });
    media = new MediaService({
      auth,
      gateway,
      library,
      demo: gateway instanceof DemoCloudClient ? gateway : undefined,
      onDownload: (event: DownloadEvent) => send(IPC.mediaDownloadEvent, event),
    });
    auth.init();
    lastAuthPayload = JSON.stringify(auth.getStatus());
    await library.loadForAccount();
    registerIpc();
    media.attach();
    createWindow();
    createTray();
    debugLog('window created');
    if (isDevMode && process.env.CLOUDNEST_E2E_PLAN && mainWindow) {
      void runE2E(mainWindow, process.env.CLOUDNEST_E2E_PLAN, {
        closeWindow: () => mainWindow?.close(),
        clickTray: () => tray?.emit('click'),
        getShellState: () => ({
          windowVisible: mainWindow?.isVisible() ?? false,
          windowMinimized: mainWindow?.isMinimized() ?? false,
          windowDestroyed: !mainWindow || mainWindow.isDestroyed(),
          trayExists: Boolean(tray && !tray.isDestroyed()),
          scanStatus: library.getSnapshot().scan.status,
          itemCount: library.getSnapshot().items.length,
          sourceCount: library.getSnapshot().sources.length,
          lastScanAt: library.getSnapshot().lastScanAt,
        }),
      });
    }
    if (auth.getStatus().authenticated) void bootSession();

    app.on('activate', () => {
      showMainWindow();
    });
  });
  debugLog('handlers registered');

  app.on('before-quit', () => {
    isQuitting = true;
    disposeQr();
    if (tray && !tray.isDestroyed()) tray.destroy();
    tray = null;
  });
  app.on('window-all-closed', () => {
    // Keep running in the tray; the user quits explicitly from the tray menu.
  });
}
