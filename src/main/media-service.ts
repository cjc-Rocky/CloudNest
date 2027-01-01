import { app, dialog, net, protocol, shell } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { mkdir, mkdtemp, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DownloadEvent, MediaItem } from '../shared/types';
import { extensionOf, isLivePhoto } from '../shared/media';
import { AuthManager } from './cloud/auth-manager';
import type { CloudGateway } from './cloud/cloud-client';
import { DemoCloudClient } from './cloud/demo-client';
import { friendlyNetworkError } from './cloud/errors';
import { LibraryManager } from './library-manager';
import { extractLivePhoto, MAX_LIVP_BYTES, type LiveStillMime } from './live-photo';
import { safeRedirectTarget, safeRemoteUrl, safeTempExtension, sanitizeFilename } from './security';

export const MEDIA_SCHEME = 'cloudnest';

export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
      },
    },
  ]);
}

const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  wmv: 'video/x-ms-wmv',
  flv: 'video/x-flv',
  ts: 'video/mp2t',
  '3gp': 'video/3gpp',
};

export function mimeFromName(name: string): string {
  return MIME_BY_EXT[extensionOf(name)] ?? 'application/octet-stream';
}

const SAFE_THUMB_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/bmp']);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_THUMBNAIL_BYTES = 30 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const MAX_LIVE_BUILD_JOBS = 1;

interface LiveCacheMeta {
  stillMime: LiveStillMime;
  width?: number;
  height?: number;
  hasVideo: boolean;
  videoMime?: 'video/quicktime' | 'video/mp4';
  videoExt?: 'mov' | 'mp4';
}

function validThumbType(value: string | null | undefined): string | null {
  const type = (value ?? '').split(';')[0].trim().toLowerCase();
  if (!type) return 'image/jpeg';
  return SAFE_THUMB_TYPES.has(type) ? type : null;
}

interface MediaServiceOptions {
  auth: AuthManager;
  gateway: CloudGateway;
  library: LibraryManager;
  onDownload?: (event: DownloadEvent) => void;
  fetcher?: typeof fetch;
  demo?: DemoCloudClient;
}

export class MediaService {
  private readonly auth: AuthManager;
  private readonly gateway: CloudGateway;
  private readonly library: LibraryManager;
  private readonly onDownload?: (event: DownloadEvent) => void;
  private readonly fetcher: typeof fetch;
  private readonly demo?: DemoCloudClient;
  private readonly thumbInflight = new Map<string, Promise<Buffer | null>>();
  private readonly liveInflight = new Map<string, Promise<LiveCacheMeta | null>>();
  private readonly lastDownloadEmit = new Map<string, number>();
  private readonly externalOpenTemps = new Set<string>();
  private liveBuildActive = 0;
  private readonly liveBuildWaiters: (() => void)[] = [];

  constructor(options: MediaServiceOptions) {
    this.auth = options.auth;
    this.gateway = options.gateway;
    this.library = options.library;
    this.onDownload = options.onDownload;
    this.fetcher = options.fetcher ?? fetch;
    this.demo = options.demo;
  }

  attach(): void {
    void this.cleanupLegacyExternalTemps();
    protocol.handle(MEDIA_SCHEME, (request) => this.handleRequest(request).catch(() => this.textResponse('无法读取文件', 502)));
  }

  private async cleanupLegacyExternalTemps(): Promise<void> {
    // Versions before 1.1.9 used fixed, reusable names under this directory.
    try {
      await rm(path.join(app.getPath('temp'), 'cloudnest-open'), { recursive: true, force: true });
    } catch {
      // Best-effort cleanup; a player may still hold one of the old files open.
    }
  }

  private async cleanupExternalTemp(dir: string): Promise<void> {
    try {
      await rm(dir, { recursive: true, force: true });
      this.externalOpenTemps.delete(dir);
    } catch {
      // Keep it tracked so before-quit can retry after the external app releases it.
    }
  }

  cleanupExternalTempsSync(): void {
    for (const dir of [...this.externalOpenTemps]) {
      try {
        rmSync(dir, { recursive: true, force: true });
        this.externalOpenTemps.delete(dir);
      } catch {
        // Best-effort cleanup; never block logout or quit on a locked player file.
      }
    }
  }

  private textResponse(text: string, status = 404): Response {
    return new Response(text, {
      status,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
      },
    });
  }

  /** Never let Chromium persist a prior account's media in its HTTP cache. */
  private noStore(response: Response): Response {
    const headers = new Headers(response.headers);
    headers.set('cache-control', 'no-store');
    headers.delete('etag');
    headers.delete('last-modified');
    headers.delete('expires');
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }

  private async handleRequest(request: Request): Promise<Response> {
    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      return this.textResponse('地址无效', 400);
    }
    const host = url.hostname;
    let id = '';
    try {
      id = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
    } catch {
      return this.textResponse('文件标识无效', 400);
    }
    if (!id || id.length > 500) return this.textResponse('文件标识无效', 400);
    const item = this.library.getItem(id);
    if (!item) return this.textResponse('文件不在当前相册中', 404);
    if (host === 'thumb' || host === 'poster' || host === 'preview') {
      const style = host === 'thumb' ? 'small' : 'large';
      if (isLivePhoto(item.name)) {
        const still = await this.serveLiveStill(item, style);
        if (still) return still;
      }
      return this.serveThumbnail(item, style);
    }
    if (host === 'live-video') return this.serveLiveVideo(item, request);
    if (host === 'original') return this.serveOriginal(item, request);
    return this.textResponse('未知的资源类型', 404);
  }

  private liveDir(item: MediaItem): string {
    return path.join(this.library.liveCachePath, createHash('sha1').update(item.id).digest('hex'));
  }

  private async readLiveMeta(item: MediaItem): Promise<LiveCacheMeta | null> {
    const dir = this.liveDir(item);
    if (!dir) return null;
    try {
      const [raw, small, large] = await Promise.all([
        readFile(path.join(dir, 'meta.json'), 'utf8'),
        stat(path.join(dir, 'small.img')),
        stat(path.join(dir, 'large.img')),
      ]);
      const meta = JSON.parse(raw) as Partial<LiveCacheMeta>;
      if (
        !small.isFile() ||
        !large.isFile() ||
        (meta.stillMime !== 'image/jpeg' && meta.stillMime !== 'image/png') ||
        typeof meta.hasVideo !== 'boolean'
      ) {
        return null;
      }
      if (meta.hasVideo) {
        if (meta.videoMime !== 'video/quicktime' && meta.videoMime !== 'video/mp4') return null;
        const video = await stat(path.join(dir, 'video.bin'));
        if (!video.isFile() || video.size === 0) return null;
      }
      return meta as LiveCacheMeta;
    } catch {
      return null;
    }
  }

  private async acquireLiveBuild(): Promise<void> {
    if (this.liveBuildActive < MAX_LIVE_BUILD_JOBS) {
      this.liveBuildActive += 1;
      return;
    }
    await new Promise<void>((resolve) => this.liveBuildWaiters.push(resolve));
  }

  private releaseLiveBuild(): void {
    const next = this.liveBuildWaiters.shift();
    if (next) next();
    else this.liveBuildActive = Math.max(0, this.liveBuildActive - 1);
  }

  /**
   * Download the original .livp once, extract its still/video into the account cache,
   * and return metadata. At most one build runs at a time so a grid of Live Photos
   * cannot trigger a burst of large HEIC decodes or cloud downloads.
   */
  private async ensureLive(item: MediaItem): Promise<LiveCacheMeta | null> {
    if (!isLivePhoto(item.name) || !this.library.liveCachePath) return null;
    const cached = await this.readLiveMeta(item);
    if (cached) return cached;
    let pending = this.liveInflight.get(item.id);
    if (!pending) {
      pending = (async () => {
        await this.acquireLiveBuild();
        try {
          const again = await this.readLiveMeta(item);
          if (again) return again;
          const source = await this.fetchLiveSource(item);
          if (!source) return null;
          const assets = await extractLivePhoto(source);
          if (!assets) return null;
          const dir = this.liveDir(item);
          await mkdir(dir, { recursive: true });
          const writeAtomic = async (name: string, data: Buffer): Promise<void> => {
            const target = path.join(dir, name);
            const temp = `${target}.tmp`;
            await writeFile(temp, data);
            await rename(temp, target);
          };
          await writeAtomic('small.img', assets.small);
          await writeAtomic('large.img', assets.large);
          const meta: LiveCacheMeta = {
            stillMime: assets.stillMime,
            width: assets.width,
            height: assets.height,
            hasVideo: Boolean(assets.video && assets.videoMime),
            videoMime: assets.videoMime,
            videoExt: assets.videoExt,
          };
          if (meta.hasVideo && assets.video) await writeAtomic('video.bin', assets.video);
          await writeAtomic('meta.json', Buffer.from(JSON.stringify(meta), 'utf8'));
          return meta;
        } catch {
          return null;
        } finally {
          this.releaseLiveBuild();
        }
      })().finally(() => {
        this.liveInflight.delete(item.id);
      });
      this.liveInflight.set(item.id, pending);
    }
    return pending;
  }

  private async fetchLiveSource(item: MediaItem): Promise<Buffer | null> {
    try {
      const url = await this.gateway.getDownloadUrl(item.id);
      if (this.demo && url.startsWith('file://')) {
        const target = fileURLToPath(url);
        const info = await stat(target);
        if (!info.isFile() || info.size <= 0 || info.size > MAX_LIVP_BYTES) return null;
        return await readFile(target);
      }
      let current = safeRemoteUrl(url);
      for (let hop = 0; current && hop <= MAX_REDIRECTS; hop += 1) {
        const response = await this.fetcher(current, {
          redirect: 'manual',
          signal: AbortSignal.timeout(120_000),
        });
        if (REDIRECT_STATUSES.has(response.status)) {
          const location = response.headers.get('location');
          try {
            await response.body?.cancel();
          } catch {
            // ignore
          }
          current = safeRedirectTarget(current, location);
          continue;
        }
        if (!response.ok) return null;
        const declared = Number(response.headers.get('content-length') ?? 0);
        if (Number.isFinite(declared) && declared > MAX_LIVP_BYTES) return null;
        const data = Buffer.from(await response.arrayBuffer());
        return data.byteLength > 0 && data.byteLength <= MAX_LIVP_BYTES ? data : null;
      }
      return null;
    } catch {
      return null;
    }
  }

  private async serveLiveStill(item: MediaItem, style: 'small' | 'large'): Promise<Response | null> {
    const meta = await this.ensureLive(item);
    if (!meta) return null;
    try {
      const data = await readFile(path.join(this.liveDir(item), style === 'small' ? 'small.img' : 'large.img'));
      if (data.byteLength === 0) return null;
      return new Response(Uint8Array.from(data), {
        headers: {
          'content-type': meta.stillMime,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        },
      });
    } catch {
      return null;
    }
  }

  private async serveLiveVideo(item: MediaItem, request: Request): Promise<Response> {
    const meta = await this.ensureLive(item);
    if (!meta?.hasVideo || !meta.videoMime) return this.textResponse('这段实况没有可播放的视频', 404);
    let data: Buffer;
    try {
      data = await readFile(path.join(this.liveDir(item), 'video.bin'));
    } catch {
      return this.textResponse('实况视频暂不可用', 404);
    }
    const total = data.byteLength;
    if (total === 0) return this.textResponse('实况视频暂不可用', 404);
    const headers: Record<string, string> = {
      'content-type': meta.videoMime,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'accept-ranges': 'bytes',
    };
    if (request.method === 'HEAD') {
      return new Response(null, { status: 200, headers: { ...headers, 'content-length': String(total) } });
    }
    const range = request.headers.get('range');
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (match && (match[1] || match[2])) {
        let start: number;
        let end: number;
        if (!match[1]) {
          const suffix = Number(match[2]);
          if (!Number.isFinite(suffix) || suffix <= 0) return this.textResponse('请求范围无效', 416);
          start = Math.max(0, total - suffix);
          end = total - 1;
        } else {
          start = Number(match[1]);
          end = match[2] ? Number(match[2]) : total - 1;
          if (!Number.isFinite(start) || !Number.isFinite(end)) return this.textResponse('请求范围无效', 416);
          end = Math.min(end, total - 1);
        }
        if (start < 0 || start >= total || start > end) return this.textResponse('请求范围无效', 416);
        const chunk = data.subarray(start, end + 1);
        return new Response(Uint8Array.from(chunk), {
          status: 206,
          headers: {
            ...headers,
            'content-length': String(chunk.byteLength),
            'content-range': `bytes ${start}-${end}/${total}`,
          },
        });
      }
    }
    return new Response(Uint8Array.from(data), {
      status: 200,
      headers: { ...headers, 'content-length': String(total) },
    });
  }

  private thumbPaths(item: MediaItem, style: 'small' | 'large'): { file: string; type: string } {
    const dir = this.library.thumbCachePath;
    const hash = createHash('sha1').update(item.id).digest('hex');
    return { file: path.join(dir, `${hash}-${style}.img`), type: path.join(dir, `${hash}-${style}.type`) };
  }

  private async serveThumbnail(item: MediaItem, style: 'small' | 'large'): Promise<Response> {
    const paths = this.thumbPaths(item, style);
    if (this.auth.getStatus().authenticated && existsSync(paths.file)) {
      try {
        const [data, storedType] = await Promise.all([
          readFile(paths.file),
          readFile(paths.type, 'utf8').catch(() => 'image/jpeg'),
        ]);
        const type = validThumbType(storedType) ?? 'image/jpeg';
        return new Response(Uint8Array.from(data), {
          headers: {
            'content-type': type,
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
          },
        });
      } catch {
        // fall through to a network fetch
      }
    }
    const key = `${item.id}:${style}`;
    let pending = this.thumbInflight.get(key);
    if (!pending) {
      pending = this.loadThumbnail(item, style, paths).finally(() => {
        this.thumbInflight.delete(key);
      });
      this.thumbInflight.set(key, pending);
    }
    const data = await pending;
    if (!data) return this.textResponse('缩略图暂不可用', 404);
    const type = validThumbType(await readFile(paths.type, 'utf8').catch(() => '')) ?? 'image/jpeg';
    return new Response(Uint8Array.from(data), {
    headers: { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
    });
  }

  private async loadThumbnail(
    item: MediaItem,
    style: 'small' | 'large',
    paths: { file: string; type: string },
  ): Promise<Buffer | null> {
    const sourceUrl = this.library.getThumbUrl(item.id, style);
    if (!sourceUrl) return null;
    try {
      if (sourceUrl.startsWith('demo://') && this.demo) {
        const target = this.demo.resolveDemoAsset(sourceUrl);
        if (!target) return null;
        const data = await readFile(target);
        const type = mimeFromName(target);
        await this.writeThumbCache(paths, data, type);
        return data;
      }
      let current = safeRemoteUrl(sourceUrl);
      for (let hop = 0; current && hop <= MAX_REDIRECTS; hop += 1) {
        const response = await this.fetcher(current, {
          signal: AbortSignal.timeout(30_000),
          redirect: 'manual',
        });
        if (REDIRECT_STATUSES.has(response.status)) {
          const location = response.headers.get('location');
          try {
            await response.body?.cancel();
          } catch {
            // ignore
          }
          current = safeRedirectTarget(current, location);
          continue;
        }
        if (!response.ok) return null;
        const type = validThumbType(response.headers.get('content-type'));
        if (!type) return null;
        const declaredLength = Number(response.headers.get('content-length') ?? 0);
        if (Number.isFinite(declaredLength) && declaredLength > MAX_THUMBNAIL_BYTES) return null;
        const data = Buffer.from(await response.arrayBuffer());
        if (data.length === 0 || data.length > MAX_THUMBNAIL_BYTES) return null;
        await this.writeThumbCache(paths, data, type);
        return data;
      }
      return null;
    } catch {
      return null;
    }
  }

  private async writeThumbCache(
    paths: { file: string; type: string },
    data: Buffer,
    type: string,
  ): Promise<void> {
    try {
      await mkdir(path.dirname(paths.file), { recursive: true });
      const tmp = `${paths.file}.tmp`;
      await writeFile(tmp, data);
      await rename(tmp, paths.file);
      await writeFile(paths.type, type);
    } catch {
      // Serving the already-fetched buffer matters more than caching it.
    }
  }

  private async serveOriginal(item: MediaItem, request: Request): Promise<Response> {
    let lastStatus = 502;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let target = '';
      try {
        target = await this.gateway.getDownloadUrl(item.id);
      } catch {
        return this.textResponse('暂时无法获取原文件', 502);
      }
      const initial = this.demo && target.startsWith('file://') ? target : safeRemoteUrl(target);
      if (!initial) return this.textResponse('原文件地址不安全，已取消读取', 502);
      try {
        const headers = new Headers();
        const range = request.headers.get('range');
        if (range) headers.set('range', range);
        const ifRange = request.headers.get('if-range');
        if (ifRange) headers.set('if-range', ifRange);
        let current = initial;
        let response: Response | null = null;
        for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
          const candidate = await net.fetch(current, {
            method: request.method === 'HEAD' ? 'HEAD' : 'GET',
            headers,
            redirect: 'manual',
          });
          if (REDIRECT_STATUSES.has(candidate.status)) {
            const location = candidate.headers.get('location');
            try {
              await candidate.body?.cancel();
            } catch {
              // ignore
            }
            const next = this.demo && location ? new URL(location, current).href : '';
            const allowed = this.demo && next.startsWith('file://') ? next : safeRedirectTarget(current, location);
            if (!allowed) {
              lastStatus = 502;
              response = null;
              break;
            }
            current = allowed;
            continue;
          }
          response = candidate;
          break;
        }
        if (response && (response.ok || response.status === 206)) return this.noStore(response);
        if (!response) break;
        lastStatus = response.status;
        if (response.status !== 401 && response.status !== 403 && response.status !== 404) break;
      } catch {
        // Retry once with a freshly obtained pre-signed URL.
      }
    }
    return this.textResponse('原文件读取失败', lastStatus >= 400 && lastStatus < 600 ? lastStatus : 502);
  }

  private emitDownload(event: DownloadEvent, force = false): void {
    const now = Date.now();
    const last = this.lastDownloadEmit.get(event.id) ?? 0;
    if (!force && event.state === 'downloading' && now - last < 160) return;
    this.lastDownloadEmit.set(event.id, now);
    this.onDownload?.(event);
  }

  private async downloadTo(item: MediaItem, destination: string, external: boolean): Promise<void> {
    const tmp = `${destination}.part`;
    let handle: Awaited<ReturnType<typeof open>> | null = null;
    try {
      const url = await this.gateway.getDownloadUrl(item.id);
      let current = this.demo && url.startsWith('file://') ? url : safeRemoteUrl(url);
      if (!current) throw new Error('下载地址不安全，已取消保存');
      let response: Response | null = null;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
        const candidate: Response = await this.fetcher(current, { redirect: 'manual' });
        if (REDIRECT_STATUSES.has(candidate.status)) {
          const location: string | null = candidate.headers.get('location');
          try {
            await candidate.body?.cancel();
          } catch {
            // ignore
          }
          const next: string = this.demo && location ? new URL(location, current).href : '';
          current = this.demo && next.startsWith('file://') ? next : safeRedirectTarget(current, location);
          if (!current) throw new Error('下载地址不安全，已取消保存');
          continue;
        }
        response = candidate;
        break;
      }
      if (!response) throw new Error('下载失败：重定向次数过多');
      if (!response.ok || !response.body) {
        const status = response.status;
        throw new Error(status === 403 ? '下载链接已失效，请稍后重试' : `下载失败（HTTP ${status}）`);
      }
      const total = Number(response.headers.get('content-length')) || null;
      await mkdir(path.dirname(tmp), { recursive: true });
      handle = await open(tmp, 'w');
      const reader = response.body.getReader();
      let received = 0;
      this.emitDownload({ id: item.id, name: item.name, received, total, state: 'downloading', external }, true);
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        await handle.write(value);
        received += value.byteLength;
        this.emitDownload({ id: item.id, name: item.name, received, total, state: 'downloading', external });
      }
      await handle.close();
      handle = null;
      await rename(tmp, destination);
      this.emitDownload({ id: item.id, name: item.name, received, total, state: 'done', path: destination, external }, true);
    } catch (error) {
      try {
        await handle?.close();
      } catch {
        // ignore
      }
      await rm(tmp, { force: true }).catch(() => undefined);
      const message =
        error instanceof Error && (error.message.startsWith('下载') || error.message.startsWith('下载链接') || error.message.startsWith('演示'))
          ? error.message
          : friendlyNetworkError(error) || '下载失败，请稍后重试';
      this.emitDownload({ id: item.id, name: item.name, received: 0, total: null, state: 'error', error: message, external }, true);
      throw new Error(message);
    }
  }

  async download(id: string): Promise<{ canceled: boolean; path?: string }> {
    const item = this.library.getItem(id);
    if (!item) throw new Error('这个文件已不在相册中');
    const result = await dialog.showSaveDialog({
      title: '保存到本地',
      buttonLabel: '保存',
      defaultPath: path.join(app.getPath('downloads'), sanitizeFilename(item.name)),
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    await this.downloadTo(item, result.filePath, false);
    return { canceled: false, path: result.filePath };
  }

  async openExternally(id: string): Promise<{ started: boolean }> {
    const item = this.library.getItem(id);
    if (!item) return { started: false };
    void this.runOpenExternally(item);
    return { started: true };
  }

  private async runOpenExternally(item: MediaItem): Promise<void> {
    const ext = safeTempExtension(item.name);
    let dir = '';
    try {
      const base = path.join(app.getPath('temp'), 'cloudnest-open');
      await mkdir(base, { recursive: true });
      dir = await mkdtemp(path.join(base, 'run-'));
      this.externalOpenTemps.add(dir);
      // A fresh unpredictable directory removes the reusable fixed path. The old
      // on-disk cache is not consulted, so a replaced file can never be reopened.
      const destination = path.join(dir, `media.${ext}`);
      await this.downloadTo(item, destination, true);
      const error = await shell.openPath(destination);
      if (error) {
        this.emitDownload(
          { id: item.id, name: item.name, received: 0, total: null, state: 'error', error: '系统里没有可以打开此文件的应用', external: true },
          true,
        );
        await this.cleanupExternalTemp(dir);
      }
    } catch {
      if (dir) await this.cleanupExternalTemp(dir);
      // downloadTo already emitted the error.
    }
  }
}
