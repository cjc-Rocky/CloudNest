import { useEffect, useId, useState } from 'react';
import { LoaderCircle, LogOut, TriangleAlert, X } from 'lucide-react';

interface ConfirmDialogProps {
  title: string;
  description: string;
  confirmLabel: string;
  busyLabel?: string;
  onCancel: () => void;
  onConfirm: () => Promise<void> | void;
}

export function ConfirmDialog({ title, description, confirmLabel, busyLabel, onCancel, onConfirm }: ConfirmDialogProps) {
  const titleId = useId();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [busy, onCancel]);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop confirm-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div className="confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby={titleId}>
        <button type="button" className="icon-button confirm-close" onClick={onCancel} disabled={busy} aria-label="关闭">
          <X size={18} />
        </button>
        <div className="confirm-icon">
          <TriangleAlert size={24} />
        </div>
        <h2 id={titleId}>{title}</h2>
        <p>{description}</p>
        <div className="confirm-actions">
          <button type="button" className="btn-ghost" onClick={onCancel} disabled={busy}>
            取消
          </button>
          <button type="button" className="btn-danger" onClick={() => void confirm()} disabled={busy}>
            {busy ? <LoaderCircle size={15} className="spin" /> : <LogOut size={15} />}
            {busy ? busyLabel ?? '正在处理…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
