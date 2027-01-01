import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  CircleAlert,
  Fingerprint,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  Plus,
  QrCode,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import type { AccountsState, QrStart, SavedAccount } from '../../shared/types';

interface SettingsDialogProps {
  onClose: () => void;
}

type Screen = 'main' | 'setPassword' | 'unlock' | 'addLogin' | 'addPassword' | 'confirmLogout';
type PendingAction = { kind: 'add' } | { kind: 'switch'; targetId: string };

const PASSWORD_HINT = '至少 6 个字符，只有你自己知道';

function PasswordSetupForm({
  title,
  description,
  submitLabel,
  requireCurrentPassword = false,
  onSubmit,
  onCancel,
}: {
  title: string;
  description: string;
  submitLabel: string;
  requireCurrentPassword?: boolean;
  onSubmit: (password: string, currentPassword?: string) => Promise<string | null>;
  onCancel: () => void;
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (requireCurrentPassword && !currentPassword) {
      setError('请先输入当前解锁密码');
      return;
    }
    if (password.length < 6) {
      setError('解锁密码至少需要 6 个字符');
      return;
    }
    if (password !== confirm) {
      setError('两次输入的密码不一致');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const message = await onSubmit(password, requireCurrentPassword ? currentPassword : undefined);
      if (message) setError(message);
    } catch {
      setError('保存没有成功，请稍后再试');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="settings-form" onSubmit={(event) => void submit(event)}>
      <div className="settings-subhead">
        <h3>{title}</h3>
        <p>{description}</p>
      </div>
      {requireCurrentPassword && (
        <label className="settings-field">
          <span>当前解锁密码</span>
          <input
            autoFocus
            type="password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            autoComplete="current-password"
            placeholder="输入当前账号的解锁密码"
            maxLength={128}
            disabled={busy}
          />
        </label>
      )}
      <label className="settings-field">
        <span>解锁密码</span>
        <input
          autoFocus={!requireCurrentPassword}
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="new-password"
          placeholder={PASSWORD_HINT}
          maxLength={128}
          disabled={busy}
        />
      </label>
      <label className="settings-field">
        <span>再次输入解锁密码</span>
        <input
          type="password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          autoComplete="new-password"
          placeholder="请再输入一次"
          maxLength={128}
          disabled={busy}
        />
      </label>
      {error && (
        <p className="settings-form-error" role="alert">
          <CircleAlert size={14} />
          {error}
        </p>
      )}
      <p className="settings-form-hint">忘记这个密码时，可以使用 Windows Hello 验证；请妥善记住它。</p>
      <div className="settings-form-actions">
        <button type="button" className="btn-ghost settings-cancel" onClick={onCancel} disabled={busy}>
          取消
        </button>
        <button type="submit" className="btn-primary settings-submit" disabled={busy}>
          {busy ? <LoaderCircle size={15} className="spin" /> : <KeyRound size={15} />}
          {busy ? '正在保存…' : submitLabel}
        </button>
      </div>
    </form>
  );
}

function UnlockForm({
  account,
  helloAvailable,
  onSubmitPassword,
  onHello,
  onCancel,
}: {
  account: SavedAccount;
  helloAvailable: boolean;
  onSubmitPassword: (password: string) => Promise<string | null>;
  onHello: () => Promise<string | null>;
  onCancel: () => void;
}) {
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
      const message = await onSubmitPassword(password);
      if (message) setError(message);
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
      const message = await onHello();
      if (message) setError(message);
    } catch {
      setError('Windows Hello 验证没有成功，请重试或使用密码');
    } finally {
      setHelloBusy(false);
    }
  };

  return (
    <form className="settings-form" onSubmit={(event) => void submitPassword(event)}>
      <div className="settings-unlock-target">
        <span className="settings-unlock-icon" aria-hidden="true">
          <LockKeyhole size={20} />
        </span>
        <div>
          <h3>解锁 {account.accountMasked}</h3>
          <p>这个账号已锁定。输入它的解锁密码，或使用 Windows Hello 验证后重新启用。</p>
        </div>
      </div>
      <label className="settings-field">
        <span>解锁密码</span>
        <input
          autoFocus
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="off"
          placeholder="输入这个账号的解锁密码"
          maxLength={128}
          disabled={busy || helloBusy}
        />
      </label>
      {error && (
        <p className="settings-form-error" role="alert">
          <CircleAlert size={14} />
          {error}
        </p>
      )}
      <div className="settings-form-actions">
        <button type="button" className="btn-ghost settings-cancel" onClick={onCancel} disabled={busy || helloBusy}>
          取消
        </button>
        <button type="submit" className="btn-primary settings-submit" disabled={busy || helloBusy}>
          {busy ? <LoaderCircle size={15} className="spin" /> : <KeyRound size={15} />}
          {busy ? '正在解锁…' : '解锁并切换'}
        </button>
      </div>
      {helloAvailable && (
        <>
          <div className="settings-or"><span>或</span></div>
          <button type="button" className="settings-hello-button" onClick={() => void verifyHello()} disabled={busy || helloBusy}>
            {helloBusy ? <LoaderCircle size={17} className="spin" /> : <Fingerprint size={18} />}
            {helloBusy ? '等待 Windows Hello 验证…' : '使用 Windows Hello 验证'}
          </button>
          <p className="settings-hello-hint">使用这台电脑上的 Windows Hello PIN、指纹或人脸完成验证。</p>
        </>
      )}
    </form>
  );
}

function LogoutConfirmForm({
  account,
  onConfirm,
  onCancel,
}: {
  account: SavedAccount;
  onConfirm: () => Promise<string | null>;
  onCancel: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const message = await onConfirm();
      if (message) setError(message);
    } catch {
      setError('退出账号没有完成，请稍后再试');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="settings-form settings-logout-confirm">
      <div className="settings-unlock-target">
        <span className="settings-logout-confirm-icon" aria-hidden="true">
          <LogOut size={20} />
        </span>
        <div>
          <h3>退出账号 {account.accountMasked}？</h3>
          <p>
            {account.isActive
              ? '这是当前正在使用的账号。退出后会清除它的本机登录凭据、相册索引和缩略图缓存。'
              : '这个账号已锁定，退出它不需要输入密码或解锁。退出后会清除它在当前电脑上的登录凭据、相册索引和缩略图缓存。'}
          </p>
        </div>
      </div>
      <div className="settings-logout-warning">
        <CircleAlert size={15} />
        <span>
          {account.isActive
            ? '如果还有其他已保存账号，退出后会进入输入解锁密码的界面，用来重新启用另一个账号；云盘里的照片、视频和文件夹不会受到影响。'
            : '云盘里的照片、视频和文件夹不会受到影响，其他已保存账号也不会被改动。'}
        </span>
      </div>
      {error && (
        <p className="settings-form-error" role="alert">
          <CircleAlert size={14} />
          {error}
        </p>
      )}
      <div className="settings-form-actions">
        <button type="button" className="btn-ghost settings-cancel" onClick={onCancel} disabled={busy}>
          取消
        </button>
        <button type="button" className="btn-danger settings-cancel" onClick={() => void confirm()} disabled={busy}>
          {busy ? <LoaderCircle size={15} className="spin" /> : <LogOut size={15} />}
          {busy ? '正在退出…' : '退出并清除本机数据'}
        </button>
      </div>
    </div>
  );
}

function AddAccountLogin({ onAuthenticated, onCancel }: { onAuthenticated: () => void; onCancel: () => void }) {
  const [qr, setQr] = useState<QrStart | null>(null);
  const [phase, setPhase] = useState<'loading' | 'waiting' | 'scanned' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const [tokenMode, setTokenMode] = useState(false);
  const [token, setToken] = useState('');
  const [tokenError, setTokenError] = useState('');
  const [tokenBusy, setTokenBusy] = useState(false);
  const completedRef = useRef(false);

  const startQr = useCallback(async () => {
    setPhase('loading');
    setMessage('');
    setQr(null);
    try {
      const result = await window.cloudnest.accounts.startAddQr();
      if (!result.ok) {
        setPhase('error');
        setMessage(result.error);
        return;
      }
      setQr(result.value);
      setPhase('waiting');
      setMessage('请用中国移动云盘 App 扫描二维码');
    } catch {
      setPhase('error');
      setMessage('暂时无法生成登录二维码，请稍后重试');
    }
  }, []);

  useEffect(() => {
    void startQr();
  }, [startQr]);

  useEffect(() => {
    if (phase !== 'waiting' && phase !== 'scanned') return;
    let stopped = false;
    let timer: number | undefined;
    const tick = async () => {
      try {
        const result = await window.cloudnest.accounts.pollAddQr();
        if (stopped) return;
        if (!result.ok) {
          setMessage(result.error);
        } else {
          const value = result.value;
          if (value.state === 'done') {
            completedRef.current = true;
            onAuthenticated();
            return;
          }
          if (value.state === 'waiting' || value.state === 'scanned') {
            setPhase(value.state);
            setMessage(value.message || '请用中国移动云盘 App 扫描二维码');
          } else if (value.state === 'expired' || value.state === 'cancelled' || value.state === 'error') {
            setPhase('error');
            setMessage(value.message || '二维码已失效，请刷新重试');
            return;
          }
        }
      } catch {
        if (!stopped) setMessage('正在等待扫码结果…');
      }
      if (!stopped) timer = window.setTimeout(() => void tick(), 1600);
    };
    timer = window.setTimeout(() => void tick(), 1500);
    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [phase, onAuthenticated]);

  useEffect(
    () => () => {
      if (!completedRef.current) void window.cloudnest.accounts.cancelAdd();
    },
    [],
  );

  const submitToken = async (event: React.FormEvent) => {
    event.preventDefault();
    if (tokenBusy) return;
    if (!token.trim()) {
      setTokenError('请先粘贴授权凭据');
      return;
    }
    setTokenBusy(true);
    setTokenError('');
    try {
      const result = await window.cloudnest.accounts.addWithToken(token);
      if (!result.ok) {
        setTokenError(result.error);
        return;
      }
      completedRef.current = true;
      onAuthenticated();
    } catch {
      setTokenError('添加账号失败，请检查凭据后重试');
    } finally {
      setTokenBusy(false);
    }
  };

  if (tokenMode) {
    return (
      <form className="settings-form" onSubmit={(event) => void submitToken(event)}>
        <div className="settings-subhead">
          <h3>使用授权凭据添加账号</h3>
          <p>在已登录中国移动云盘的浏览器中取得以 Basic 开头的授权值，粘贴到下面。</p>
        </div>
        <label className="settings-field">
          <span>授权凭据</span>
          <textarea
            autoFocus
            value={token}
            onChange={(event) => setToken(event.target.value)}
            placeholder="粘贴授权凭据"
            rows={4}
            maxLength={65536}
            disabled={tokenBusy}
          />
        </label>
        {tokenError && (
          <p className="settings-form-error" role="alert">
            <CircleAlert size={14} />
            {tokenError}
          </p>
        )}
        <div className="settings-form-actions">
          <button type="button" className="btn-ghost settings-cancel" onClick={() => setTokenMode(false)} disabled={tokenBusy}>
            返回扫码登录
          </button>
          <button type="submit" className="btn-primary settings-submit" disabled={tokenBusy}>
            {tokenBusy ? <LoaderCircle size={15} className="spin" /> : <KeyRound size={15} />}
            {tokenBusy ? '正在验证…' : '验证账号'}
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="settings-add-panel">
      <div className="settings-subhead">
        <h3>添加账号</h3>
        <p>扫码登录另一个中国移动云盘账号。添加完成后，新账号会成为当前账号，当前账号会被锁定。</p>
      </div>
      <div className="settings-qr-area">
        {phase === 'loading' || !qr ? (
          <div className="settings-qr-placeholder">
            {phase === 'error' ? <CircleAlert size={26} /> : <LoaderCircle size={26} className="spin" />}
            <span>{phase === 'error' ? '暂时无法生成二维码' : '正在生成登录二维码…'}</span>
          </div>
        ) : (
          <div className="settings-qr-card">
            <img src={qr.qrDataUrl} alt="添加账号登录二维码" />
            {phase === 'scanned' && <div className="settings-qr-mask">已扫码，请在手机上确认</div>}
          </div>
        )}
      </div>
      {message && <p className={`settings-add-status ${phase === 'error' ? 'is-error' : ''}`}>{message}</p>}
      {phase === 'error' && (
        <button type="button" className="settings-plain-button settings-refresh-qr" onClick={() => void startQr()}>
          <RefreshCw size={14} />
          刷新二维码
        </button>
      )}
      <div className="settings-add-links">
        <button type="button" className="settings-link-button" onClick={() => setTokenMode(true)}>
          <QrCode size={14} />
          无法扫码？使用授权凭据
        </button>
      </div>
      <div className="settings-form-actions settings-add-cancel-row">
        <button type="button" className="btn-ghost settings-cancel" onClick={onCancel}>
          取消
        </button>
      </div>
    </div>
  );
}

/**
 * Settings host: currently contains account management (multi-account switching,
 * lock passwords and Windows Hello verification). More preference sections can
 * be added to the body later.
 */
export function SettingsDialog({ onClose }: SettingsDialogProps) {
  const titleId = useId();
  const [state, setState] = useState<AccountsState | null>(null);
  const [loadError, setLoadError] = useState('');
  const [screen, setScreen] = useState<Screen>('main');
  const [targetId, setTargetId] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [notice, setNotice] = useState('');
  const closingRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const result = await window.cloudnest.accounts.getState();
      if (result.ok) {
        setState(result.value);
        setLoadError('');
      } else {
        setLoadError(result.error);
      }
    } catch {
      setLoadError('读取账号列表失败，请稍后再试');
    }
  }, []);

  useEffect(() => {
    void load();
    return window.cloudnest.accounts.onChanged((next) => setState(next));
  }, [load]);

  const closeDialog = useCallback(async () => {
    if (closingRef.current) return;
    if (screen === 'confirmLogout') {
      setScreen('main');
      setTargetId(null);
      return;
    }
    closingRef.current = true;
    try {
      if (screen === 'addLogin' || screen === 'addPassword') await window.cloudnest.accounts.cancelAdd();
      onClose();
    } catch {
      onClose();
    }
  }, [onClose, screen]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        void closeDialog();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [closeDialog]);

  const active = state?.accounts.find((entry) => entry.isActive) ?? null;
  const target = targetId ? state?.accounts.find((entry) => entry.id === targetId) ?? null : null;

  const goMain = () => {
    setNotice('');
    setPendingAction(null);
    setTargetId(null);
    setScreen('main');
  };

  const requestAdd = () => {
    setNotice('');
    if (!active) return;
    if (!active.hasPassword) {
      setPendingAction({ kind: 'add' });
      setScreen('setPassword');
      return;
    }
    setScreen('addLogin');
  };

  const requestSwitch = (account: SavedAccount) => {
    setNotice('');
    if (!active || account.isActive) return;
    if (!active.hasPassword) {
      setPendingAction({ kind: 'switch', targetId: account.id });
      setScreen('setPassword');
      return;
    }
    setTargetId(account.id);
    setScreen('unlock');
  };

  const requestLogout = (account: SavedAccount) => {
    setNotice('');
    setPendingAction(null);
    setTargetId(account.id);
    setScreen('confirmLogout');
  };

  const savePassword = async (password: string, currentPassword?: string): Promise<string | null> => {
    const result = await window.cloudnest.accounts.setPassword(password, currentPassword);
    if (!result.ok) return result.error;
    setState(result.value);
    if (pendingAction?.kind === 'add') {
      setPendingAction(null);
      setScreen('addLogin');
    } else if (pendingAction?.kind === 'switch') {
      setPendingAction(null);
      setTargetId(pendingAction.targetId);
      setScreen('unlock');
    } else {
      setNotice('解锁密码已更新。');
      setScreen('main');
    }
    return null;
  };

  const unlockWithPassword = async (password: string): Promise<string | null> => {
    if (!targetId) return '找不到要解锁的账号';
    const result = await window.cloudnest.accounts.switchTo(targetId, password);
    if (!result.ok) return result.error;
    setState(result.value);
    onClose();
    return null;
  };

  const unlockWithHello = async (): Promise<string | null> => {
    if (!targetId) return '找不到要解锁的账号';
    const result = await window.cloudnest.accounts.switchWithHello(targetId);
    if (!result.ok) {
      void load();
      return result.error;
    }
    setState(result.value);
    onClose();
    return null;
  };

  const completeAdd = async (password: string): Promise<string | null> => {
    const result = await window.cloudnest.accounts.completeAdd(password);
    if (!result.ok) return result.error;
    setState(result.value);
    onClose();
    return null;
  };

  const cancelAdd = () => {
    void window.cloudnest.accounts.cancelAdd().finally(() => goMain());
  };

  const confirmLogout = async (): Promise<string | null> => {
    if (!target) return '找不到要退出的账号';
    const result = await window.cloudnest.accounts.logoutAccount(target.id);
    if (!result.ok) return result.error;
    setState(result.value);
    if (target.isActive) {
      onClose();
    } else {
      setNotice(`已退出账号 ${target.accountMasked}。`);
      setTargetId(null);
      setScreen('main');
    }
    return null;
  };

  const handleAddAuthenticated = useCallback(() => {
    setScreen('addPassword');
  }, []);

  let content: React.ReactNode;
  if (!state) {
    content = (
      <div className="settings-loading">
        {loadError ? <CircleAlert size={20} /> : <LoaderCircle size={22} className="spin" />}
        <span>{loadError || '正在读取账号…'}</span>
        {loadError && (
          <button type="button" className="settings-plain-button" onClick={() => void load()}>
            重试
          </button>
        )}
      </div>
    );
  } else if (screen === 'setPassword') {
    const isAdding = pendingAction?.kind === 'add';
    const isChanging = !pendingAction && Boolean(active?.hasPassword);
    content = (
      <PasswordSetupForm
        title={isChanging ? '修改解锁密码' : isAdding ? '先保护当前账号' : '先为当前账号设置解锁密码'}
        description={
          isChanging
            ? '修改当前账号的解锁密码前需要先输入当前密码。修改后旧密码立即失效。'
            : isAdding
              ? '添加新账号后，当前账号会被锁定。请先为它设置解锁密码，之后重新启用时用它或 Windows Hello 验证。'
              : '切换到其他账号后，当前账号会被锁定。请先为它设置解锁密码，否则无法重新启用。'
        }
        submitLabel={isChanging ? '保存新密码' : '设置并继续'}
        requireCurrentPassword={isChanging}
        onSubmit={savePassword}
        onCancel={goMain}
      />
    );
  } else if (screen === 'unlock' && target) {
    content = (
      <UnlockForm
        account={target}
        helloAvailable={state.windowsHelloAvailable}
        onSubmitPassword={unlockWithPassword}
        onHello={unlockWithHello}
        onCancel={goMain}
      />
    );
  } else if (screen === 'addLogin') {
    content = <AddAccountLogin onAuthenticated={handleAddAuthenticated} onCancel={cancelAdd} />;
  } else if (screen === 'addPassword') {
    content = (
      <PasswordSetupForm
        title="为新账号设置解锁密码"
        description="新账号已验证。为它设置解锁密码并完成添加后，新账号会成为当前账号，原账号会被锁定。"
        submitLabel="完成添加并切换"
        onSubmit={completeAdd}
        onCancel={cancelAdd}
      />
    );
  } else if (screen === 'confirmLogout' && target) {
    content = <LogoutConfirmForm account={target} onConfirm={confirmLogout} onCancel={goMain} />;
  } else {
    const hasPassword = active?.hasPassword ?? false;
    content = (
      <div className="settings-main">
        {notice && (
          <p className="settings-notice" role="status">
            <ShieldCheck size={15} />
            {notice}
          </p>
        )}
        <section className="settings-section" aria-labelledby="settings-accounts-title">
          <div className="settings-section-head">
            <div>
              <h3 id="settings-accounts-title">账号管理</h3>
              <p>可以保存多个账号。正在使用一个账号时，其他账号会被锁定，需要解锁后才能重新启用。</p>
            </div>
            <button type="button" className="settings-add-button" onClick={requestAdd} disabled={!active}>
              <Plus size={15} />
              添加账号
            </button>
          </div>
          <div className="settings-account-list">
            {state.accounts.map((account) => (
              <div
                key={account.id}
                className={`settings-account-row ${account.isActive ? 'is-active' : ''}`}
                data-account-id={account.id}
                data-account-masked={account.accountMasked}
                data-account-state={account.isActive ? 'active' : account.locked ? 'locked' : 'idle'}
              >
                <span className="settings-account-avatar" aria-hidden="true">
                  <UserRound size={19} />
                </span>
                <div className="settings-account-info">
                  <div className="settings-account-name-line">
                    <strong>{account.accountMasked}</strong>
                    {account.isActive ? (
                      <span className="settings-account-badge is-current">当前使用</span>
                    ) : (
                      <span className="settings-account-badge is-locked">
                        <LockKeyhole size={11} />
                        已锁定
                      </span>
                    )}
                  </div>
                  <small>
                    {account.isActive
                      ? hasPassword
                        ? '已设置解锁密码'
                        : '尚未设置解锁密码，切换到其他账号前需要先设置'
                      : `重新启用需要解锁密码${state.windowsHelloAvailable ? '或 Windows Hello' : ''}`}
                  </small>
                </div>
                <div className="settings-account-actions">
                  {!account.isActive && (
                    <button
                      type="button"
                      className="settings-switch-button"
                      onClick={() => requestSwitch(account)}
                      aria-label={`切换使用 ${account.accountMasked}`}
                    >
                      切换使用
                    </button>
                  )}
                  <button
                    type="button"
                    className="settings-logout-button"
                    onClick={() => requestLogout(account)}
                    aria-label={`退出账号 ${account.accountMasked}`}
                    title="退出这个账号"
                  >
                    <LogOut size={13} />
                    退出登录
                  </button>
                </div>
              </div>
            ))}
          </div>
          {state.accounts.length === 1 && (
            <p className="settings-account-tip">
              点击「添加账号」可再登录一个账号；之后每个被锁定的账号只能通过它自己的解锁密码或 Windows Hello 重新启用。
            </p>
          )}
        </section>
        <section className="settings-password-card" aria-label="当前账号解锁密码">
          <span className="settings-password-icon" aria-hidden="true">
            <KeyRound size={19} />
          </span>
          <div className="settings-password-info">
            <strong>当前账号解锁密码</strong>
            <span>
              {hasPassword
                ? `已设置。锁定后输入它即可重新启用${state.windowsHelloAvailable ? '，也可以通过 Windows Hello 验证' : ''}。`
                : '未设置。切换到其他账号前需要先设置，才能保护这个账号。'}
            </span>
          </div>
          <button
            type="button"
            className="settings-plain-button"
            onClick={() => {
              setNotice('');
              setPendingAction(null);
              setScreen('setPassword');
            }}
          >
            {hasPassword ? '修改密码' : '设置密码'}
          </button>
        </section>
        <section
          className={`settings-hello-card ${state.windowsHelloAvailable ? 'is-available' : ''}`}
          aria-label="Windows Hello"
        >
          <span className="settings-hello-card-icon" aria-hidden="true">
            <Fingerprint size={19} />
          </span>
          <div className="settings-hello-card-info">
            <div className="settings-hello-card-title">
              <strong>Windows Hello</strong>
              <span className={`settings-hello-status ${state.windowsHelloAvailable ? 'is-on' : ''}`}>
                {state.windowsHelloAvailable ? '可用' : '不可用'}
              </span>
            </div>
            <span>
              {state.windowsHelloAvailable
                ? '这台设备支持 Windows Hello。解锁已锁定的账号时，也可以使用 PIN、指纹或人脸验证。'
                : '这台设备目前无法使用 Windows Hello（未设置或已被系统禁用）。请使用解锁密码。'}
            </span>
          </div>
        </section>
        <p className="settings-lock-footnote">
          <ShieldCheck size={13} />
          解锁密码只以加盐哈希形式保存在本机加密账号库中。账号锁用于保护应用内的切换入口，不会删除云盘文件，也不是对磁盘缓存的额外加密。
        </p>
      </div>
    );
  }

  return (
    <div
      className="modal-backdrop settings-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) void closeDialog();
      }}
    >
      <div className="settings-modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="settings-head">
          <span className="settings-head-icon" aria-hidden="true">
            <Settings size={19} />
          </span>
          <h2 id={titleId}>设置</h2>
          <button type="button" className="settings-close" onClick={() => void closeDialog()} aria-label="关闭设置" title="关闭">
            <X size={18} />
          </button>
        </header>
        <div className="settings-layout">
          <aside className="settings-nav" aria-label="设置分类">
            <div>
              <div className="settings-nav-group-title">账号与安全</div>
              <div className="settings-nav-list">
                <button
                  type="button"
                  className="settings-nav-item is-active"
                  aria-current="page"
                >
                  <Users size={16} />
                  <span>账号管理</span>
                  {state && <span className="settings-nav-count">{state.accounts.length}</span>}
                </button>
              </div>
            </div>
            <div className="settings-nav-soon">
              <Sparkles size={13} />
              <span>更多设置以后会放在这里</span>
            </div>
          </aside>
          <div className="settings-body">{content}</div>
        </div>
      </div>
    </div>
  );
}
