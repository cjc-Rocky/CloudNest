import { AlertCircle, CheckCircle2, Download, Info, LoaderCircle, X } from 'lucide-react';
import type { DownloadEvent } from '../../shared/types';
import { formatBytes } from '../../shared/media';
import type { ToastMessage } from '../types';

interface FeedbackLayerProps {
  downloads: DownloadEvent[];
  toasts: ToastMessage[];
  onDismissToast: (id: number) => void;
}

export function FeedbackLayer({ downloads, toasts, onDismissToast }: FeedbackLayerProps) {
  return (
    <div className="feedback-layer" aria-live="polite">
      {downloads.map((download) => {
        const percent =
          download.total && download.total > 0 ? Math.min(100, Math.round((download.received / download.total) * 100)) : null;
        return (
          <div className="download-card" key={download.id}>
            <span className="download-icon">
              {download.external ? <LoaderCircle size={17} className="spin" /> : <Download size={17} />}
            </span>
            <div className="download-body">
              <div className="download-title">
                <span>{download.external ? '正在准备系统播放器…' : '正在保存到本地'}</span>
                {percent !== null && <strong>{percent}%</strong>}
              </div>
              <div className="download-name">{download.name}</div>
              <div className="download-progress">
                <div
                  className={`download-progress-fill ${percent === null ? 'is-indeterminate' : ''}`}
                  style={percent !== null ? { width: `${Math.max(3, percent)}%` } : undefined}
                />
              </div>
              <div className="download-size">
                {formatBytes(download.received)}
                {download.total ? ` / ${formatBytes(download.total)}` : ''}
              </div>
            </div>
          </div>
        );
      })}
      {toasts.map((toast) => {
        const Icon = toast.kind === 'success' ? CheckCircle2 : toast.kind === 'error' ? AlertCircle : Info;
        return (
          <div className={`toast toast-${toast.kind}`} key={toast.id} role="status">
            <Icon size={19} className="toast-icon" />
            <div className="toast-body">
              <div className="toast-title">{toast.title}</div>
              {toast.detail && <div className="toast-detail">{toast.detail}</div>}
            </div>
            <button type="button" className="toast-close" onClick={() => onDismissToast(toast.id)} aria-label="关闭提示">
              <X size={15} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
