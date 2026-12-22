import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../shared/ipc';
import type {
  AppInfo,
  AuthStatus,
  DownloadEvent,
  FolderEntry,
  CloudNestApi,
  IpcResult,
  LibrarySnapshot,
  QrPoll,
  QrStart,
  ScanProgress,
  SourceDraft,
} from '../shared/types';

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: CloudNestApi = {
  auth: {
    getState: () => ipcRenderer.invoke(IPC.authGetState) as Promise<AuthStatus>,
    startQr: () => ipcRenderer.invoke(IPC.authStartQr) as Promise<IpcResult<QrStart>>,
    pollQr: () => ipcRenderer.invoke(IPC.authPollQr) as Promise<IpcResult<QrPoll>>,
    cancelQr: () => ipcRenderer.invoke(IPC.authCancelQr) as Promise<void>,
    loginWithToken: (token: string) =>
      ipcRenderer.invoke(IPC.authLoginWithToken, token) as Promise<IpcResult<AuthStatus>>,
    logout: () => ipcRenderer.invoke(IPC.authLogout) as Promise<void>,
    onChanged: (callback: (status: AuthStatus) => void) => subscribe(IPC.authChanged, callback),
  },
  cloud: {
    listFolders: (parentId: string) =>
      ipcRenderer.invoke(IPC.cloudListFolders, parentId) as Promise<IpcResult<FolderEntry[]>>,
  },
  library: {
    getState: () => ipcRenderer.invoke(IPC.libraryGetState) as Promise<LibrarySnapshot>,
    setSources: (sources: SourceDraft[]) =>
      ipcRenderer.invoke(IPC.librarySetSources, sources) as Promise<IpcResult<LibrarySnapshot>>,
    refresh: () =>
      ipcRenderer.invoke(IPC.libraryRefresh) as Promise<IpcResult<{ started: boolean; message?: string }>>,
    toggleFavorite: (id: string) =>
      ipcRenderer.invoke(IPC.libraryToggleFavorite, id) as Promise<LibrarySnapshot>,
    onChanged: (callback: (snapshot: LibrarySnapshot) => void) => subscribe(IPC.libraryChanged, callback),
    onProgress: (callback: (progress: ScanProgress) => void) => subscribe(IPC.libraryProgress, callback),
  },
  media: {
    download: (id: string) =>
      ipcRenderer.invoke(IPC.mediaDownload, id) as Promise<IpcResult<{ canceled: boolean; path?: string }>>,
    openExternally: (id: string) =>
      ipcRenderer.invoke(IPC.mediaOpenExternally, id) as Promise<IpcResult<{ started: boolean }>>,
    onDownload: (callback: (event: DownloadEvent) => void) => subscribe(IPC.mediaDownloadEvent, callback),
  },
  app: {
    getInfo: () => ipcRenderer.invoke(IPC.appGetInfo) as Promise<AppInfo>,
  },
};

contextBridge.exposeInMainWorld('cloudnest', api);
