import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Clapperboard,
  Images,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  RotateCw,
  ScanLine,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { AuthStatus, QrStart } from '../../shared/types';

type Phase = 'loading' | 'waiting' | 'scanned' | 'expired' | 'cancelled' | 'error' | 'done';

function HeroCollage() {
  return (
    <div className="hero-art" aria-hidden="true">
      <div className="hero-wash hero-wash-one" />
      <div className="hero-wash hero-wash-two" />
      <div className="hero-dotted-grid" />

      <div className="photo-card photo-main">
        <svg viewBox="0 0 320 350" preserveAspectRatio="xMidYMid slice">
          <defs>
            <linearGradient id="hy-sky" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#F4B183" />
              <stop offset="0.54" stopColor="#F9D7AE" />
              <stop offset="1" stopColor="#F2E2C5" />
            </linearGradient>
            <linearGradient id="hy-hill-a" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#A9C4AF" />
              <stop offset="1" stopColor="#6E9D8B" />
            </linearGradient>
            <linearGradient id="hy-hill-b" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#3C7768" />
              <stop offset="1" stopColor="#234E43" />
            </linearGradient>
          </defs>
          <rect width="320" height="350" fill="url(#hy-sky)" />
          <circle cx="222" cy="103" r="43" fill="#FFE6AC" opacity="0.74" />
          <circle cx="222" cy="103" r="29" fill="#FFE9B9" />
          <path d="M0 210L58 146L104 180L157 127L222 189L269 155L320 196V350H0Z" fill="url(#hy-hill-a)" />
          <path d="M0 257L44 223L97 247L152 205L207 243L259 209L320 248V350H0Z" fill="#5E907D" opacity="0.68" />
          <path d="M0 300L53 263L115 285L187 249L250 282L320 266V350H0Z" fill="url(#hy-hill-b)" />
          <path
            d="M130 350C146 314 187 303 213 280C226 269 218 255 203 248L219 243C246 257 249 274 231 291C207 314 190 326 187 350Z"
            fill="#F2D8A7"
            opacity="0.88"
          />
          <g stroke="#315E51" strokeWidth="2.2" strokeLinecap="round" fill="none" opacity="0.72">
            <path d="M77 82q8-7 15 0q7-7 15 0" />
            <path d="M106 65q5-5 10 0q5-5 10 0" />
          </g>
          <g fill="#1D463C" opacity="0.76">
            <path d="M35 313l9-34l13 34Z" />
            <path d="M53 325l8-29l11 29Z" />
            <path d="M264 318l8-31l12 31Z" />
          </g>
        </svg>
        <div className="photo-caption">
          <span>山野与日落</span>
          <span className="caption-heart">♥</span>
        </div>
      </div>

      <div className="photo-card photo-video">
        <div className="video-picture">
          <svg viewBox="0 0 210 210" preserveAspectRatio="xMidYMid slice">
            <defs>
              <linearGradient id="hy-sea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#8ABDC9" />
                <stop offset="0.56" stopColor="#C5DFDA" />
                <stop offset="1" stopColor="#F1D9BD" />
              </linearGradient>
            </defs>
            <rect width="210" height="220" fill="url(#hy-sea)" />
            <circle cx="153" cy="69" r="23" fill="#FFF0C8" opacity="0.9" />
            <path d="M0 137Q47 122 93 139T210 134V220H0Z" fill="#6DA7B3" />
            <path d="M0 155Q60 140 117 158T210 153V220H0Z" fill="#4F8D9D" opacity="0.76" />
            <path d="M0 172Q55 158 114 177T210 168" stroke="#F9E9D1" strokeWidth="3" fill="none" opacity="0.75" />
            <path d="M0 190Q70 174 130 193T210 186V220H0Z" fill="#F2D7B4" />
          </svg>
          <span className="play-bubble">
            <span className="play-triangle" />
          </span>
          <span className="video-timecode">00:28</span>
        </div>
        <div className="photo-caption photo-caption-light">
          <span>海边的风</span>
          <span className="caption-dot" />
        </div>
      </div>

      <div className="photo-card photo-small">
        <svg viewBox="0 0 190 190" preserveAspectRatio="xMidYMid slice">
          <defs>
            <linearGradient id="hy-meadow" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#EFC76A" />
              <stop offset="1" stopColor="#D77F58" />
            </linearGradient>
          </defs>
          <rect width="190" height="190" fill="url(#hy-meadow)" />
          <circle cx="145" cy="38" r="26" fill="#FFE8A2" opacity="0.8" />
          <g fill="none" stroke="#264E40" strokeWidth="2.6" strokeLinecap="round">
            <path d="M95 161V95" />
            <path d="M95 135C77 125 68 112 68 99" />
            <path d="M95 121C112 111 120 98 121 84" />
            <path d="M45 160Q68 135 82 153" />
            <path d="M112 169Q126 131 158 146" />
          </g>
          <g>
            <circle cx="68" cy="96" r="14" fill="#FBE7C1" />
            <circle cx="68" cy="96" r="6.5" fill="#D9845D" />
            <circle cx="122" cy="81" r="15" fill="#FFF0D4" />
            <circle cx="122" cy="81" r="6.5" fill="#D9845D" />
            <circle cx="49" cy="149" r="10" fill="#F7D8A4" />
            <circle cx="49" cy="149" r="4.5" fill="#BF654A" />
            <circle cx="149" cy="145" r="12" fill="#FBE7C1" />
            <circle cx="149" cy="145" r="5" fill="#BF654A" />
          </g>
        </svg>
        <div className="photo-caption">
          <span>春天的野餐</span>
          <span className="caption-year">2024</span>
        </div>
      </div>

      <div className="floating-chip chip-together">
        <span className="chip-icon">
          <Images size={14} />
        </span>
        照片和视频，一起看
      </div>
      <div className="floating-chip chip-timeline">
        <Sparkles size={13} />
        自动排好时间线
      </div>
    </div>
  );
}

export function LoginScreen({ status }: { status: AuthStatus | null }) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [qr, setQr] = useState<QrStart | null>(null);
  const [message, setMessage] = useState('正在生成登录二维码…');
  const [remaining, setRemaining] = useState(300);
  const [showToken, setShowToken] = useState(false);
  const [token, setToken] = useState('');
  const [tokenBusy, setTokenBusy] = useState(false);
  const [tokenError, setTokenError] = useState('');
  const runRef = useRef(0);

  const startQr = useCallback(async () => {
    const run = ++runRef.current;
    setPhase('loading');
    setQr(null);
    setMessage('正在生成登录二维码…');
    try {
      const result = await window.cloudnest.auth.startQr();
      if (run !== runRef.current) return;
      if (!result.ok) {
        setPhase('error');
        setMessage(result.error);
        return;
      }
      setQr(result.value);
      setRemaining(Math.max(0, Math.ceil((result.value.expiresAt - Date.now()) / 1000)));
      setPhase('waiting');
      setMessage('使用中国移动云盘 App 扫一扫');
    } catch {
      if (run !== runRef.current) return;
      setPhase('error');
      setMessage('无法连接登录服务，请检查网络后重试');
    }
  }, []);

  useEffect(() => {
    void startQr();
    return () => {
      runRef.current += 1;
      void window.cloudnest.auth.cancelQr();
    };
  }, [startQr]);

  useEffect(() => {
    if (!qr || (phase !== 'waiting' && phase !== 'scanned')) return;
    let stopped = false;
    let timer: number | undefined;
    const tick = async () => {
      let result;
      try {
        result = await window.cloudnest.auth.pollQr();
      } catch {
        if (!stopped) timer = window.setTimeout(() => void tick(), 1900);
        return;
      }
      if (stopped) return;
      if (!result.ok) {
        setPhase('error');
        setMessage(result.error);
        return;
      }
      const next = result.value;
      if (next.state === 'waiting' || next.state === 'scanned') {
        setPhase(next.state);
        setMessage(next.message);
        timer = window.setTimeout(() => void tick(), 1900);
      } else if (next.state === 'done') {
        setPhase('done');
        setMessage('登录成功，正在打开你的相册…');
      } else if (next.state === 'expired' || next.state === 'cancelled' || next.state === 'error') {
        setPhase(next.state);
        setMessage(next.message);
      } else if (next.state === 'none') {
        void startQr();
      }
    };
    timer = window.setTimeout(() => void tick(), 1700);
    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [qr, phase, startQr]);

  useEffect(() => {
    if (!qr) return;
    const update = () => {
      const seconds = Math.max(0, Math.ceil((qr.expiresAt - Date.now()) / 1000));
      setRemaining(seconds);
      if (seconds <= 0 && (phase === 'waiting' || phase === 'scanned')) {
        runRef.current += 1;
        setPhase('expired');
        setMessage('二维码已过期，请点击刷新');
      }
    };
    update();
    const timer = window.setInterval(update, 500);
    return () => window.clearInterval(timer);
  }, [qr, phase]);

  const failed = phase === 'expired' || phase === 'cancelled' || phase === 'error';
  const countdown = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;

  const submitToken = async () => {
    if (tokenBusy) return;
    if (!token.trim()) {
      setTokenError('请先粘贴授权凭据');
      return;
    }
    setTokenBusy(true);
    setTokenError('');
    try {
      const result = await window.cloudnest.auth.loginWithToken(token);
      if (!result.ok) setTokenError(result.error);
    } catch {
      setTokenError('登录失败，请检查凭据后重试');
    } finally {
      setTokenBusy(false);
    }
  };

  return (
    <div className="login-page">
      <section className="login-hero">
        <div className="login-eyebrow">
          <span className="eyebrow-dot" />
          把回忆放在一起
        </div>
        <h1 className="login-title">
          照片和视频，
          <br />
          这一次在<span className="title-nowrap"><span className="title-mark">同一处<i /></span>。</span>
        </h1>
        <p className="login-lead">
          从中国移动云盘里挑几个文件夹，云巢会把它们变成一条按日期排列的时光线。
          <br />
          不用再在「照片」和「视频」两个板块之间来回切换。
        </p>
        <div className="login-perks">
          <span>
            <Images size={16} /> 多种媒体同屏
          </span>
          <i />
          <span>
            <ShieldCheck size={16} /> 只读访问云盘
          </span>
          <i />
          <span>
            <Clapperboard size={16} /> 原图原片播放
          </span>
        </div>
        <HeroCollage />
      </section>

      <section className="login-panel-wrap">
        <div className="login-card">
          {status?.needsReauth && (
            <div className="login-notice">
              <CircleAlert size={15} />
              上次登录已过期，重新扫码即可继续看你的相册。
            </div>
          )}
          <div className="login-card-head">
            <div className="login-card-icon">
              <ScanLine size={22} />
            </div>
            <div>
              <h2>扫码登录</h2>
              <p>用中国移动云盘授权，安全又省事</p>
            </div>
          </div>

          <div className={`qr-frame ${failed ? 'is-muted' : ''}`} aria-live="polite">
            {qr ? (
              <img src={qr.qrDataUrl} alt="中国移动云盘登录二维码" draggable={false} />
            ) : (
              <div className="qr-empty">
                {phase === 'error' ? <CircleAlert size={34} /> : <LoaderCircle size={30} className="spin" />}
                <span>{phase === 'error' ? '二维码生成失败' : '正在生成二维码'}</span>
              </div>
            )}
            {qr && phase === 'waiting' && <span className="qr-scan-line" />}
            {phase === 'scanned' && (
              <div className="qr-overlay qr-scanned">
                <span className="qr-check">
                  <Check size={30} strokeWidth={2.6} />
                </span>
                <strong>扫码成功</strong>
                <span>请在手机上确认登录</span>
              </div>
            )}
            {qr && failed && (
              <div className="qr-overlay qr-failed">
                <strong>{phase === 'expired' ? '二维码已过期' : phase === 'cancelled' ? '已取消登录' : '扫码没有成功'}</strong>
                <button type="button" className="btn-mini" onClick={() => void startQr()}>
                  <RotateCw size={14} /> 刷新二维码
                </button>
              </div>
            )}
            {phase === 'done' && (
              <div className="qr-overlay qr-done">
                <CircleCheck size={42} />
                <strong>登录成功</strong>
                <span>正在打开你的相册…</span>
              </div>
            )}
          </div>

          <div className={`qr-status qr-status-${phase}`}>
            <span className="qr-status-dot" />
            <span>{phase === 'error' && !qr ? message : failed ? '点击上方按钮刷新二维码' : message}</span>
          </div>
          {qr && (phase === 'waiting' || phase === 'scanned') && (
            <div className="qr-countdown">二维码将在 {countdown} 后失效</div>
          )}

          <ol className="login-steps">
            <li>
              <span>1</span>打开移动云盘 App
            </li>
            <li>
              <span>2</span>点右上角「扫一扫」
            </li>
            <li>
              <span>3</span>在手机上确认登录
            </li>
          </ol>

          {!qr && phase === 'error' && (
            <button type="button" className="btn-ghost login-retry" onClick={() => void startQr()}>
              <RotateCw size={15} /> 重新生成二维码
            </button>
          )}

          <div className="login-divider" />

          <button
            type="button"
            className="login-token-toggle"
            onClick={() => setShowToken((value) => !value)}
            aria-expanded={showToken}
          >
            <KeyRound size={14} />
            无法扫码？使用授权凭据登录
            <ChevronDown size={15} className={showToken ? 'rotate' : ''} />
          </button>
          {showToken && (
            <div className="login-token-box">
              <p>在已登录的云盘网页版中复制 Authorization 的值（Basic 后面的部分）。凭据只会保存在这台电脑上。</p>
              <textarea
                value={token}
                onChange={(event) => setToken(event.target.value)}
                placeholder="粘贴授权凭据…"
                rows={2}
                spellCheck={false}
                aria-label="授权凭据"
              />
              {tokenError && <div className="login-token-error">{tokenError}</div>}
              <button type="button" className="btn-ghost login-token-submit" disabled={tokenBusy} onClick={() => void submitToken()}>
                {tokenBusy && <LoaderCircle size={14} className="spin" />}
                {tokenBusy ? '正在验证…' : '验证并登录'}
              </button>
            </div>
          )}

          <div className="login-privacy">
            <LockKeyhole size={13} />
            <span>授权仅用于读取你选择的文件夹；登录凭据经 Windows 系统加密后保存在本机。</span>
          </div>
        </div>
        <p className="login-footnote">云巢是本地相册工具，不是中国移动云盘官方客户端。</p>
      </section>
    </div>
  );
}
