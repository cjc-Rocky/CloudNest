import { app, BrowserWindow, ipcMain, Menu, nativeImage, session, Tray } from 'electron';
import path from 'node:path';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import QRCode from 'qrcode';
import type {
  AccountsState,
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
import { AuthManager, type PreparedAccount } from './cloud/auth-manager';
import { CloudClient } from './cloud/cloud-client';
import { DemoCloudClient } from './cloud/demo-client';
import { CloudError } from './cloud/errors';
import { createQrSession, type QrSession } from './cloud/protocol';
import { checkWindowsHelloAvailability, verifyWindowsHello } from './cloud/windows-hello';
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
let qrGeneration = 0;
let qrPurpose: 'login' | 'add' = 'login';
let pendingAddedCredential: PreparedAccount | null = null;
let windowsHelloAvailableCache = false;
let windowsHelloCheckedAt = 0;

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
  qrGeneration += 1;
  qrSession?.dispose();
  qrSession = null;
}

async function refreshWindowsHelloAvailability(force = false): Promise<boolean> {
  if (force || Date.now() - windowsHelloCheckedAt > 30_000) {
    windowsHelloAvailableCache = await checkWindowsHelloAvailability();
    windowsHelloCheckedAt = Date.now();
  }
  return windowsHelloAvailableCache;
}

async function getAccountsState(forceHello = false): Promise<AccountsState> {
  const windowsHelloAvailable = await refreshWindowsHelloAvailability(forceHello);
  return { ...auth.getAccountsOverview(), windowsHelloAvailable };
}

function sendAccountsState(): void {
  void getAccountsState()
    .then((state) => send(IPC.accountsChanged, state))
    .catch(() => undefined);
}

async function startQrSession(purpose: 'login' | 'add'): Promise<IpcResult<QrStart>> {
  disposeQr();
  const generation = qrGeneration;
  try {
    qrPurpose = purpose;
    if (purpose === 'login') pendingAddedCredential = null;
    const session = await createQrSession();
    if (generation !== qrGeneration) {
      session.dispose();
      return fail(new Error('二维码生成已取消'), '二维码生成已取消');
    }
    const qrDataUrl = await QRCode.toDataURL(session.content, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 560,
      color: { dark: '#153B32', light: '#FFFFFF' },
    });
    if (generation !== qrGeneration) {
      session.dispose();
      return fail(new Error('二维码生成已取消'), '二维码生成已取消');
    }
    qrSession = session;
    return ok({ qrDataUrl, expiresAt: session.expiresAt });
  } catch (error) {
    if (generation !== qrGeneration) {
      // A newer session superseded this failed attempt; do not touch its purpose.
      return fail(error, '暂时无法生成登录二维码，请稍后重试');
    }
    qrPurpose = 'login';
    return fail(error, '暂时无法生成登录二维码，请稍后重试');
  }
}

async function pollQrSession(purpose: 'login' | 'add'): Promise<IpcResult<QrPoll>> {
  const session = qrSession;
  if (!session || qrPurpose !== purpose) return ok({ state: 'none', message: '请先生成二维码' });
  const ownerEpoch = auth.getSessionEpoch();
  const stillCurrent = () => qrSession === session && qrPurpose === purpose;
  try {
    const result = await session.poll();
    if (!stillCurrent()) return ok({ state: 'none', message: '扫码已取消' });
    if (purpose === 'add' && auth.getSessionEpoch() !== ownerEpoch) {
      disposeQr();
      qrPurpose = 'login';
      return ok({ state: 'error', message: '账号已切换，请重新开始添加账号' });
    }
    if (result.state === 'done' && result.credential) {
      disposeQr();
      if (purpose === 'add') {
        try {
          pendingAddedCredential = auth.prepareAddCredential(result.credential.authorization, result.credential.userDomainId);
          qrPurpose = 'login';
          return ok({ state: 'done', message: '登录成功，请为这个账号设置解锁密码' });
        } catch (error) {
          pendingAddedCredential = null;
          qrPurpose = 'login';
          return ok({ state: 'error', message: error instanceof Error && error.message ? error.message : '无法添加这个账号' });
        }
      }
      qrPurpose = 'login';
      await auth.acceptCredential(result.credential.authorization, result.credential.userDomainId, false);
      await finishLogin();
      return ok({ state: 'done', message: '登录成功' });
    }
    if (result.state === 'expired' || result.state === 'cancelled' || result.state === 'error') {
      disposeQr();
      qrPurpose = 'login';
    }
    return ok({ state: result.state, message: result.message });
  } catch (error) {
    if (!stillCurrent()) return ok({ state: 'none', message: '扫码已取消' });
    if (error instanceof CloudError && error.authExpired) {
      disposeQr();
      qrPurpose = 'login';
      return fail(error);
    }
    // Network blips are reported as a temporary waiting state by the protocol layer.
    return fail(error, '扫码状态查询失败，请稍后重试');
  }
}

async function activateCurrentAccount(): Promise<void> {
  disposeQr();
  qrPurpose = 'login';
  pendingAddedCredential = null;
  media?.cleanupExternalTempsSync();
  if (gateway instanceof CloudClient) gateway.resetHost();
  const clearCache = session.defaultSession.clearCache().catch(() => undefined);
  try {
    // Start synchronously so the previous account's library snapshot is
    // invalidated before any auth/account event is published.
    await library.loadForAccount();
  } finally {
    await clearCache;
    auth.notifyChange();
    sendAccountsState();
  }
  if (auth.getStatus().authenticated) void bootSession();
}

async function finishLogin(): Promise<void> {
  const epoch = auth.getSessionEpoch();
  let quota = null;
  try {
    await gateway.resolveHost();
    quota = await gateway.getQuota();
  } catch (error) {
    if (error instanceof CloudError && error.authExpired) throw error;
    // Offline startup still works with the cached index.
  }
  if (auth.getSessionEpoch() !== epoch) return;
  await session.defaultSession.clearCache().catch(() => undefined);
  if (auth.getSessionEpoch() !== epoch) return;
  await library.loadForAccount();
  if (auth.getSessionEpoch() !== epoch) return;
  await auth.setQuota(quota);
  if (auth.getSessionEpoch() !== epoch) return;
  if (library.getSnapshot().sources.length > 0) void library.refresh();
}

async function bootSession(): Promise<void> {
  if (!auth.getStatus().authenticated) return;
  const epoch = auth.getSessionEpoch();
  try {
    await gateway.resolveHost();
    const quota = await gateway.getQuota();
    if (auth.getSessionEpoch() !== epoch) return;
    if (quota) await auth.setQuota(quota);
  } catch {
    // AuthManager emits an auth change if the session turns out to be invalid.
  }
  if (auth.getSessionEpoch() !== epoch) return;
  const snapshot = library.getSnapshot();
  if (snapshot.sources.length > 0 && auth.getStatus().authenticated) void library.refresh();
}

function registerIpc(): void {
  ipcMain.handle(IPC.authGetState, (): AuthStatus => auth.getStatus());
  ipcMain.handle(IPC.authStartQr, (): Promise<IpcResult<QrStart>> => startQrSession('login'));
  ipcMain.handle(IPC.authPollQr, (): Promise<IpcResult<QrPoll>> => pollQrSession('login'));
  ipcMain.handle(IPC.authCancelQr, (): void => {
    if (qrPurpose === 'login') {
      disposeQr();
      pendingAddedCredential = null;
    }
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
    qrPurpose = 'login';
    pendingAddedCredential = null;
    const hashes = auth.getAccountHashes();
    if (hashes.length === 0) hashes.push(auth.getAccountHash());
    for (const hash of hashes) {
      if (hash) await library.clearAccountData(hash);
    }
    await auth.logout();
    media?.cleanupExternalTempsSync();
    if (gateway instanceof CloudClient) gateway.resetHost();
    await session.defaultSession.clearCache().catch(() => undefined);
    sendAccountsState();
  });
  ipcMain.handle(IPC.accountsGetState, async (): Promise<IpcResult<AccountsState>> => {
    try {
      return ok(await getAccountsState());
    } catch (error) {
      return fail(error, '读取账号列表失败');
    }
  });
  ipcMain.handle(IPC.accountsSetPassword, async (_event, password: unknown, currentPassword: unknown): Promise<IpcResult<AccountsState>> => {
    try {
      if (typeof password !== 'string' || password.length > 1024) return fail(new Error('解锁密码格式不正确'));
      if (currentPassword !== undefined && (typeof currentPassword !== 'string' || currentPassword.length > 1024)) {
        return fail(new Error('当前解锁密码格式不正确'));
      }
      await auth.setActivePassword(password, typeof currentPassword === 'string' ? currentPassword : undefined);
      return ok(await getAccountsState());
    } catch (error) {
      return fail(error, '解锁密码没有保存成功');
    }
  });
  ipcMain.handle(
    IPC.accountsSwitch,
    async (_event, id: unknown, password: unknown): Promise<IpcResult<AccountsState>> => {
      try {
        if (typeof id !== 'string' || id.length > 128) return fail(new Error('账号标识不正确'));
        if (password !== undefined && (typeof password !== 'string' || password.length > 1024)) {
          return fail(new Error('解锁密码格式不正确'));
        }
        await auth.switchAccount(id, { password: typeof password === 'string' ? password : undefined }, false);
        await activateCurrentAccount();
        return ok(await getAccountsState());
      } catch (error) {
        return fail(error, '切换账号失败');
      }
    },
  );
  ipcMain.handle(IPC.accountsSwitchHello, async (_event, id: unknown): Promise<IpcResult<AccountsState>> => {
    try {
      if (typeof id !== 'string' || id.length > 128) return fail(new Error('账号标识不正确'));
      const target = auth.getAccountsOverview().accounts.find((entry) => entry.id === id);
      if (!target) return fail(new Error('找不到这个账号，可能已经被移除'));
      media?.cleanupExternalTempsSync();
      if (auth.getStatus().authenticated) auth.assertCanSwitchAway();
      const available = await refreshWindowsHelloAvailability(true);
      if (!available) return fail(new Error('Windows Hello 在此设备上不可用，请使用解锁密码'));
      const verification = await verifyWindowsHello('云巢：验证身份以重新启用账号');
      if (verification.state === 'cancelled') return fail(new Error('Windows Hello 验证已取消'));
      if (verification.state === 'unavailable') {
        windowsHelloAvailableCache = false;
        windowsHelloCheckedAt = Date.now();
        sendAccountsState();
        return fail(new Error('Windows Hello 在此设备上不可用，请使用解锁密码'));
      }
      if (verification.state !== 'verified') return fail(new Error('Windows Hello 验证没有完成，请重试或使用解锁密码'));
      await auth.switchAccount(id, { helloVerified: true }, false);
      await activateCurrentAccount();
      return ok(await getAccountsState());
    } catch (error) {
      return fail(error, '切换账号失败');
    }
  });
  ipcMain.handle(IPC.accountsLogout, async (_event, id: unknown): Promise<IpcResult<AccountsState>> => {
    try {
      if (typeof id !== 'string' || id.length > 128) return fail(new Error('账号标识不正确'));
      const target = auth.getAccountsOverview().accounts.find((entry) => entry.id === id);
      if (!target) return fail(new Error('找不到这个账号，可能已经被移除'));
      disposeQr();
      qrPurpose = 'login';
      pendingAddedCredential = null;
      if (target.isActive) {
        await library.clearAccountData(id);
        await auth.logoutAccount(id, false);
        if (gateway instanceof CloudClient) gateway.resetHost();
      } else {
        await auth.logoutAccount(id, false);
        await library.clearInactiveAccountData(id);
      }
      await session.defaultSession.clearCache().catch(() => undefined);
      const state = await getAccountsState();
      // Update the saved-account list before authChanged so the renderer already
      // shows only the remaining accounts when it switches to the unlock screen.
      send(IPC.accountsChanged, state);
      auth.notifyChange();
      return ok(state);
    } catch (error) {
      return fail(error, '退出账号失败');
    }
  });
  ipcMain.handle(IPC.accountsStartAddQr, async (): Promise<IpcResult<QrStart>> => {
    try {
      if (!auth.getStatus().authenticated) return fail(new Error('请先登录当前账号'));
      if (!auth.hasActivePassword()) return fail(new Error('请先为当前账号设置解锁密码，再添加新账号'));
      pendingAddedCredential = null;
      return await startQrSession('add');
    } catch (error) {
      return fail(error, '暂时无法生成登录二维码，请稍后重试');
    }
  });
  ipcMain.handle(IPC.accountsPollAddQr, (): Promise<IpcResult<QrPoll>> => pollQrSession('add'));
  ipcMain.handle(IPC.accountsCancelAdd, (): void => {
    disposeQr();
    pendingAddedCredential = null;
    qrPurpose = 'login';
  });
  ipcMain.handle(
    IPC.accountsAddWithToken,
    async (_event, token: unknown): Promise<IpcResult<{ accountMasked: string }>> => {
      try {
        disposeQr();
        qrPurpose = 'login';
        pendingAddedCredential = null;
        if (typeof token !== 'string' || token.length > 65_536) return fail(new Error('授权凭据过长或格式不正确'));
        const text = token.trim();
        if (!text) return fail(new Error('请粘贴授权凭据'));
        const normalized = text.replace(/^Basic\s+/i, '').replace(/\s+/g, '');
        pendingAddedCredential = auth.prepareAddCredential(normalized, '');
        return ok({ accountMasked: pendingAddedCredential.accountMasked });
      } catch (error) {
        pendingAddedCredential = null;
        return fail(error, '授权凭据无效');
      }
    },
  );
  ipcMain.handle(IPC.accountsCompleteAdd, async (_event, password: unknown): Promise<IpcResult<AccountsState>> => {
    try {
      const prepared = pendingAddedCredential;
      if (!prepared) return fail(new Error('请先验证要添加的账号'));
      if (typeof password !== 'string' || password.length > 1024) return fail(new Error('解锁密码格式不正确'));
      await auth.addAccountFromCredential(prepared, password, false);
      await activateCurrentAccount();
      return ok(await getAccountsState());
    } catch (error) {
      return fail(error, '添加账号失败');
    }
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
    // Remove media cached by an older build before any account screen is shown.
    await session.defaultSession.clearCache().catch(() => undefined);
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
      onAccountsChanged: () => {
        sendAccountsState();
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
    void refreshWindowsHelloAvailability()
      .then(() => sendAccountsState())
      .catch(() => undefined);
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
        seedDemoSecondAccount: () => auth.seedDemoSecondAccountForTests('654321'),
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
    media?.cleanupExternalTempsSync();
    if (tray && !tray.isDestroyed()) tray.destroy();
    tray = null;
  });
  app.on('window-all-closed', () => {
    // Keep running in the tray; the user quits explicitly from the tray menu.
  });
}
