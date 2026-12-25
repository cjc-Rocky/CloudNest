import { existsSync, mkdirSync, promises as fs } from 'node:fs';
import path from 'node:path';
import {
  SOURCE_COLORS,
  extensionOf,
  mediaKindFromName,
} from '../shared/media';
import type {
  FolderEntry,
  LibrarySnapshot,
  MediaItem,
  ScanProgress,
  SourceDraft,
  SourceFolder,
} from '../shared/types';
import type { AuthManager } from './cloud/auth-manager';
import type { CloudGateway } from './cloud/cloud-client';
import { CloudError } from './cloud/errors';

const MAX_SOURCES = 24;
const MAX_SCANNED_ITEMS = 250_000;
const SCAN_WORKERS = 2;
const PROGRESS_THROTTLE_MS = 120;

interface PersistedLibrary {
  version: 1;
  sources: SourceFolder[];
  items: MediaItem[];
  favorites: string[];
  lastScanAt: number | null;
}

interface ThumbPair {
  small?: string;
  large?: string;
}

interface LibraryManagerOptions {
  auth: AuthManager;
  gateway: CloudGateway;
  userDataPath: string;
  onChanged?: (snapshot: LibrarySnapshot) => void;
  onProgress?: (progress: ScanProgress) => void;
}

function idleProgress(total = 0): ScanProgress {
  return {
    status: 'idle',
    foldersDone: 0,
    sourcesDone: 0,
    sourcesTotal: total,
    filesFound: 0,
    currentSource: null,
    message: null,
  };
}

function sanitizeText(value: unknown, fallback: string, max = 240): string {
  const text = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return (text || fallback).slice(0, max);
}

function validSource(raw: unknown): SourceFolder | null {
  const source = raw as Record<string, unknown>;
  const id = String(source?.id ?? '');
  if (!id) return null;
  return {
    id: id.slice(0, 180),
    name: sanitizeText(source.name, '未命名文件夹'),
    path: sanitizeText(source.path, '我的文件'),
    recursive: source.recursive !== false,
    color: /^#[0-9a-fA-F]{6}$/.test(String(source.color ?? '')) ? String(source.color) : SOURCE_COLORS[0],
  };
}

function validItem(raw: unknown, sourceIds: Set<string>): MediaItem | null {
  const item = raw as Record<string, unknown>;
  const id = String(item?.id ?? '');
  const name = String(item?.name ?? '');
  const kind = item?.kind === 'image' || item?.kind === 'video' ? item.kind : null;
  const sourceId = String(item?.sourceId ?? '');
  if (!id || !name || !kind || !sourceIds.has(sourceId)) return null;
  const rawTakenAt = typeof item.takenAt === 'string' ? item.takenAt.trim() : '';
  const takenAt = rawTakenAt && rawTakenAt.length <= 64 ? rawTakenAt : undefined;
  return {
    id,
    name,
    kind,
    ext: String(item.ext ?? extensionOf(name)),
    size: Number(item.size ?? 0) || 0,
    createdAt: String(item.createdAt ?? ''),
    updatedAt: String(item.updatedAt ?? ''),
    ...(takenAt ? { takenAt } : {}),
    sourceId,
    folderId: String(item.folderId ?? ''),
    folderName: String(item.folderName ?? ''),
  };
}

export class LibraryManager {
  private readonly auth: AuthManager;
  private readonly gateway: CloudGateway;
  private readonly userDataPath: string;
  private readonly onChanged?: (snapshot: LibrarySnapshot) => void;
  private readonly onProgress?: (progress: ScanProgress) => void;

  private sources: SourceFolder[] = [];
  private items: MediaItem[] = [];
  private favorites = new Set<string>();
  private lastScanAt: number | null = null;
  private thumbRev = 0;
  private scan: ScanProgress = idleProgress();
  private thumbUrls = new Map<string, ThumbPair>();
  private accountHash = '';
  private scanGeneration = 0;
  private progressEmittedAt = 0;
  private persistChain: Promise<void> = Promise.resolve();

  constructor(options: LibraryManagerOptions) {
    this.auth = options.auth;
    this.gateway = options.gateway;
    this.userDataPath = options.userDataPath;
    this.onChanged = options.onChanged;
    this.onProgress = options.onProgress;
  }

  get dataRoot(): string {
    return path.join(this.userDataPath, 'data');
  }

  get thumbsRoot(): string {
    return path.join(this.userDataPath, 'thumbnails');
  }

  get accountDataPath(): string {
    return this.accountHash ? path.join(this.dataRoot, this.accountHash) : '';
  }

  get thumbCachePath(): string {
    return this.accountHash ? path.join(this.thumbsRoot, this.accountHash) : '';
  }

  /** Transient Live Photo preview/video files; removed with the account's index on logout. */
  get liveCachePath(): string {
    return this.accountDataPath ? path.join(this.accountDataPath, 'live') : '';
  }

  private libraryFile(hash = this.accountHash): string {
    return hash ? path.join(this.dataRoot, hash, 'library.json') : '';
  }

  getSnapshot(): LibrarySnapshot {
    if (this.accountHash !== this.auth.getAccountHash()) {
      return {
        sources: [],
        items: [],
        favorites: [],
        lastScanAt: null,
        thumbRev: this.thumbRev,
        scan: idleProgress(),
      };
    }
    return {
      sources: this.sources.map((source) => ({ ...source })),
      items: this.items,
      favorites: [...this.favorites],
      lastScanAt: this.lastScanAt,
      thumbRev: this.thumbRev,
      scan: { ...this.scan },
    };
  }

  async loadForAccount(): Promise<LibrarySnapshot> {
    this.scanGeneration += 1;
    this.accountHash = this.auth.getAccountHash();
    this.sources = [];
    this.items = [];
    this.favorites = new Set();
    this.lastScanAt = null;
    this.thumbRev = 0;
    this.thumbUrls = new Map();
    this.scan = idleProgress();
    if (!this.accountHash) return this.getSnapshot();
    try {
      const raw = await fs.readFile(this.libraryFile(), 'utf8');
      const stored = JSON.parse(raw) as Partial<PersistedLibrary>;
      const sources = Array.isArray(stored.sources)
        ? stored.sources.map(validSource).filter((value): value is SourceFolder => value !== null).slice(0, MAX_SOURCES)
        : [];
      const ids = new Set(sources.map((source) => source.id));
      const rawItems = Array.isArray(stored.items) ? stored.items : [];
      const items: MediaItem[] = [];
      const seen = new Set<string>();
      for (const entry of rawItems) {
        const item = validItem(entry, ids);
        if (!item || seen.has(item.id)) continue;
        seen.add(item.id);
        items.push(item);
      }
      this.sources = sources;
      this.items = items;
      this.favorites = new Set(
        (Array.isArray(stored.favorites) ? stored.favorites : []).map(String).filter((id) => seen.has(id)),
      );
      this.lastScanAt = typeof stored.lastScanAt === 'number' ? stored.lastScanAt : null;
      this.scan = idleProgress(sources.length);
    } catch {
      // Missing or unreadable cache is simply a fresh library.
    }
    this.emitChanged();
    return this.getSnapshot();
  }

  private async persistQueued(): Promise<void> {
    if (!this.accountHash) return;
    const hash = this.accountHash;
    const payload: PersistedLibrary = {
      version: 1,
      sources: this.sources,
      items: this.items,
      favorites: [...this.favorites],
      lastScanAt: this.lastScanAt,
    };
    const text = JSON.stringify(payload);
    this.persistChain = this.persistChain
      .catch(() => undefined)
      .then(async () => {
        const file = this.libraryFile(hash);
        try {
          mkdirSync(path.dirname(file), { recursive: true });
          const tmp = `${file}.tmp`;
          await fs.writeFile(tmp, text, 'utf8');
          await fs.rename(tmp, file);
        } catch {
          // Index persistence is best-effort; the live library still works.
        }
      });
    await this.persistChain;
  }

  private emitChanged(): void {
    this.onChanged?.(this.getSnapshot());
  }

  private emitProgress(force = false): void {
    const now = Date.now();
    if (!force && now - this.progressEmittedAt < PROGRESS_THROTTLE_MS) return;
    this.progressEmittedAt = now;
    this.onProgress?.({ ...this.scan });
  }

  async setSources(drafts: SourceDraft[]): Promise<LibrarySnapshot> {
    if (!Array.isArray(drafts)) throw new Error('文件夹列表无效');
    if (drafts.length > MAX_SOURCES) throw new Error(`一次最多选择 ${MAX_SOURCES} 个文件夹`);
    const previousColors = new Map(this.sources.map((source) => [source.id, source.color]));
    const seen = new Set<string>();
    const next: SourceFolder[] = [];
    for (const raw of drafts) {
      const id = String(raw?.id ?? '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      next.push({
        id: id.slice(0, 180),
        name: sanitizeText(raw.name, '未命名文件夹'),
        path: sanitizeText(raw.path, '我的文件'),
        recursive: raw.recursive !== false,
        color: previousColors.get(id) ?? SOURCE_COLORS[next.length % SOURCE_COLORS.length],
      });
    }
    const before = JSON.stringify(this.sources.map(({ color: _color, ...rest }) => rest));
    const after = JSON.stringify(next.map(({ color: _color, ...rest }) => rest));
    if (before === after) return this.getSnapshot();

    // Cancel whatever was running; its result belongs to an older selection.
    this.scanGeneration += 1;
    this.sources = next;
    const remaining = new Set(next.map((source) => source.id));
    this.items = this.items.filter((item) => remaining.has(item.sourceId));
    for (const id of [...this.favorites]) {
      if (!this.items.some((item) => item.id === id)) this.favorites.delete(id);
    }
    this.scan = idleProgress(next.length);
    this.thumbRev += 1;
    await this.persistQueued();
    this.emitChanged();
    if (next.length > 0 && this.auth.getStatus().authenticated) void this.startScan();
    return this.getSnapshot();
  }

  async refresh(): Promise<{ started: boolean; message?: string }> {
    if (!this.auth.getStatus().authenticated) return { started: false, message: '请先登录' };
    if (this.sources.length === 0) return { started: false, message: '还没有选择文件夹' };
    if (this.scan.status === 'scanning') return { started: false, message: '正在整理中，请稍候' };
    void this.startScan();
    return { started: true };
  }

  async toggleFavorite(id: string): Promise<LibrarySnapshot> {
    if (!this.items.some((item) => item.id === id)) return this.getSnapshot();
    if (this.favorites.has(id)) this.favorites.delete(id);
    else this.favorites.add(id);
    this.emitChanged();
    await this.persistQueued();
    return this.getSnapshot();
  }

  getThumbUrl(id: string, style: 'small' | 'large'): string | undefined {
    const pair = this.thumbUrls.get(id);
    if (!pair) return undefined;
    return style === 'large' ? pair.large ?? pair.small : pair.small ?? pair.large;
  }

  getItem(id: string): MediaItem | undefined {
    if (this.accountHash !== this.auth.getAccountHash()) return undefined;
    return this.items.find((item) => item.id === id);
  }

  private async startScan(): Promise<void> {
    if (this.scan.status === 'scanning') return;
    const sources = this.sources.map((source) => ({ ...source }));
    if (sources.length === 0 || !this.auth.getStatus().authenticated) return;
    const generation = ++this.scanGeneration;
    this.scan = {
      status: 'scanning',
      foldersDone: 0,
      sourcesDone: 0,
      sourcesTotal: sources.length,
      filesFound: 0,
      currentSource: sources[0]?.name ?? null,
      message: null,
    };
    this.emitProgress(true);
    try {
      const results = new Map<string, MediaItem[]>();
      const failures = new Map<string, string>();
      const scannedThumbs = new Map<string, ThumbPair>();
      let nextIndex = 0;
      const worker = async (): Promise<void> => {
        while (true) {
          if (generation !== this.scanGeneration) return;
          const index = nextIndex;
          nextIndex += 1;
          const source = sources[index];
          if (!source) return;
          this.scan.currentSource = source.name;
          try {
            const items = await this.scanSource(source, generation, scannedThumbs);
            if (generation !== this.scanGeneration) return;
            if (items) results.set(source.id, items);
          } catch (error) {
            if (generation !== this.scanGeneration) return;
            const message =
              error instanceof CloudError ? error.message : error instanceof Error ? error.message : '读取失败';
            failures.set(source.id, message);
            if (error instanceof CloudError && error.authExpired) {
              // An expired session affects every source; stop quietly and let login take over.
              for (const pending of sources) failures.set(pending.id, '登录已失效，请重新登录');
              this.scan.sourcesDone = sources.length;
              break;
            }
          }
          if (generation !== this.scanGeneration) return;
          this.scan.sourcesDone += 1;
          this.emitProgress(true);
        }
      };
      await Promise.all(Array.from({ length: Math.min(SCAN_WORKERS, sources.length) }, () => worker()));
      if (generation !== this.scanGeneration) return;

      const previousItems = this.items;
      const nextItems: MediaItem[] = [];
      const seenIds = new Set<string>();
      const nextThumbs = new Map<string, ThumbPair>();
      for (const source of sources) {
        const failed = failures.has(source.id);
        const list = failed ? previousItems.filter((item) => item.sourceId === source.id) : results.get(source.id) ?? [];
        for (const item of list) {
          if (seenIds.has(item.id)) continue;
          seenIds.add(item.id);
          nextItems.push(item);
          const pair = failed ? this.thumbUrls.get(item.id) : scannedThumbs.get(item.id);
          if (pair) nextThumbs.set(item.id, pair);
        }
      }
      this.items = nextItems;
      this.thumbUrls = nextThumbs;
      for (const id of [...this.favorites]) {
        if (!seenIds.has(id)) this.favorites.delete(id);
      }
      this.lastScanAt = Date.now();
      this.thumbRev += 1;
      this.scan.status = failures.size > 0 ? 'error' : 'done';
      this.scan.filesFound = nextItems.length;
      this.scan.currentSource = null;
      if (failures.size > 0) {
        const first = failures.values().next().value as string | undefined;
        this.scan.message =
          failures.size === sources.length
            ? first || '这次更新没有成功，请稍后重试'
            : `有 ${failures.size} 个文件夹未能更新，正在显示上次整理的内容`;
      }
      await this.persistQueued();
      this.emitProgress(true);
      this.emitChanged();
    } catch (error) {
      if (generation !== this.scanGeneration) return;
      this.scan.status = 'error';
      this.scan.currentSource = null;
      this.scan.message = error instanceof Error ? error.message : '整理文件夹时发生错误';
      this.emitProgress(true);
      this.emitChanged();
    }
  }

  private async scanSource(
    source: SourceFolder,
    generation: number,
    scannedThumbs: Map<string, ThumbPair>,
  ): Promise<MediaItem[] | null> {
    const queue: FolderEntry[] = [{ id: source.id, name: source.name }];
    const visitedFolders = new Set<string>();
    const collected: MediaItem[] = [];
    const seenItems = new Set<string>();
    while (queue.length > 0) {
      if (generation !== this.scanGeneration) return null;
      const folder = queue.shift()!;
      if (visitedFolders.has(folder.id)) continue;
      visitedFolders.add(folder.id);
      let cursor = '';
      const cursors = new Set<string>();
      while (true) {
        if (generation !== this.scanGeneration) return null;
        const page = await this.gateway.listFolderPage(folder.id, cursor, true);
        if (generation !== this.scanGeneration) return null;
        for (const child of page.folders) {
          if (!source.recursive) break;
          if (!visitedFolders.has(child.id)) queue.push(child);
        }
        for (const raw of page.media) {
          const kind = mediaKindFromName(raw.name);
          if (!kind || seenItems.has(raw.id)) continue;
          if (collected.length >= MAX_SCANNED_ITEMS) {
            throw new CloudError('这个文件夹里的照片和视频过多，请拆分成更小的文件夹后再试');
          }
          seenItems.add(raw.id);
          const item: MediaItem = {
            id: raw.id,
            name: raw.name,
            kind,
            ext: extensionOf(raw.name),
            size: raw.size,
            createdAt: raw.createdAt,
            updatedAt: raw.updatedAt,
            ...(raw.takenAt ? { takenAt: raw.takenAt } : {}),
            sourceId: source.id,
            folderId: folder.id,
            folderName: folder.id === source.id ? source.name : folder.name,
          };
          collected.push(item);
          scannedThumbs.set(raw.id, { small: raw.thumbSmall, large: raw.thumbLarge });
          this.scan.filesFound += 1;
        }
        this.emitProgress();
        if (!page.nextCursor || cursors.has(page.nextCursor)) break;
        cursors.add(page.nextCursor);
        cursor = page.nextCursor;
      }
      this.scan.foldersDone += 1;
      this.emitProgress();
    }
    return collected;
  }

  async clearAccountData(hash = this.accountHash): Promise<void> {
    this.scanGeneration += 1;
    await this.persistChain.catch(() => undefined);
    this.sources = [];
    this.items = [];
    this.favorites = new Set();
    this.lastScanAt = null;
    this.thumbRev += 1;
    this.thumbUrls = new Map();
    this.scan = idleProgress();
    this.accountHash = '';
    if (hash) {
      for (const folder of [path.join(this.dataRoot, hash), path.join(this.thumbsRoot, hash)]) {
        try {
          if (existsSync(folder)) await fs.rm(folder, { recursive: true, force: true });
        } catch {
          // Ignore locked cache files on logout; the credential itself is already gone.
        }
      }
    }
    this.emitChanged();
  }

  /** Remove a logged-out, locked account's cache without touching the active library. */
  async clearInactiveAccountData(hash: string): Promise<void> {
    if (!hash || hash === this.accountHash) return;
    await this.persistChain.catch(() => undefined);
    for (const folder of [path.join(this.dataRoot, hash), path.join(this.thumbsRoot, hash)]) {
      try {
        if (existsSync(folder)) await fs.rm(folder, { recursive: true, force: true });
      } catch {
        // Cache cleanup is best-effort; the credential is already gone.
      }
    }
  }

}
