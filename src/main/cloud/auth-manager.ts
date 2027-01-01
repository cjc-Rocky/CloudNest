import { app, safeStorage } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, promises as fs, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AccountsOverview, AuthStatus, QuotaInfo } from '../../shared/types';
import {
  assertLockPassword,
  hashLockPassword,
  type LockPasswordRecord,
  verifyLockPassword,
} from './account-password';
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

interface StoredAccount {
  id: string;
  accountMasked: string;
  credential: StoredCredential;
  password: LockPasswordRecord | null;
  locked: boolean;
  addedAt: number;
  lastUsedAt: number;
}

interface AccountVault {
  version: 1;
  activeId: string | null;
  accounts: StoredAccount[];
}

export interface PreparedAccount {
  id: string;
  accountMasked: string;
  authorization: string;
  userDomainId: string;
}

export interface AuthManagerOptions {
  fetchImpl?: FetchLike;
  onChanged?: (status: AuthStatus) => void;
  onAccountsChanged?: (overview: AccountsOverview) => void;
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
  private readonly onAccountsChanged?: (overview: AccountsOverview) => void;
  private readonly demo: boolean;
  private readonly basePath: string;
  private readonly filePath: string;
  private readonly accountsPath: string;
  private readonly migrationMarkerPath: string;
  private credential: StoredCredential | null = null;
  private quota: QuotaInfo | null = null;
  private needsReauth = false;
  private readonly demoAuthorization: string;
  private accounts: StoredAccount[] = [];
  private activeId: string | null = null;
  /** Incremented whenever the active credential/session identity changes. */
  private sessionEpoch = 0;
  private readonly unlockFailures = new Map<string, { failures: number; blockedUntil: number }>();

  constructor(options: AuthManagerOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.onChanged = options.onChanged;
    this.onAccountsChanged = options.onAccountsChanged;
    this.demo = options.demo ?? false;
    this.basePath = options.userDataPath ?? app.getPath('userData');
    this.filePath = path.join(this.basePath, 'secure', 'session.bin');
    this.accountsPath = path.join(this.basePath, 'secure', 'accounts.bin');
    this.migrationMarkerPath = path.join(this.basePath, 'secure', 'vault-initialized');
    const demoInfo = Buffer.from('pc:13800006688:demo-session', 'utf8').toString('base64');
    this.demoAuthorization = demoInfo;
  }

  init(): AuthStatus {
    this.sessionEpoch += 1;
    this.unlockFailures.clear();
    this.accounts = [];
    this.activeId = null;
    this.credential = null;
    this.quota = null;
    this.needsReauth = false;
    if (this.demo) {
      const record: StoredAccount = {
        id: 'demo',
        accountMasked: maskAccount('13800006688'),
        credential: {
        authorization: this.demoAuthorization,
        userDomainId: 'demo',
        savedAt: Date.now(),
        refreshedAt: Date.now(),
        quota: { totalBytes: 2.2 * 1024 ** 4, usedBytes: 638 * 1024 ** 3, freeBytes: 2.2 * 1024 ** 4 - 638 * 1024 ** 3 },
        },
        password: null,
        locked: false,
        addedAt: Date.now(),
        lastUsedAt: Date.now(),
      };
      this.accounts = [record];
      this.activeId = 'demo';
      this.credential = record.credential;
      this.quota = record.credential.quota ?? null;
      return this.getStatus();
    }
    let loadedVault = false;
    try {
      if (existsSync(this.accountsPath) && safeStorage.isEncryptionAvailable()) {
        const vault = JSON.parse(safeStorage.decryptString(readFileSync(this.accountsPath))) as Partial<AccountVault>;
        if (vault && Array.isArray(vault.accounts)) {
          this.accounts = vault.accounts
            .filter((entry) => this.isStoredAccount(entry))
            .map((entry) => ({
              ...entry,
              password: entry.password ?? null,
              locked: Boolean(entry.locked),
              addedAt: typeof entry.addedAt === 'number' ? entry.addedAt : Date.now(),
              lastUsedAt: typeof entry.lastUsedAt === 'number' ? entry.lastUsedAt : 0,
            }));
          const requestedActive = typeof vault.activeId === 'string' ? vault.activeId : null;
          this.activeId = requestedActive && this.accounts.some((entry) => entry.id === requestedActive) ? requestedActive : null;
          loadedVault = true;
        }
      }
    } catch {
      this.accounts = [];
      this.activeId = null;
      loadedVault = false;
    }
    if (loadedVault) {
      this.writeMigrationMarker();
      const active = this.activeAccount;
      if (active) {
        const parsed = this.tryParseCredential(active.credential.authorization);
        if (parsed && !(parsed.expiration !== null && parsed.expiration <= Date.now() + 60_000)) {
          active.locked = false;
          this.credential = active.credential;
          this.quota = active.credential.quota ?? null;
        } else {
          this.needsReauth = parsed !== null;
          if (!parsed) {
            this.accounts = this.accounts.filter((entry) => entry.id !== active.id);
            this.activeId = null;
          }
        }
      }
      return this.getStatus();
    }
    // One-time migration from the single-account session.bin used before 1.1.4.
    try {
      if (existsSync(this.filePath) && !existsSync(this.migrationMarkerPath)) {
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
            const record: StoredAccount = {
              id: this.accountIdFor(stored.authorization),
              accountMasked: maskAccount(parsed.account),
              credential: stored,
              password: null,
              locked: false,
              addedAt: stored.savedAt || Date.now(),
              lastUsedAt: stored.refreshedAt || Date.now(),
            };
            this.accounts = [record];
            this.activeId = record.id;
            this.credential = stored;
            this.quota = stored.quota ?? null;
            void this.persist();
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

  private isStoredAccount(value: unknown): value is StoredAccount {
    if (!value || typeof value !== 'object') return false;
    const entry = value as Partial<StoredAccount>;
    return (
      typeof entry.id === 'string' &&
      typeof entry.accountMasked === 'string' &&
      typeof entry.locked === 'boolean' &&
      Boolean(entry.credential) &&
      typeof entry.credential?.authorization === 'string'
    );
  }

  private tryParseCredential(authorization: string): ParsedAuthorization | null {
    try {
      return parseAuthorization(authorization);
    } catch {
      return null;
    }
  }

  private get activeAccount(): StoredAccount | null {
    return this.accounts.find((entry) => entry.id === this.activeId) ?? null;
  }

  private accountIdFor(authorization: string): string {
    const info = parseAuthorization(authorization);
    if (this.demo && authorization === this.demoAuthorization) return 'demo';
    const hash = createHash('sha256').update(info.account).digest('hex').slice(0, 24);
    return this.demo ? `demo-${hash.slice(0, 12)}` : hash;
  }

  getStatus(): AuthStatus {
    if (!this.credential) {
      return {
        authenticated: false,
        accountId: null,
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
        accountId: null,
        accountMasked: null,
        expiresAt: null,
        quota: null,
        needsReauth: true,
        demo: this.demo,
      };
    }
    return {
      authenticated: true,
      accountId: this.activeId,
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
    if (!this.credential) return '';
    return this.activeId ?? this.accountIdFor(this.credential.authorization);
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
    const normalized = info.authorization;
    const id = this.accountIdFor(normalized);
    if (this.activeId && this.activeId !== id) {
      throw new Error('已有正在使用的账号，请从设置中添加或切换账号');
    }
    const existing = this.accounts.find((entry) => entry.id === id);
    if (existing) {
      if (existing.locked && existing.id !== this.activeId) {
        throw new Error('这个账号已被锁定，请在设置中使用解锁密码或 Windows Hello 重新启用');
      }
      existing.accountMasked = maskAccount(info.account);
      existing.credential = {
        authorization: normalized,
        userDomainId,
        savedAt: existing.credential.savedAt || now,
        refreshedAt: now,
      };
      existing.locked = false;
      existing.lastUsedAt = now;
      this.activeId = existing.id;
      this.credential = existing.credential;
    } else {
      const record: StoredAccount = {
        id,
        accountMasked: maskAccount(info.account),
        credential: { authorization: normalized, userDomainId, savedAt: now, refreshedAt: now },
        password: null,
        locked: false,
        addedAt: now,
        lastUsedAt: now,
      };
      this.accounts.push(record);
      this.activeId = record.id;
      this.credential = record.credential;
    }
    this.sessionEpoch += 1;
    this.quota = null;
    this.needsReauth = false;
    await this.persist();
    if (emit) this.emit();
    return this.getStatus();
  }

  getAccountsOverview(): AccountsOverview {
    const ordered = [...this.accounts].sort(
      (left, right) =>
        Number(right.id === this.activeId) - Number(left.id === this.activeId) ||
        right.lastUsedAt - left.lastUsedAt ||
        left.addedAt - right.addedAt,
    );
    return {
      activeId: this.activeId,
      accounts: ordered.map((entry) => ({
        id: entry.id,
        accountMasked: entry.accountMasked,
        isActive: entry.id === this.activeId,
        locked: entry.id === this.activeId ? false : Boolean(entry.locked),
        hasPassword: Boolean(entry.password),
        lastUsedAt: entry.lastUsedAt,
        addedAt: entry.addedAt,
      })),
    };
  }

  getAccountHashes(): string[] {
    return this.accounts.map((entry) => entry.id);
  }

  hasActivePassword(): boolean {
    return Boolean(this.activeAccount?.password);
  }

  private assertCanLeaveActive(): void {
    if (!this.credential || !this.activeAccount) throw new Error('请先登录');
    if (!this.activeAccount.password) throw new Error('请先为当前账号设置解锁密码');
  }

  assertCanSwitchAway(): void {
    this.assertCanLeaveActive();
  }

  async setActivePassword(password: string, currentPassword?: string): Promise<void> {
    const active = this.activeAccount;
    if (!active || !this.credential) throw new Error('请先登录');
    assertLockPassword(password);
    if (active.password && !verifyLockPassword(currentPassword ?? '', active.password)) {
      throw new Error('当前解锁密码不正确');
    }
    active.password = hashLockPassword(password);
    this.unlockFailures.delete(active.id);
    await this.persist();
    this.emit();
  }

  prepareAddCredential(authorization: string, userDomainId = ''): PreparedAccount {
    const info = parseAuthorization(authorization);
    if (info.expiration !== null && info.expiration <= Date.now() + 60_000) {
      throw new Error('这次登录凭据已过期，请重新扫码');
    }
    const normalized = info.authorization;
    const id = this.accountIdFor(normalized);
    if (this.accounts.some((entry) => entry.id === id)) {
      throw new Error('这个账号已经在账号列表里，不需要重复添加');
    }
    this.assertCanLeaveActive();
    return {
      id,
      accountMasked: maskAccount(info.account),
      authorization: normalized,
      userDomainId,
    };
  }

  async addAccountFromCredential(prepared: PreparedAccount, password: string, emit = true): Promise<AuthStatus> {
    this.assertCanLeaveActive();
    if (this.accounts.some((entry) => entry.id === prepared.id)) {
      throw new Error('这个账号已经在账号列表里，不需要重复添加');
    }
    const passwordRecord = hashLockPassword(password);
    const now = Date.now();
    const record: StoredAccount = {
      id: prepared.id,
      accountMasked: prepared.accountMasked,
      credential: {
        authorization: prepared.authorization,
        userDomainId: prepared.userDomainId,
        savedAt: now,
        refreshedAt: now,
      },
      password: passwordRecord,
      locked: false,
      addedAt: now,
      lastUsedAt: now,
    };
    const previous = this.activeAccount;
    if (previous) previous.locked = true;
    this.accounts.push(record);
    this.activeId = record.id;
    this.credential = record.credential;
    this.sessionEpoch += 1;
    this.quota = null;
    this.needsReauth = false;
    await this.persist();
    if (emit) this.emit();
    return this.getStatus();
  }

  async switchAccount(
    id: string,
    proof: { password?: string; helloVerified?: boolean },
    emit = true,
  ): Promise<AuthStatus> {
    const target = this.accounts.find((entry) => entry.id === id);
    if (!target) throw new Error('找不到这个账号，可能已经被移除');
    if (target.id === this.activeId) return this.getStatus();
    const current = this.activeAccount;
    if (current) {
      this.assertCanLeaveActive();
    } else if (this.credential || this.accounts.length === 0) {
      throw new Error('请先登录');
    }
    if (!proof.helloVerified) {
      const throttle = this.unlockFailures.get(target.id);
      if (throttle && throttle.blockedUntil > Date.now()) {
        const seconds = Math.ceil((throttle.blockedUntil - Date.now()) / 1000);
        throw new Error(`解锁尝试次数过多，请在 ${seconds} 秒后重试`);
      }
      if (!target.password) throw new Error('这个账号未设置解锁密码，请使用 Windows Hello 验证');
      if (typeof proof.password !== 'string' || !verifyLockPassword(proof.password, target.password)) {
        const failures = (throttle?.failures ?? 0) + 1;
        const blockedUntil = failures >= 5 ? Date.now() + Math.min(300_000, 15_000 * 2 ** (failures - 5)) : 0;
        this.unlockFailures.set(target.id, { failures, blockedUntil });
        if (blockedUntil > Date.now()) {
          const seconds = Math.ceil((blockedUntil - Date.now()) / 1000);
          throw new Error(`解锁密码不正确，尝试次数过多，请在 ${seconds} 秒后重试`);
        }
        throw new Error('解锁密码不正确，请再试一次');
      }
    }
    this.unlockFailures.delete(target.id);
    if (current) current.locked = true;
    target.locked = false;
    target.lastUsedAt = Date.now();
    this.activeId = target.id;
    this.credential = target.credential;
    this.sessionEpoch += 1;
    this.quota = target.credential.quota ?? null;
    this.needsReauth = false;
    await this.persist();
    if (emit) this.emit();
    return this.getStatus();
  }

  /** Dev/E2E helper; the demo mode is never enabled in a packaged build. */
  seedDemoSecondAccountForTests(password: string): void {
    if (!this.demo) throw new Error('仅演示模式可用');
    if (this.accounts.some((entry) => entry.id === 'demo-secondary')) return;
    const account = '13900001111';
    const authorization = Buffer.from(`pc:${account}:demo-session`, 'utf8').toString('base64');
    const now = Date.now();
    this.accounts.push({
      id: 'demo-secondary',
      accountMasked: maskAccount(account),
      credential: { authorization, userDomainId: 'demo', savedAt: now, refreshedAt: now },
      password: hashLockPassword(password),
      locked: true,
      addedAt: now,
      lastUsedAt: 0,
    });
    this.emit();
  }

  notifyChange(): void {
    this.emit();
  }

  getSessionEpoch(): number {
    return this.sessionEpoch;
  }

  async invalidateIfCurrent(epoch: number): Promise<void> {
    if (epoch !== this.sessionEpoch) return;
    await this.invalidate();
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
    const epoch = this.sessionEpoch;
    const originalAuthorization = this.credential.authorization;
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
    if (!force && now < dueAt) return originalAuthorization;
    return this.refresh(info, epoch, originalAuthorization);
  }

  private isCurrentSession(epoch: number, authorization: string): boolean {
    return epoch === this.sessionEpoch && this.credential?.authorization === authorization;
  }

  private staleSessionError(): CloudError {
    return new CloudError('账号已切换，旧的请求已取消', { retryable: true, code: 'STALE_ACCOUNT' });
  }

  private async refresh(info: ParsedAuthorization, epoch: number, originalAuthorization: string): Promise<string> {
    const xmlBody = `<root><token>${xmlEscape(info.tokenPart)}</token><account>${xmlEscape(info.account)}</account><clienttype>656</clienttype></root>`;
    let xml = '';
    try {
      const response = await this.fetchImpl(AUTH_HTTP.REFRESH_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/xml' },
        body: xmlBody,
        signal: AbortSignal.timeout(20_000),
      });
      if (!this.isCurrentSession(epoch, originalAuthorization)) throw this.staleSessionError();
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          if (!this.isCurrentSession(epoch, originalAuthorization)) throw this.staleSessionError();
          this.invalidate();
          throw new CloudError('授权续期失败，请重新扫码登录', { authExpired: true });
        }
        throw new CloudError(`授权续期失败（HTTP ${response.status}），请稍后重试`, { retryable: true });
      }
      xml = await response.text();
    } catch (error) {
      if (error instanceof CloudError) throw error;
      if (!this.isCurrentSession(epoch, originalAuthorization)) throw this.staleSessionError();
      const friendly = friendlyNetworkError(error) || '授权续期失败，请稍后重试';
      throw new CloudError(friendly, { retryable: true });
    }
    if (!this.isCurrentSession(epoch, originalAuthorization)) throw this.staleSessionError();
    if (readXml(xml, 'return') !== '0' || !readXml(xml, 'token')) {
      const detail = xmlUnescape(readXml(xml, 'desc'));
      if (!this.isCurrentSession(epoch, originalAuthorization)) throw this.staleSessionError();
      if (!detail || isAuthFailureText(detail)) this.invalidate();
      throw new CloudError(detail ? `授权续期失败：${detail}` : '授权续期失败，请重新扫码登录', {
        authExpired: !detail || isAuthFailureText(detail),
      });
    }
    if (!this.isCurrentSession(epoch, originalAuthorization)) throw this.staleSessionError();
    const token = xmlUnescape(readXml(xml, 'token'));
    const authorization = Buffer.from(`pc:${info.account}:${token}`, 'utf8').toString('base64');
    if (!this.isCurrentSession(epoch, originalAuthorization)) throw this.staleSessionError();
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
    this.sessionEpoch += 1;
    this.unlockFailures.clear();
    this.credential = null;
    this.quota = null;
    this.needsReauth = true;
    this.accounts = [];
    this.activeId = null;
    this.removeStoredFiles();
    this.emit();
  }

  async logout(): Promise<void> {
    this.sessionEpoch += 1;
    this.unlockFailures.clear();
    this.credential = null;
    this.quota = null;
    this.needsReauth = false;
    this.accounts = [];
    this.activeId = null;
    this.removeStoredFiles();
    this.emit();
  }

  /**
   * Remove one saved account. Locked accounts can be removed without proof;
   * removing the active account leaves every remaining account locked and
   * clears the active session, so the caller can present an unlock screen.
   */
  async logoutAccount(id: string, emit = true): Promise<AuthStatus> {
    const index = this.accounts.findIndex((entry) => entry.id === id);
    if (index < 0) throw new Error('找不到这个账号，可能已经被移除');
    const wasActive = id === this.activeId;
    this.accounts.splice(index, 1);
    this.unlockFailures.delete(id);
    if (wasActive) {
      this.sessionEpoch += 1;
      this.activeId = null;
      this.credential = null;
      this.quota = null;
      this.needsReauth = false;
    }
    await this.persist();
    if (emit) this.emit();
    return this.getStatus();
  }

  private async persist(): Promise<void> {
    if (this.demo) return;
    if (!safeStorage.isEncryptionAvailable()) return;
    const active = this.activeAccount;
    if (active && this.credential) {
      this.credential.quota = this.quota;
      active.credential = this.credential;
      active.locked = false;
    }
    try {
      mkdirSync(path.dirname(this.accountsPath), { recursive: true });
      const vault: AccountVault = { version: 1, activeId: this.activeId, accounts: this.accounts };
      const encryptedVault = safeStorage.encryptString(JSON.stringify(vault));
      const vaultTmp = `${this.accountsPath}.tmp`;
      await fs.writeFile(vaultTmp, encryptedVault, { mode: 0o600 });
      await fs.rename(vaultTmp, this.accountsPath);
      this.writeMigrationMarker();
      if (active && this.credential) {
        const encrypted = safeStorage.encryptString(JSON.stringify(this.credential));
        const tmp = `${this.filePath}.tmp`;
        await fs.writeFile(tmp, encrypted, { mode: 0o600 });
        await fs.rename(tmp, this.filePath);
      } else {
        this.removeStoredFile();
      }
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

  private writeMigrationMarker(): void {
    try {
      mkdirSync(path.dirname(this.migrationMarkerPath), { recursive: true });
      writeFileSync(this.migrationMarkerPath, 'vault-v1', { encoding: 'utf8', mode: 0o600 });
    } catch {
      // The marker only prevents replaying a stale legacy session.
    }
  }

  private removeStoredFiles(): void {
    this.removeStoredFile();
    try {
      if (existsSync(this.accountsPath)) rmSync(this.accountsPath, { force: true });
    } catch {
      // ignore
    }
  }

  private emit(): void {
    this.onChanged?.(this.getStatus());
    this.onAccountsChanged?.(this.getAccountsOverview());
  }
}
