import { useEffect, useState } from 'react';
import {
  Check,
  CircleAlert,
  Fingerprint,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import type { AccountsState, SavedAccount } from '../../shared/types';

function GateUnlockForm({ account, helloAvailable }: { account: SavedAccount; helloAvailable: boolean }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [helloBusy, setHelloBusy] = useState(false);

  const submitPassword = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || helloBusy) return;
    if (!password) {
      setError('请输入这个账号的解锁密码');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await window.cloudnest.accounts.switchTo(account.id, password);
      if (!result.ok) setError(result.error);
    } catch {
      setError('解锁没有成功，请稍后再试');
    } finally {
      setBusy(false);
    }
  };

  const verifyHello = async () => {
    if (busy || helloBusy) return;
    setHelloBusy(true);
    setError('');
    try {
      const result = await window.cloudnest.accounts.switchWithHello(account.id);
      if (!result.ok) setError(result.error);
    } catch {
      setError('Windows Hello 验证没有成功，请重试或使用密码');
    } finally {
      setHelloBusy(false);
    }
  };

  return (
    <form className="settings-form account-gate-form" onSubmit={(event) => void submitPassword(event)}>
      {account.hasPassword ? (
        <label className="settings-field">
          <span>{account.accountMasked} 的解锁密码</span>
          <input
            autoFocus
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="off"
            placeholder="输入解锁密码"
            maxLength={128}
            disabled={busy || helloBusy}
          />
        </label>
      ) : (
        <p className="settings-form-hint">这个账号没有设置解锁密码，请使用 Windows Hello 验证。</p>
      )}
      {error && (
        <p className="settings-form-error" role="alert">
          <CircleAlert size={14} />
          {error}
        </p>
      )}
      {account.hasPassword && (
        <div className="settings-form-actions account-gate-submit-row">
          <button type="submit" className="btn-primary settings-submit" disabled={busy || helloBusy}>
            {busy ? <LoaderCircle size={15} className="spin" /> : <KeyRound size={15} />}
            {busy ? '正在解锁…' : '解锁并进入'}
          </button>
        </div>
      )}
      {helloAvailable && (
        <>
          {account.hasPassword && (
            <div className="settings-or">
              <span>或</span>
            </div>
          )}
          <button
            type="button"
            className="settings-hello-button"
            onClick={() => void verifyHello()}
            disabled={busy || helloBusy}
          >
            {helloBusy ? <LoaderCircle size={17} className="spin" /> : <Fingerprint size={18} />}
            {helloBusy ? '等待 Windows Hello 验证…' : '使用 Windows Hello 验证'}
          </button>
          <p className="settings-hello-hint">使用这台电脑上的 Windows Hello PIN、指纹或人脸完成验证。</p>
        </>
      )}
    </form>
  );
}

/**
 * Shown when the active account has been logged out while other saved accounts
 * remain. Those accounts stay locked until the user supplies one account's
 * password or completes Windows Hello verification.
 */
export function AccountGateScreen({ state }: { state: AccountsState }) {
  const [selectedId, setSelectedId] = useState<string | null>(
    () => state.accounts.find((account) => account.hasPassword)?.id ?? state.accounts[0]?.id ?? null,
  );

  useEffect(() => {
    if (!state.accounts.some((account) => account.id === selectedId)) {
      setSelectedId(state.accounts[0]?.id ?? null);
    }
  }, [selectedId, state.accounts]);

  const selected = state.accounts.find((account) => account.id === selectedId) ?? state.accounts[0] ?? null;
  if (!selected) return null;

  return (
    <div className="account-gate-page">
      <div className="account-gate-card">
        <div className="account-gate-top">
          <span className="account-gate-mark" aria-hidden="true">
            <LockKeyhole size={22} />
          </span>
          <div>
            <span className="account-gate-kicker">云巢 · 已退出当前账号</span>
            <h1>解锁另一个账号</h1>
          </div>
        </div>
        <p className="account-gate-lead">
          当前账号已退出登录。其他已保存账号仍然锁定，请选择要重新启用的账号，输入它的解锁密码或使用 Windows Hello 验证。
        </p>
        <div className="account-gate-accounts" role="listbox" aria-label="选择要解锁的账号">
          {state.accounts.map((account) => {
            const isSelected = account.id === selected.id;
            return (
              <button
                key={account.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`account-gate-account ${isSelected ? 'is-selected' : ''}`}
                data-account-id={account.id}
                data-account-masked={account.accountMasked}
                onClick={() => setSelectedId(account.id)}
              >
                <span className="account-gate-avatar" aria-hidden="true">
                  <UserRound size={17} />
                </span>
                <span className="account-gate-account-info">
                  <strong>{account.accountMasked}</strong>
                  <small>
                    <LockKeyhole size={10} />
                    已锁定
                  </small>
                </span>
                <span className="account-gate-check" aria-hidden="true">
                  {isSelected && <Check size={12} />}
                </span>
              </button>
            );
          })}
        </div>
        <div className="account-gate-unlock">
          <GateUnlockForm key={selected.id} account={selected} helloAvailable={state.windowsHelloAvailable} />
        </div>
        <p className="account-gate-foot">
          <ShieldCheck size={13} />
          解锁只在本机验证。退出当前账号时已清除它的本机登录凭据与相册缓存，云盘文件不受影响。
        </p>
      </div>
    </div>
  );
}
