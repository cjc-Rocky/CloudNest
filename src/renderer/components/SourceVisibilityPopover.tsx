import { useEffect, useMemo } from 'react';
import { FolderOpen, X } from 'lucide-react';
import type { MediaItem, SourceFolder } from '../../shared/types';
import { formatCount } from '../../shared/media';
import { isSourceVisible } from '../../shared/source-visibility';

interface SourceVisibilityPopoverProps {
  sources: SourceFolder[];
  items: MediaItem[];
  enabledIds: string[] | null;
  onToggle: (id: string, visible: boolean) => void;
  onEnableAll: () => void;
  onClose: () => void;
}

export function SourceVisibilityPopover({
  sources,
  items,
  enabledIds,
  onToggle,
  onEnableAll,
  onClose,
}: SourceVisibilityPopoverProps) {
  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const item of items) result.set(item.sourceId, (result.get(item.sourceId) ?? 0) + 1);
    return result;
  }, [items]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      // Keep the anchor button out of the outside-click path so it can toggle closed.
      if (target?.closest?.('.view-sources-anchor')) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose]);

  const enabledCount = enabledIds === null ? sources.length : enabledIds.length;

  return (
    <div className="calendar-popover view-sources-popover" role="dialog" aria-label="选择在全部时光中显示哪些文件夹">
      <div className="view-sources-head">
        <div>
          <h3>
            <FolderOpen size={15} />
            显示文件夹
          </h3>
          <p>
            已开启 {enabledCount} / {sources.length} 个文件夹
          </p>
        </div>
        <button type="button" className="view-sources-close" onClick={onClose} aria-label="关闭文件夹开关" title="关闭">
          <X size={15} />
        </button>
      </div>

      <div className="view-sources-list">
        {sources.map((source) => {
          const visible = isSourceVisible(enabledIds, source.id);
          return (
            <div key={source.id} className={`view-source-row ${visible ? 'is-on' : ''}`}>
              <span className="source-dot" style={{ background: source.color }} aria-hidden="true" />
              <span className="view-source-text">
                <strong title={source.name}>{source.name}</strong>
                <small>{formatCount(counts.get(source.id) ?? 0)} 个瞬间</small>
              </span>
              <span className="view-source-state" aria-hidden="true">
                {visible ? '开启' : '关闭'}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={visible}
                aria-label={`${source.name}：${visible ? '已开启，点击关闭' : '已关闭，点击开启'}`}
                title={visible ? '点击关闭这个文件夹' : '点击开启这个文件夹'}
                className="source-switch"
                onClick={() => onToggle(source.id, !visible)}
              >
                <span />
              </button>
            </div>
          );
        })}
      </div>

      <div className="view-sources-foot">
        <span>关闭的文件夹不再出现在全部时光、照片、视频和收藏里；不会删除或改动云盘文件。</span>
        {enabledIds !== null && (
          <button type="button" className="calendar-today" onClick={onEnableAll}>
            全部开启
          </button>
        )}
      </div>
    </div>
  );
}
