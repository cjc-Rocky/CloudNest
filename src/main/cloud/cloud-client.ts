import type { FolderEntry, QuotaInfo } from '../../shared/types';
import type { AuthManager } from './auth-manager';
import { CloudError, friendlyNetworkError, isAuthFailureText } from './errors';
import {
  AUTH_HTTP,
  buildPersonalHeaders,
  buildUserHeaders,
  type FetchLike,
} from './protocol';
import { safeRemoteUrl } from '../security';

export interface ListedMedia {
  id: string;
  name: string;
  size: number;
  createdAt: string;
  updatedAt: string;
  /** Capture time reported by MCloud's mediaMetaInfo.takenAt (EXIF/video metadata). */
  takenAt?: string;
  thumbSmall?: string;
  thumbLarge?: string;
}

export interface CloudListPage {
  folders: FolderEntry[];
  media: ListedMedia[];
  nextCursor: string | null;
}

export interface CloudGateway {
  resolveHost(): Promise<string>;
  listFolderPage(parentId: string, cursor: string, withThumbs: boolean): Promise<CloudListPage>;
  listFoldersOnly(parentId: string): Promise<FolderEntry[]>;
  getDownloadUrl(fileId: string): Promise<string>;
  getQuota(): Promise<QuotaInfo | null>;
}

const ROOT_ID = '/';
const RETRY_DELAY_MS = 450;
const MAX_API_RESPONSE_CHARS = 16 * 1024 * 1024;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function upstreamError(json: Record<string, unknown>): { message: string; code: string } {
  const code = String(json.code ?? '');
  const data = (json.data ?? {}) as Record<string, unknown>;
  const result = (data.result ?? {}) as Record<string, unknown>;
  const detail = String(result.resultDesc ?? json.resultDesc ?? '').trim();
  const base = String(json.message ?? json.msg ?? '').trim() || `移动云盘拒绝了请求${code ? `（${code}）` : ''}`;
  return { message: detail && !base.includes(detail) ? `${base}：${detail}` : base, code };
}

function isAllowedApiHost(hostname: string): boolean {
  return hostname === 'yun.139.com' || hostname.endsWith('.yun.139.com');
}

function safeUrl(value: unknown): string | undefined {
  return safeRemoteUrl(value) ?? undefined;
}

export class CloudClient implements CloudGateway {
  private host: string | null = null;
  private hostPromise: Promise<string> | null = null;
  private readonly auth: AuthManager;
  private readonly fetchImpl: FetchLike;

  constructor(auth: AuthManager, fetchImpl: FetchLike = fetch) {
    this.auth = auth;
    this.fetchImpl = fetchImpl;
  }

  resetHost(): void {
    this.host = null;
    this.hostPromise = null;
  }

  async resolveHost(): Promise<string> {
    if (this.host) return this.host;
    if (!this.hostPromise) {
      this.hostPromise = this.queryHost()
        .then((value) => {
          this.host = value;
          return value;
        })
        .finally(() => {
          this.hostPromise = null;
        });
    }
    return this.hostPromise;
  }

  private async queryHost(): Promise<string> {
    const account = this.auth.getAccount();
    if (!account) return AUTH_HTTP.FALLBACK_PERSONAL_HOST;
    try {
      const json = await this.request(
        `${AUTH_HTTP.USER_HOST}/user/route/qryRoutePolicy`,
        { userInfo: { userType: 1, accountType: 1, accountName: account }, modAddrType: 1 },
        false,
      );
      const data = (json.data ?? {}) as Record<string, unknown>;
      const routes = Array.isArray(data.routePolicyList) ? data.routePolicyList : [];
      for (const route of routes) {
        const item = route as Record<string, unknown>;
        if (item.modName !== 'personal' || typeof item.httpsUrl !== 'string') continue;
        try {
          const parsed = new URL(item.httpsUrl);
          if (parsed.protocol === 'https:' && isAllowedApiHost(parsed.hostname)) {
            return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
          }
        } catch {
          // Try the next route or fall back to the well-known personal host.
        }
      }
    } catch (error) {
      if (error instanceof CloudError && error.authExpired) throw error;
      // The default host is still worth trying when route discovery is unavailable.
    }
    return AUTH_HTTP.FALLBACK_PERSONAL_HOST;
  }

  private async request(
    url: string,
    payload: Record<string, unknown>,
    personal: boolean,
    retries = 2,
  ): Promise<Record<string, unknown>> {
    let lastNetworkError: unknown = null;
    let refreshedForAuth = false;
    let attempt = 0;
    const requestEpoch = this.auth.getSessionEpoch();
    const staleSessionError = () =>
      new CloudError('账号已切换，旧的请求已取消', { retryable: true, code: 'STALE_ACCOUNT' });
    const assertCurrentAccount = () => {
      if (this.auth.getSessionEpoch() !== requestEpoch) throw staleSessionError();
    };
    while (attempt <= retries) {
      attempt += 1;
      assertCurrentAccount();
      let authorization: string;
      try {
        authorization = await this.auth.ensureFresh(false);
      } catch (error) {
        if (error instanceof CloudError) throw error;
        throw new CloudError('登录已失效，请重新扫码登录', { authExpired: true });
      }
      assertCurrentAccount();
      const bodyString = JSON.stringify(payload);
      const headers = personal
        ? buildPersonalHeaders(bodyString, authorization)
        : buildUserHeaders(bodyString, authorization);
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method: 'POST',
          headers,
          body: bodyString,
          signal: AbortSignal.timeout(25_000),
        });
      } catch (error) {
        assertCurrentAccount();
        lastNetworkError = error;
        if (attempt <= retries) {
          await sleep(RETRY_DELAY_MS * attempt);
          continue;
        }
        const friendly = friendlyNetworkError(error);
        throw new CloudError(friendly || '请求中国移动云盘失败，请稍后重试', { retryable: true });
      }
      assertCurrentAccount();
      if ((response.status === 429 || response.status >= 500) && attempt <= retries) {
        await sleep(RETRY_DELAY_MS * attempt);
        continue;
      }
      const declaredLength = Number(response.headers.get('content-length') ?? 0);
      if (Number.isFinite(declaredLength) && declaredLength > MAX_API_RESPONSE_CHARS) {
        throw new CloudError('移动云盘返回的数据异常偏大，已停止读取');
      }
      const text = await response.text();
      assertCurrentAccount();
      if (text.length > MAX_API_RESPONSE_CHARS) throw new CloudError('移动云盘返回的数据异常偏大，已停止读取');
      let json: Record<string, unknown> | null = null;
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        if (response.status === 401 || response.status === 403) {
          if (!refreshedForAuth) {
            refreshedForAuth = true;
            try {
              await this.auth.ensureFresh(true);
              assertCurrentAccount();
              attempt -= 1;
              continue;
            } catch (error) {
              if (error instanceof CloudError) throw error;
            }
          }
          await this.auth.invalidateIfCurrent(requestEpoch);
          throw new CloudError('登录已失效，请重新扫码登录', { authExpired: true });
        }
        throw new CloudError(`移动云盘返回了无法识别的内容（HTTP ${response.status}）`);
      }
      if (json.success === false || (json.code !== undefined && String(json.code) !== '0' && json.success !== true)) {
        const { message, code } = upstreamError(json);
        const authFailure = isAuthFailureText(message, code);
        if (authFailure && !refreshedForAuth) {
          refreshedForAuth = true;
          try {
            await this.auth.ensureFresh(true);
            assertCurrentAccount();
            attempt -= 1;
            continue;
          } catch (error) {
            if (error instanceof CloudError) {
              if (error.authExpired) throw error;
              throw error;
            }
          }
        }
        if (authFailure) {
          await this.auth.invalidateIfCurrent(requestEpoch);
          throw new CloudError('登录已失效，请重新扫码登录', { authExpired: true, code });
        }
        throw new CloudError(message, { code });
      }
      return json;
    }
    const friendly = friendlyNetworkError(lastNetworkError);
    throw new CloudError(friendly || '请求中国移动云盘失败，请稍后重试', { retryable: true });
  }

  async listFolderPage(parentId: string, cursor: string, withThumbs: boolean): Promise<CloudListPage> {
    const host = await this.resolveHost();
    const payload: Record<string, unknown> = {
      orderBy: 'updated_at',
      orderDirection: 'DESC',
      pageInfo: { pageCursor: cursor || '', pageSize: withThumbs ? 50 : 100 },
      parentFileId: parentId || ROOT_ID,
    };
    if (withThumbs) payload.imageThumbnailStyleList = ['Small', 'Large'];
    let json: Record<string, unknown>;
    try {
      json = await this.request(`${host}/file/list`, payload, true);
    } catch (error) {
      if (!withThumbs || !(error instanceof CloudError) || error.authExpired) throw error;
      // Some large photo folders reset the connection when thumbnails are requested.
      // A smaller page or metadata-only fallback keeps content browsing usable.
      try {
        json = await this.request(
          `${host}/file/list`,
          {
            ...payload,
            pageInfo: { pageCursor: cursor || '', pageSize: 20 },
            imageThumbnailStyleList: ['Small', 'Large'],
          },
          true,
        );
      } catch (secondError) {
        if (secondError instanceof CloudError && secondError.authExpired) throw secondError;
        const fallback = { ...payload };
        delete fallback.imageThumbnailStyleList;
        fallback.pageInfo = { pageCursor: cursor || '', pageSize: 50 };
        json = await this.request(`${host}/file/list`, fallback, true);
      }
    }
    const data = (json.data ?? {}) as Record<string, unknown>;
    const rawItems = Array.isArray(data.items) ? data.items : [];
    const folders: FolderEntry[] = [];
    const media: ListedMedia[] = [];
    for (const raw of rawItems) {
      const item = raw as Record<string, unknown>;
      const id = String(item.fileId ?? '');
      const name = String(item.name ?? '');
      if (!id || !name || id.length > 512 || name.length > 1024) continue;
      if (String(item.type ?? '').toLowerCase() === 'folder') {
        folders.push({ id, name });
        continue;
      }
      const mediaInfo =
        item.mediaMetaInfo && typeof item.mediaMetaInfo === 'object'
          ? (item.mediaMetaInfo as Record<string, unknown>)
          : null;
      const rawTakenAt = typeof mediaInfo?.takenAt === 'string' ? mediaInfo.takenAt.trim() : '';
      const takenAt = rawTakenAt && rawTakenAt.length <= 64 ? rawTakenAt : undefined;
      const thumbnailList = Array.isArray(item.thumbnailUrls)
        ? item.thumbnailUrls
        : Array.isArray(item.thumbnails)
          ? item.thumbnails
          : [];
      let thumbSmall: string | undefined;
      let thumbLarge: string | undefined;
      for (const rawThumb of thumbnailList) {
        const thumb = rawThumb as Record<string, unknown>;
        const style = String(thumb.style ?? '').toLowerCase();
        const value = safeUrl(thumb.url);
        if (!value) continue;
        if (style.includes('small')) thumbSmall = value;
        if (style.includes('large')) thumbLarge = value;
      }
      if (!thumbSmall && thumbnailList.length > 0) {
        thumbSmall = safeUrl((thumbnailList[thumbnailList.length - 1] as Record<string, unknown>)?.url);
      }
      if (!thumbLarge) thumbLarge = thumbSmall;
      media.push({
        id,
        name,
        size: Number(item.size ?? 0) || 0,
        createdAt: String(item.createdAt ?? ''),
        updatedAt: String(item.updatedAt ?? ''),
        ...(takenAt ? { takenAt } : {}),
        thumbSmall,
        thumbLarge,
      });
    }
    const nextCursor = typeof data.nextPageCursor === 'string' && data.nextPageCursor ? data.nextPageCursor : null;
    return { folders, media, nextCursor };
  }

  async listFoldersOnly(parentId: string): Promise<FolderEntry[]> {
    const folders: FolderEntry[] = [];
    const seenCursors = new Set<string>();
    let cursor = '';
    do {
      const page = await this.listFolderPage(parentId, cursor, false);
      folders.push(...page.folders);
      if (!page.nextCursor || seenCursors.has(page.nextCursor)) break;
      seenCursors.add(page.nextCursor);
      cursor = page.nextCursor;
    } while (true);
    return folders.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
  }

  async getDownloadUrl(fileId: string): Promise<string> {
    const host = await this.resolveHost();
    const json = await this.request(`${host}/file/getDownloadUrl`, { fileId }, true);
    const data = (json.data ?? {}) as Record<string, unknown>;
    const cdn = safeUrl(data.cdnUrl);
    const normal = safeUrl(data.url);
    const url = data.cdnSwitch && cdn ? cdn : normal || cdn;
    if (!url) throw new CloudError('移动云盘暂时没有返回这个文件的下载地址');
    return url;
  }

  async getQuota(): Promise<QuotaInfo | null> {
    try {
      const json = await this.request(
        `${AUTH_HTTP.USER_HOST}/user/disk/quota/detail`,
        { userDomainId: this.auth.getUserDomainId() },
        false,
        0,
      );
      const data = (json.data ?? {}) as Record<string, unknown>;
      const totalMb = Number(data.diskSize ?? 0);
      const freeMb = Number(data.freeDiskSize ?? 0);
      if (!Number.isFinite(totalMb) || totalMb <= 0) return null;
      const totalBytes = totalMb * 1024 * 1024;
      const freeBytes = Math.max(0, Math.min(totalBytes, (Number.isFinite(freeMb) ? freeMb : 0) * 1024 * 1024));
      return { totalBytes, freeBytes, usedBytes: Math.max(0, totalBytes - freeBytes) };
    } catch (error) {
      if (error instanceof CloudError && error.authExpired) throw error;
      return null;
    }
  }
}
