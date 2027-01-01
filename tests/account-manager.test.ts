import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
  safeStorage: {
    isEncryptionAvailable: () => true,
    // The tests only exercise vault serialization; real builds use DPAPI here.
    encryptString: (text: string) => Buffer.from(text, 'utf8'),
    decryptString: (buffer: Buffer) => buffer.toString('utf8'),
  },
}));

import { AuthManager } from '../src/main/cloud/auth-manager';

function credential(account: string, token: string): string {
  return Buffer.from(`pc:${account}:${token}`, 'utf8').toString('base64');
}

describe('multi-account AuthManager', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'cloudnest-accounts-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('adds accounts, locks the previous one, and only switches back with its password or Hello verification', async () => {
    const auth = new AuthManager({ userDataPath: dir });
    expect(auth.init().authenticated).toBe(false);

    await auth.acceptCredential(credential('13800001111', 'token-a'), 'domain-a', false);
    const firstId = auth.getAccountHash();
    expect(auth.getStatus()).toMatchObject({
      authenticated: true,
      accountId: firstId,
      accountMasked: '138****1111',
    });
    await auth.setActivePassword('alpha-password');

    const prepared = auth.prepareAddCredential(credential('13900002222', 'token-b'), 'domain-b');
    await auth.addAccountFromCredential(prepared, 'beta-password', false);

    const twoAccounts = auth.getAccountsOverview();
    expect(twoAccounts.activeId).toBe(prepared.id);
    expect(twoAccounts.accounts).toHaveLength(2);
    expect(twoAccounts.accounts.find((entry) => entry.id === firstId)).toMatchObject({
      isActive: false,
      locked: true,
      hasPassword: true,
      accountMasked: '138****1111',
    });
    expect(twoAccounts.accounts.find((entry) => entry.id === prepared.id)).toMatchObject({
      isActive: true,
      locked: false,
      hasPassword: true,
      accountMasked: '139****2222',
    });
    expect(auth.getStatus()).toMatchObject({ accountId: prepared.id, accountMasked: '139****2222' });
    expect(auth.getAccountHash()).toBe(prepared.id);
    const rendererFacing = JSON.stringify({ status: auth.getStatus(), accounts: auth.getAccountsOverview() });
    expect(rendererFacing).not.toContain(credential('13800001111', 'token-a'));
    expect(rendererFacing).not.toContain(credential('13900002222', 'token-b'));
    expect(rendererFacing).not.toContain('alpha-password');
    expect(rendererFacing).not.toContain('beta-password');
    expect(rendererFacing).not.toContain('scrypt');
    expect(rendererFacing).not.toContain('"hash"');

    // A fresh manager loads the vault from disk, including both accounts and the lock state.
    const reloaded = new AuthManager({ userDataPath: dir });
    expect(reloaded.init()).toMatchObject({ authenticated: true, accountId: prepared.id });
    expect(reloaded.getAccountsOverview().accounts).toHaveLength(2);
    expect(reloaded.getAccountHashes().sort()).toEqual([prepared.id, firstId].sort());

    await expect(reloaded.switchAccount(firstId, { password: 'wrong-password' }, false)).rejects.toThrow('密码不正确');
    expect(reloaded.getAccountHash()).toBe(prepared.id);
    expect(reloaded.getAccountsOverview().accounts.find((entry) => entry.id === firstId)?.locked).toBe(true);

    await reloaded.switchAccount(firstId, { password: 'alpha-password' }, false);
    expect(reloaded.getStatus()).toMatchObject({ accountId: firstId, accountMasked: '138****1111' });
    expect(reloaded.getAccountsOverview()).toMatchObject({
      activeId: firstId,
      accounts: [
        { id: firstId, isActive: true, locked: false },
        { id: prepared.id, isActive: false, locked: true },
      ],
    });

    // Windows Hello is verified in the main process; the manager only accepts that trusted proof.
    await reloaded.switchAccount(prepared.id, { helloVerified: true }, false);
    expect(reloaded.getAccountHash()).toBe(prepared.id);
    expect(reloaded.getAccountsOverview().accounts.find((entry) => entry.id === firstId)?.locked).toBe(true);

    const reloadedAgain = new AuthManager({ userDataPath: dir });
    expect(reloadedAgain.init()).toMatchObject({ authenticated: true, accountId: prepared.id });
    expect(reloadedAgain.getAccountsOverview().accounts.filter((entry) => entry.locked)).toHaveLength(1);
  });

  it('requires a lock password before the active account can be left and when switching to a protected account', async () => {
    const auth = new AuthManager({ userDataPath: dir });
    auth.init();
    await auth.acceptCredential(credential('13800001111', 'token-a'), 'domain-a', false);
    const firstId = auth.getAccountHash();

    expect(() => auth.assertCanSwitchAway()).toThrow('先为当前账号设置解锁密码');
    expect(() => auth.prepareAddCredential(credential('13900002222', 'token-b'), 'domain-b')).toThrow(
      '先为当前账号设置解锁密码',
    );

    await auth.setActivePassword('alpha-password');
    const prepared = auth.prepareAddCredential(credential('13900002222', 'token-b'), 'domain-b');
    await expect(auth.addAccountFromCredential(prepared, '123', false)).rejects.toThrow('至少');
    await auth.addAccountFromCredential(prepared, 'beta-password', false);

    expect(() => auth.assertCanSwitchAway()).not.toThrow();
    await expect(auth.switchAccount('missing-account', { password: 'alpha-password' }, false)).rejects.toThrow('找不到这个账号');
    await expect(auth.switchAccount(firstId, { password: undefined }, false)).rejects.toThrow('密码不正确');
    expect(auth.getAccountsOverview().activeId).toBe(prepared.id);
  });

  it('requires the current lock password to change an existing password', async () => {
    const auth = new AuthManager({ userDataPath: dir });
    auth.init();
    await auth.acceptCredential(credential('13800001111', 'token-a'), 'domain-a', false);
    const firstId = auth.getAccountHash();
    await auth.setActivePassword('alpha-password');
    const prepared = auth.prepareAddCredential(credential('13900002222', 'token-b'), 'domain-b');
    await auth.addAccountFromCredential(prepared, 'beta-password', false);

    await expect(auth.setActivePassword('new-beta-password')).rejects.toThrow('当前解锁密码不正确');
    await expect(auth.setActivePassword('new-beta-password', 'wrong-password')).rejects.toThrow('当前解锁密码不正确');
    await auth.setActivePassword('new-beta-password', 'beta-password');
    await auth.switchAccount(firstId, { password: 'alpha-password' }, false);
    await expect(auth.switchAccount(prepared.id, { password: 'beta-password' }, false)).rejects.toThrow('密码不正确');
    await auth.switchAccount(prepared.id, { password: 'new-beta-password' }, false);
    expect(auth.getAccountHash()).toBe(prepared.id);
  });

  it('throttles repeated wrong unlock passwords without blocking Windows Hello or a later retry', async () => {
    const auth = new AuthManager({ userDataPath: dir });
    auth.init();
    await auth.acceptCredential(credential('13800001111', 'token-a'), 'domain-a', false);
    const firstId = auth.getAccountHash();
    await auth.setActivePassword('alpha-password');
    const prepared = auth.prepareAddCredential(credential('13900002222', 'token-b'), 'domain-b');
    await auth.addAccountFromCredential(prepared, 'beta-password', false);
    await auth.switchAccount(firstId, { password: 'alpha-password' }, false);
    const originalNow = Date.now();
    const now = vi.spyOn(Date, 'now');
    try {
      let fakeNow = originalNow;
      now.mockImplementation(() => fakeNow);
      for (let attempt = 0; attempt < 4; attempt += 1) {
        await expect(auth.switchAccount(prepared.id, { password: 'wrong' }, false)).rejects.toThrow('密码不正确');
      }
      await expect(auth.switchAccount(prepared.id, { password: 'wrong' }, false)).rejects.toThrow('尝试次数过多');
      await expect(auth.switchAccount(prepared.id, { password: 'beta-password' }, false)).rejects.toThrow('尝试次数过多');
      expect(auth.getAccountHash()).toBe(firstId);
      fakeNow += 16_000;
      await auth.switchAccount(prepared.id, { password: 'beta-password' }, false);
      expect(auth.getAccountHash()).toBe(prepared.id);
    } finally {
      now.mockRestore();
    }
  });

  it('does not add an already saved account for a second time', async () => {
    const auth = new AuthManager({ userDataPath: dir });
    auth.init();
    await auth.acceptCredential(credential('13800001111', 'token-a'), 'domain-a', false);
    await auth.setActivePassword('alpha-password');
    expect(() => auth.prepareAddCredential(credential('13800001111', 'another-token'))).toThrow('已经在账号列表');
    expect(auth.getAccountsOverview().accounts).toHaveLength(1);
  });

  it('logs out a locked account without asking for its password and leaves the active account untouched', async () => {
    const auth = new AuthManager({ userDataPath: dir });
    auth.init();
    await auth.acceptCredential(credential('13800001111', 'token-a'), 'domain-a', false);
    const firstId = auth.getAccountHash();
    await auth.setActivePassword('alpha-password');
    const prepared = auth.prepareAddCredential(credential('13900002222', 'token-b'), 'domain-b');
    await auth.addAccountFromCredential(prepared, 'beta-password', false);

    // The first account is locked; removing it needs no proof and the second keeps running.
    const after = await auth.logoutAccount(firstId, false);
    expect(after).toMatchObject({ authenticated: true, accountId: prepared.id, accountMasked: '139****2222' });
    expect(auth.getAccountsOverview()).toMatchObject({
      activeId: prepared.id,
      accounts: [{ id: prepared.id, isActive: true, locked: false, hasPassword: true }],
    });
    expect(auth.getAccountHashes()).toEqual([prepared.id]);
    const reloaded = new AuthManager({ userDataPath: dir });
    expect(reloaded.init()).toMatchObject({ authenticated: true, accountId: prepared.id });
    expect(reloaded.getAccountsOverview().accounts).toHaveLength(1);
    await expect(reloaded.logoutAccount(firstId, false)).rejects.toThrow('找不到这个账号');
  });

  it('logging out the active account locks the rest and lets the gate unlock another saved account by password or Hello', async () => {
    const auth = new AuthManager({ userDataPath: dir });
    auth.init();
    await auth.acceptCredential(credential('13800001111', 'token-a'), 'domain-a', false);
    const firstId = auth.getAccountHash();
    await auth.setActivePassword('alpha-password');
    let prepared = auth.prepareAddCredential(credential('13900002222', 'token-b'), 'domain-b');
    await auth.addAccountFromCredential(prepared, 'beta-password', false);
    const secondId = prepared.id;

    // Logging out the active second account removes it and clears the active session.
    const loggedOut = await auth.logoutAccount(secondId, false);
    expect(loggedOut).toMatchObject({ authenticated: false, accountId: null });
    expect(existsSync(path.join(dir, 'secure', 'session.bin'))).toBe(false);
    const vaultAfterLogout = readFileSync(path.join(dir, 'secure', 'accounts.bin'), 'utf8');
    expect(vaultAfterLogout).not.toContain(credential('13900002222', 'token-b'));
    expect(vaultAfterLogout).not.toContain('beta-password');
    expect(auth.getAccountsOverview()).toMatchObject({
      activeId: null,
      accounts: [{ id: firstId, isActive: false, locked: true, hasPassword: true }],
    });
    expect(auth.getAccountHashes()).toEqual([firstId]);

    // The gate state is persisted: a restart still shows the remaining account, locked and inactive.
    const reloaded = new AuthManager({ userDataPath: dir });
    expect(reloaded.init()).toMatchObject({ authenticated: false, accountId: null });
    expect(reloaded.getAccountsOverview()).toMatchObject({
      activeId: null,
      accounts: [{ id: firstId, locked: true, hasPassword: true }],
    });

    // With no active account, unlocking the remaining locked account works with its password.
    await expect(reloaded.switchAccount(firstId, { password: 'wrong-password' }, false)).rejects.toThrow('密码不正确');
    await reloaded.switchAccount(firstId, { password: 'alpha-password' }, false);
    expect(reloaded.getStatus()).toMatchObject({ authenticated: true, accountId: firstId });
    expect(reloaded.getAccountsOverview()).toMatchObject({
      activeId: firstId,
      accounts: [{ id: firstId, isActive: true, locked: false }],
    });

    // Add the second account again, log it out as active, then confirm the Hello gate path.
    prepared = reloaded.prepareAddCredential(credential('13900002222', 'token-b-new'), 'domain-b');
    await reloaded.addAccountFromCredential(prepared, 'beta-password', false);
    await reloaded.logoutAccount(prepared.id, false);
    expect(reloaded.getStatus().authenticated).toBe(false);
    await reloaded.switchAccount(firstId, { helloVerified: true }, false);
    expect(reloaded.getStatus()).toMatchObject({ authenticated: true, accountId: firstId });

    // Logging out the last remaining account leaves no saved accounts and no active session.
    const last = await reloaded.logoutAccount(firstId, false);
    expect(last).toMatchObject({ authenticated: false, accountId: null });
    expect(reloaded.getAccountsOverview()).toEqual({ activeId: null, accounts: [] });
    const emptyReload = new AuthManager({ userDataPath: dir });
    expect(emptyReload.init()).toMatchObject({ authenticated: false, accountId: null });
    expect(emptyReload.getAccountsOverview().accounts).toHaveLength(0);
  });

  it('discards an in-flight token refresh from the old account after switching', async () => {
    const pendingResponses: Array<(response: Response) => void> = [];
    const fetchImpl = ((_url: string, _init?: RequestInit) =>
      new Promise<Response>((resolve) => pendingResponses.push(resolve))) as unknown as typeof fetch;
    const auth = new AuthManager({ userDataPath: dir, fetchImpl });
    auth.init();
    await auth.acceptCredential(credential('13800001111', 'token-a'), 'domain-a', false);
    const firstId = auth.getAccountHash();
    await auth.setActivePassword('alpha-password');
    const prepared = auth.prepareAddCredential(credential('13900002222', 'token-b'), 'domain-b');
    await auth.addAccountFromCredential(prepared, 'beta-password', false);

    // Refresh starts for active B; B is then switched away from while the request is in flight.
    const staleSuccess = auth.ensureFresh(true);
    expect(pendingResponses).toHaveLength(1);
    await auth.switchAccount(firstId, { password: 'alpha-password' }, false);
    expect(auth.getAuthorization()).toBe(credential('13800001111', 'token-a'));
    pendingResponses[0](
      new Response('<root><return>0</return><token>stale-refreshed-b-token</token></root>', { status: 200 }),
    );
    await expect(staleSuccess).rejects.toMatchObject({ code: 'STALE_ACCOUNT' });
    expect(auth.getStatus()).toMatchObject({ authenticated: true, accountId: firstId });
    expect(auth.getAuthorization()).toBe(credential('13800001111', 'token-a'));
    expect(auth.getAccountsOverview().accounts).toHaveLength(2);

    // The stale token must not have been written into B's saved record either.
    const reloaded = new AuthManager({ userDataPath: dir, fetchImpl });
    expect(reloaded.init()).toMatchObject({ authenticated: true, accountId: firstId });
    await reloaded.switchAccount(prepared.id, { password: 'beta-password' }, false);
    expect(reloaded.getAuthorization()).toBe(credential('13900002222', 'token-b'));

    // A stale refresh failure must not invalidate the new active account or wipe the vault.
    const staleFailure = reloaded.ensureFresh(true);
    expect(pendingResponses).toHaveLength(2);
    await reloaded.switchAccount(firstId, { password: 'alpha-password' }, false);
    pendingResponses[1](new Response('denied', { status: 401 }));
    await expect(staleFailure).rejects.toMatchObject({ code: 'STALE_ACCOUNT' });
    expect(reloaded.getStatus()).toMatchObject({ authenticated: true, accountId: firstId });
    expect(reloaded.getAuthorization()).toBe(credential('13800001111', 'token-a'));
    expect(reloaded.getAccountsOverview().accounts).toHaveLength(2);
  });

  it('migrates a pre-1.1.4 single-account session into a saved account with no lock password yet', async () => {
    const secureDir = path.join(dir, 'secure');
    mkdirSync(secureDir, { recursive: true });
    const legacy = {
      authorization: credential('13800001111', 'legacy-token'),
      userDomainId: 'legacy-domain',
      savedAt: Date.now() - 1000,
      refreshedAt: Date.now() - 1000,
    };
    writeFileSync(path.join(secureDir, 'session.bin'), Buffer.from(JSON.stringify(legacy), 'utf8'));
    const auth = new AuthManager({ userDataPath: dir });
    expect(auth.init()).toMatchObject({ authenticated: true, accountMasked: '138****1111' });
    const overview = auth.getAccountsOverview();
    expect(overview.accounts).toHaveLength(1);
    expect(overview.accounts[0]).toMatchObject({ isActive: true, locked: false, hasPassword: false });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(existsSync(path.join(secureDir, 'accounts.bin'))).toBe(true);
    expect(readFileSync(path.join(secureDir, 'accounts.bin'), 'utf8')).toContain('138****1111');
  });

  it('logout clears every saved account, the vault file and the active status', async () => {
    const auth = new AuthManager({ userDataPath: dir });
    auth.init();
    await auth.acceptCredential(credential('13800001111', 'token-a'), 'domain-a', false);
    await auth.setActivePassword('alpha-password');
    const prepared = auth.prepareAddCredential(credential('13900002222', 'token-b'), 'domain-b');
    await auth.addAccountFromCredential(prepared, 'beta-password', false);
    expect(auth.getAccountsOverview().accounts).toHaveLength(2);
    await auth.logout();
    expect(auth.getStatus()).toMatchObject({ authenticated: false, accountId: null });
    expect(auth.getAccountsOverview()).toEqual({ activeId: null, accounts: [] });
    expect(existsSync(path.join(dir, 'secure', 'accounts.bin'))).toBe(false);
    expect(existsSync(path.join(dir, 'secure', 'session.bin'))).toBe(false);
    const reloaded = new AuthManager({ userDataPath: dir });
    expect(reloaded.init().authenticated).toBe(false);
    expect(reloaded.getAccountsOverview().accounts).toHaveLength(0);

    // Even if an old build's session.bin were left behind, a vault that has
    // already been initialized must never be recreated from it without a login.
    writeFileSync(
      path.join(dir, 'secure', 'session.bin'),
      Buffer.from(
        JSON.stringify({
          authorization: credential('13800001111', 'stale-legacy-token'),
          userDomainId: 'domain-a',
          savedAt: Date.now(),
          refreshedAt: Date.now(),
        }),
        'utf8',
      ),
    );
    const replayedLegacy = new AuthManager({ userDataPath: dir });
    expect(replayedLegacy.init()).toMatchObject({ authenticated: false, accountId: null });
    expect(replayedLegacy.getAccountsOverview().accounts).toHaveLength(0);
  });
});
