import { useCallback, useEffect, useRef, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { AccountsState, AppInfo, AuthStatus, DownloadEvent, LibrarySnapshot } from '../shared/types';
import { AccountGateScreen } from './components/AccountGateScreen';
import { BrandMark } from './components/Brand';
import { FeedbackLayer } from './components/Feedback';
import { GalleryScreen } from './components/GalleryScreen';
import { LoginScreen } from './components/LoginScreen';
import { Titlebar } from './components/Titlebar';
import type { ToastKind, ToastMessage } from './types';

export function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [accounts, setAccounts] = useState<AccountsState | null>(null);
  const [library, setLibrary] = useState<LibrarySnapshot | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [downloads, setDownloads] = useState<Record<string, DownloadEvent>>({});
  const toastsRef = useRef<ToastMessage[]>([]);
  const toastSeq = useRef(0);
  const downloadTimers = useRef(new Map<string, number>());
  const lastAccountId = useRef<string | null | undefined>(undefined);

  const removeToast = useCallback((id: number) => {
    const next = toastsRef.current.filter((toast) => toast.id !== id);
    toastsRef.current = next;
    setToasts(next);
  }, []);

  const pushToast = useCallback(
    (kind: ToastKind, title: string, detail?: string) => {
      const normalizedDetail = detail?.trim() || undefined;
      const existing = toastsRef.current.find(
        (toast) => toast.title === title && toast.detail === normalizedDetail && (Boolean(detail) || kind !== 'info'),
      );
      if (existing) return;
      // Download failures can surface both as an event and as an IPC rejection.
      if (toastsRef.current.some((toast) => toast.title === title && toast.detail === normalizedDetail)) return;
      const id = ++toastSeq.current;
      const next = [...toastsRef.current, { id, kind, title, detail: normalizedDetail }].slice(-4);
      toastsRef.current = next;
      setToasts(next);
      window.setTimeout(() => removeToast(id), kind === 'error' ? 6800 : 4400);
    },
    [removeToast],
  );

  const clearDownloadLater = useCallback((id: string) => {
    const existing = downloadTimers.current.get(id);
    if (existing) window.clearTimeout(existing);
    const timer = window.setTimeout(() => {
      downloadTimers.current.delete(id);
      setDownloads((previous) => {
        if (!previous[id] || previous[id].state === 'downloading') return previous;
        const next = { ...previous };
        delete next[id];
        return next;
      });
    }, 5200);
    downloadTimers.current.set(id, timer);
  }, []);

  const handleDownloadEvent = useCallback(
    (event: DownloadEvent) => {
      setDownloads((previous) => {
        const current = previous[event.id];
        if (current?.state === 'done' || current?.state === 'error') {
          if (event.state === 'downloading') return previous;
        }
        return { ...previous, [event.id]: event };
      });
      if (event.state === 'done') {
        if (event.external) {
          pushToast('success', '已交给系统播放器', event.name);
        } else {
          pushToast('success', '已保存到本地', event.path ?? event.name);
        }
        clearDownloadLater(event.id);
      } else if (event.state === 'error') {
        pushToast('error', event.external ? '无法用系统应用打开' : '下载没有完成', event.error ?? '请稍后再试一次');
        clearDownloadLater(event.id);
      }
    },
    [pushToast, clearDownloadLater],
  );

  useEffect(() => {
    let mounted = true;
    const offAuth = window.cloudnest.auth.onChanged((status) => {
      if (!mounted) return;
      setAuth(status);
    });
    const offAccounts = window.cloudnest.accounts.onChanged((state) => {
      if (mounted) setAccounts(state);
    });
    const offLibrary = window.cloudnest.library.onChanged((snapshot) => {
      if (mounted) setLibrary(snapshot);
    });
    const offProgress = window.cloudnest.library.onProgress((progress) => {
      if (mounted) setLibrary((previous) => (previous ? { ...previous, scan: progress } : previous));
    });
    const offDownload = window.cloudnest.media.onDownload(handleDownloadEvent);

    void (async () => {
      try {
        const [authState, libraryState, appInfo] = await Promise.all([
          window.cloudnest.auth.getState(),
          window.cloudnest.library.getState(),
          window.cloudnest.app.getInfo(),
        ]);
        if (!mounted) return;
        // An event may already have delivered a newer state while this request was in flight.
        setAuth((previous) => previous ?? authState);
        setLibrary((previous) => previous ?? libraryState);
        setInfo(appInfo);
      } catch {
        if (!mounted) return;
        pushToast('error', '应用启动时遇到问题', '请关闭后重新打开云巢');
      }
    })();

    // The saved-account list may need a Windows Hello availability probe. Load it
    // separately so an already-authenticated gallery is never blocked on that.
    void window.cloudnest.accounts
      .getState()
      .then((result) => {
        if (!mounted) return;
        setAccounts(
          (previous) =>
            previous ??
            (result.ok ? result.value : { activeId: null, accounts: [], windowsHelloAvailable: false }),
        );
      })
      .catch(() => {
        if (mounted) {
          setAccounts(
            (previous) => previous ?? { activeId: null, accounts: [], windowsHelloAvailable: false },
          );
        }
      });

    return () => {
      mounted = false;
      offAuth();
      offAccounts();
      offLibrary();
      offProgress();
      offDownload();
    };
  }, [handleDownloadEvent, pushToast]);

  useEffect(() => {
    if (!auth) return;
    const previous = lastAccountId.current;
    lastAccountId.current = auth.accountId;
    if (previous !== undefined && previous !== auth.accountId) {
      for (const timer of downloadTimers.current.values()) window.clearTimeout(timer);
      downloadTimers.current.clear();
      setDownloads({});
    }
  }, [auth]);

  useEffect(() => {
    return () => {
      for (const timer of downloadTimers.current.values()) window.clearTimeout(timer);
    };
  }, []);

  // The gallery does not need the account list (it fetches it again when Settings
  // opens), so do not delay an authenticated launch on the Windows Hello probe.
  // Without an active account, wait for the list before choosing between the
  // unlock gate and the QR login screen.
  const booting = !auth || !library || !info || (!auth.authenticated && !accounts);
  const activeDownloads = Object.values(downloads).filter((download) => download.state === 'downloading');

  return (
    <div className="app-root">
      <Titlebar demo={info?.demo} />
      <div className="app-stage">
        {booting ? (
          <div className="boot-screen">
            <BrandMark size={52} />
            <LoaderCircle size={20} className="spin" />
            <span>正在打开云巢…</span>
          </div>
        ) : auth.authenticated ? (
          <GalleryScreen key={auth.accountId ?? 'active-account'} auth={auth} library={library} onToast={pushToast} />
        ) : accounts && accounts.accounts.length > 0 ? (
          <AccountGateScreen state={accounts} />
        ) : (
          <LoginScreen status={auth} />
        )}
      </div>
      <FeedbackLayer downloads={activeDownloads} toasts={toasts} onDismissToast={removeToast} />
    </div>
  );
}
