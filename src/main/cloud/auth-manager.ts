import { app, safeStorage } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, promises as fs, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { AuthStatus, QuotaInfo } from '../../shared/types';
import {
  AUTH_HTTP,
  type FetchLike,
  maskAccount,
  parseAuthorization,
  type ParsedAuthorization,
} from './protocol';
import { CloudError, friendlyNetworkError, isAuthFailureText } from './errors';

const REFRESH_EARLY_MS = 15 * 24 * 60 * 60 * 1000;
const REFRESH_FALLBACK_MS = 20 * 24 * 60 * 60 * 1000;

interface StoredCredential {
  authorization: string;
  userDomainId: string;
  savedAt: number;
  refreshedAt: number;
  quota?: QuotaInfo | null;
}

export interface AuthManagerOptions {
  fetchImpl?: FetchLike;
  onChanged?: (status: AuthStatus) => void;
  demo?: boolean;
  userDataPath?: string;
}

function readXml(xml: string, tag: string): string {
  const match = new RegExp(`<${tag}>\\s*([\\s\\S]*?)\\s*</${tag}>`, 'i').exec(xml);
  return match ? match[1] : '';
}

function xmlUnescape(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function xmlEscape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export class AuthManager {
  private readonly fetchImpl: FetchLike;
  private readonly onChanged?: (status: AuthStatus) => void;
  private readonly demo: boolean;
  private readonly basePath: string;
  private readonly filePath: string;
  private credential: StoredCredential | null = null;
  private quota: QuotaInfo | null = null;
  private needsReauth = false;
  private readonly demoAuthorization: string;

  constructor(options: AuthManagerOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.onChanged = options.onChanged;
    this.demo = options.demo ?? false;
    this.basePath = options.userDataPath ?? app.getPath('userData');
    this.filePath = path.join(this.basePath, 'secure', 'session.bin');
    const demoInfo = Buffer.from('pc:13800006688:demo-session', 'utf8').toString('base64');
    this.demoAuthorization = demoInfo;
  }

  init(): AuthStatus {
    if (this.demo) {
      this.credential = {
        authorization: this.demoAuthorization,
        userDomainId: 'demo',
        savedAt: Date.now(),
        refreshedAt: Date.now(),
        quota: { totalBytes: 2.2 * 1024 ** 4, usedBytes: 638 * 1024 ** 3, freeBytes: 2.2 * 1024 ** 4 - 638 * 1024 ** 3 },
      };
      this.quota = this.credential.quota ?? null;
      return this.getStatus();
    }
    try {
      if (existsSync(this.filePath)) {
        if (!safeStorage.isEncryptionAvailable()) {
          this.needsReauth = false;
          return this.getStatus();
        }
        const encrypted = readFileSync(this.filePath);
        const stored = JSON.parse(safeStorage.decryptString(encrypted)) as StoredCredential;
        if (stored?.authorization) {
          const parsed = parseAuthorization(stored.authorization);
          if (parsed.expiration !== null && parsed.expiration <= Date.now() + 60_000) {
            this.needsReauth = true;
            this.removeStoredFile();
          } else {
            this.credential = stored;
            this.quota = stored.quota ?? null;
          }
        }
      }
    } catch {
      this.credential = null;
      this.quota = null;
      this.removeStoredFile();
    }
    return this.getStatus();
  }

  getStatus(): AuthStatus {
    if (!this.credential) {
      return {
        authenticated: false,
        accountMasked: null,
        expiresAt: null,
        quota: null,
        needsReauth: this.needsReauth,
        demo: this.demo,
      };
    }
    let info: ParsedAuthorization;
    try {
      info = parseAuthorization(this.credential.authorization);
    } catch {
      return {
        authenticated: false,
        accountMasked: null,
        expiresAt: null,
        quota: null,
        needsReauth: true,
        demo: this.demo,
      };
    }
    return {
      authenticated: true,
      accountMasked: maskAccount(info.account),
      expiresAt: info.expiration,
      quota: this.quota,
      needsReauth: false,
      demo: this.demo,
    };
  }

  getAuthorization(): string {
    if (!this.credential) throw new CloudError('登录已失效，请重新扫码登录', { authExpired: true });
    return this.credential.authorization;
  }

  getUserDomainId(): string {
    return this.credential?.userDomainId ?? '';
  }

  getAccount(): string {
    if (!this.credential) return '';
    return parseAuthorization(this.credential.authorization).account;
  }

  getAccountHash(): string {
    if (this.demo) return 'demo';
    const account = this.getAccount();
    return account ? createHash('sha256').update(account).digest('hex').slice(0, 24) : '';
  }

  getAccountMasked(): string {
    const account = this.getAccount();
    return account ? maskAccount(account) : '';
  }

  isDemo(): boolean {
    return this.demo;
  }

  async acceptCredential(authorization: string, userDomainId = '', emit = true): Promise<AuthStatus> {
    const info = parseAuthorization(authorization);
    if (info.expiration !== null && info.expiration <= Date.now() + 60_000) {
      throw new Error('这次登录凭据已过期，请重新扫码');
    }
    const now = Date.now();
    this.credential = {
      authorization: info.authorization,
      userDomainId,
      savedAt: now,
      refreshedAt: now,
    };
    this.quota = null;
    this.needsReauth = false;
    await this.persist();
    if (emit) this.emit();
    return this.getStatus();
  }

  notifyChange(): void {
    this.emit();
  }

  async setQuota(quota: QuotaInfo | null): Promise<void> {
    this.quota = quota;
    if (this.credential) {
      this.credential.quota = quota;
      await this.persist();
    }
    this.emit();
  }

  async ensureFresh(force = false): Promise<string> {
    if (this.demo) return this.getAuthorization();
    if (!this.credential) throw new CloudError('登录已失效，请重新扫码登录', { authExpired: true });
    const info = parseAuthorization(this.credential.authorization);
    const now = Date.now();
    if (info.expiration !== null && info.expiration <= now + 60_000) {
      this.invalidate();
      throw new CloudError('登录已过期，请重新扫码登录', { authExpired: true, code: 'AUTH_EXPIRED' });
    }
    const dueAt =
      info.expiration !== null
        ? info.expiration - REFRESH_EARLY_MS
        : (this.credential.refreshedAt || this.credential.savedAt) + REFRESH_FALLBACK_MS;
    if (!force && now < dueAt) return this.credential.authorization;
    return this.refresh(info);
  }

  private async refresh(info: ParsedAuthorization): Promise<string> {
    const xmlBody = `<root><token>${xmlEscape(info.tokenPart)}</token><account>${xmlEscape(info.account)}</account><clienttype>656</clienttype></root>`;
    let xml = '';
    try {
      const response = await this.fetchImpl(AUTH_HTTP.REFRESH_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/xml' },
        body: xmlBody,
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          this.invalidate();
          throw new CloudError('授权续期失败，请重新扫码登录', { authExpired: true });
        }
        throw new CloudError(`授权续期失败（HTTP ${response.status}），请稍后重试`, { retryable: true });
      }
      xml = await response.text();
    } catch (error) {
      if (error instanceof CloudError) throw error;
      const friendly = friendlyNetworkError(error) || '授权续期失败，请稍后重试';
      throw new CloudError(friendly, { retryable: true });
    }
    if (readXml(xml, 'return') !== '0' || !readXml(xml, 'token')) {
      const detail = xmlUnescape(readXml(xml, 'desc'));
      if (!detail || isAuthFailureText(detail)) this.invalidate();
      throw new CloudError(detail ? `授权续期失败：${detail}` : '授权续期失败，请重新扫码登录', {
        authExpired: !detail || isAuthFailureText(detail),
      });
    }
    const token = xmlUnescape(readXml(xml, 'token'));
    const authorization = Buffer.from(`pc:${info.account}:${token}`, 'utf8').toString('base64');
    this.credential = {
      ...this.credential!,
      authorization,
      refreshedAt: Date.now(),
    };
    await this.persist();
    this.emit();
    return authorization;
  }

  async invalidate(): Promise<void> {
    this.credential = null;
    this.quota = null;
    this.needsReauth = true;
    this.removeStoredFile();
    this.emit();
  }

  async logout(): Promise<void> {
    this.credential = null;
    this.quota = null;
    this.needsReauth = false;
    this.removeStoredFile();
    this.emit();
  }

  private async persist(): Promise<void> {
    if (this.demo || !this.credential) return;
    if (!safeStorage.isEncryptionAvailable()) return;
    try {
      mkdirSync(path.dirname(this.filePath), { recursive: true });
      const encrypted = safeStorage.encryptString(JSON.stringify(this.credential));
      const tmp = `${this.filePath}.tmp`;
      await fs.writeFile(tmp, encrypted, { mode: 0o600 });
      await fs.rename(tmp, this.filePath);
    } catch {
      // A failed write must not crash browsing. The in-memory session keeps working.
    }
  }

  private removeStoredFile(): void {
    try {
      if (existsSync(this.filePath)) rmSync(this.filePath, { force: true });
    } catch {
      // ignore
    }
  }

  private emit(): void {
    this.onChanged?.(this.getStatus());
  }
}
