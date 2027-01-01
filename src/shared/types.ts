export type MediaKind = 'image' | 'video';

export interface SourceFolder {
  id: string;
  name: string;
  path: string;
  recursive: boolean;
  color: string;
}

export type SourceDraft = Omit<SourceFolder, 'color'>;

export interface FolderEntry {
  id: string;
  name: string;
}

export interface MediaItem {
  id: string;
  name: string;
  kind: MediaKind;
  ext: string;
  size: number;
  createdAt: string;
  updatedAt: string;
  /** Capture time reported by the cloud's media metadata (preferred over upload times). */
  takenAt?: string;
  sourceId: string;
  folderId: string;
  folderName: string;
}

export interface QuotaInfo {
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
}

export interface AuthStatus {
  authenticated: boolean;
  accountId: string | null;
  accountMasked: string | null;
  expiresAt: number | null;
  quota: QuotaInfo | null;
  needsReauth: boolean;
  demo: boolean;
}

export interface SavedAccount {
  id: string;
  accountMasked: string;
  isActive: boolean;
  locked: boolean;
  hasPassword: boolean;
  lastUsedAt: number;
  addedAt: number;
}

export interface AccountsOverview {
  activeId: string | null;
  accounts: SavedAccount[];
}

export interface AccountsState extends AccountsOverview {
  windowsHelloAvailable: boolean;
}

export interface QrStart {
  qrDataUrl: string;
  expiresAt: number;
}

export type QrState = 'waiting' | 'scanned' | 'expired' | 'cancelled' | 'error' | 'done' | 'none';

export interface QrPoll {
  state: QrState;
  message: string;
}

export type ScanStatus = 'idle' | 'scanning' | 'done' | 'error';

export interface ScanProgress {
  status: ScanStatus;
  foldersDone: number;
  sourcesDone: number;
  sourcesTotal: number;
  filesFound: number;
  currentSource: string | null;
  message: string | null;
}

export interface LibrarySnapshot {
  sources: SourceFolder[];
  items: MediaItem[];
  favorites: string[];
  lastScanAt: number | null;
  thumbRev: number;
  scan: ScanProgress;
}

export interface DownloadEvent {
  id: string;
  name: string;
  received: number;
  total: number | null;
  state: 'downloading' | 'done' | 'error';
  path?: string;
  error?: string;
  external: boolean;
}

export interface AppInfo {
  version: string;
  demo: boolean;
}

export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: string };

export interface CloudNestApi {
  auth: {
    getState(): Promise<AuthStatus>;
    startQr(): Promise<IpcResult<QrStart>>;
    pollQr(): Promise<IpcResult<QrPoll>>;
    cancelQr(): Promise<void>;
    loginWithToken(token: string): Promise<IpcResult<AuthStatus>>;
    logout(): Promise<void>;
    onChanged(callback: (status: AuthStatus) => void): () => void;
  };
  accounts: {
    getState(): Promise<IpcResult<AccountsState>>;
    setPassword(password: string, currentPassword?: string): Promise<IpcResult<AccountsState>>;
    switchTo(id: string, password?: string): Promise<IpcResult<AccountsState>>;
    switchWithHello(id: string): Promise<IpcResult<AccountsState>>;
    logoutAccount(id: string): Promise<IpcResult<AccountsState>>;
    startAddQr(): Promise<IpcResult<QrStart>>;
    pollAddQr(): Promise<IpcResult<QrPoll>>;
    cancelAdd(): Promise<void>;
    addWithToken(token: string): Promise<IpcResult<{ accountMasked: string }>>;
    completeAdd(password: string): Promise<IpcResult<AccountsState>>;
    onChanged(callback: (state: AccountsState) => void): () => void;
  };
  cloud: {
    listFolders(parentId: string): Promise<IpcResult<FolderEntry[]>>;
  };
  library: {
    getState(): Promise<LibrarySnapshot>;
    setSources(sources: SourceDraft[]): Promise<IpcResult<LibrarySnapshot>>;
    refresh(): Promise<IpcResult<{ started: boolean; message?: string }>>;
    toggleFavorite(id: string): Promise<LibrarySnapshot>;
    onChanged(callback: (snapshot: LibrarySnapshot) => void): () => void;
    onProgress(callback: (progress: ScanProgress) => void): () => void;
  };
  media: {
    download(id: string): Promise<IpcResult<{ canceled: boolean; path?: string }>>;
    openExternally(id: string): Promise<IpcResult<{ started: boolean }>>;
    onDownload(callback: (event: DownloadEvent) => void): () => void;
  };
  app: {
    getInfo(): Promise<AppInfo>;
  };
}
