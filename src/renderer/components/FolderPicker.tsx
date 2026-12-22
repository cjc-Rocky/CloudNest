import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  CircleAlert,
  Folder,
  FolderOpen,
  FolderPlus,
  Home,
  Layers,
  LoaderCircle,
  Plus,
  RotateCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { FolderEntry, LibrarySnapshot, SourceDraft, SourceFolder } from '../../shared/types';
import { SOURCE_COLORS } from '../../shared/media';

interface FolderPickerProps {
  sources: SourceFolder[];
  onClose: () => void;
  onSaved: (snapshot: LibrarySnapshot) => void;
}

interface Crumb {
  id: string;
  name: string;
}

const ROOT: Crumb = { id: '/', name: '我的文件' };
const MAX_SOURCES = 24;

export function FolderPicker({ sources, onClose, onSaved }: FolderPickerProps) {
  const titleId = useId();
  const [draft, setDraft] = useState<SourceDraft[]>(() =>
    sources.map(({ id, name, path, recursive }) => ({ id, name, path, recursive })),
  );
  const [path, setPath] = useState<Crumb[]>([ROOT]);
  const [folders, setFolders] = useState<FolderEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const requestRef = useRef(0);
  const current = path[path.length - 1] ?? ROOT;
  const currentId = current.id;
  const pathLabel = useMemo(() => path.map((crumb) => crumb.name).join(' / '), [path]);

  useEffect(() => {
    const request = ++requestRef.current;
    setLoading(true);
    setLoadError('');
    window.cloudnest.cloud
      .listFolders(currentId)
      .then((result) => {
        if (request !== requestRef.current) return;
        if (result.ok) {
          setFolders(result.value);
        } else {
          setFolders([]);
          setLoadError(result.error);
        }
      })
      .catch(() => {
        if (request !== requestRef.current) return;
        setFolders([]);
        setLoadError('读取文件夹失败，请稍后重试');
      })
      .finally(() => {
        if (request === requestRef.current) setLoading(false);
      });
  }, [currentId, reloadKey]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [saving, onClose]);

  const isSelected = (id: string) => draft.some((entry) => entry.id === id);
  const currentSelected = isSelected(currentId);

  const toggleFolder = (folder: Crumb, folderPath: string) => {
    setFormError('');
    setDraft((previous) => {
      if (previous.some((entry) => entry.id === folder.id)) {
        return previous.filter((entry) => entry.id !== folder.id);
      }
      if (previous.length >= MAX_SOURCES) {
        setFormError(`一次最多选择 ${MAX_SOURCES} 个文件夹`);
        return previous;
      }
      return [...previous, { id: folder.id, name: folder.name, path: folderPath, recursive: true }];
    });
  };

  const save = async () => {
    if (saving) return;
    if (draft.length === 0 && sources.length === 0) return;
    setSaving(true);
    setFormError('');
    try {
      const result = await window.cloudnest.library.setSources(draft);
      if (result.ok) {
        onSaved(result.value);
      } else {
        setFormError(result.error);
        setSaving(false);
      }
    } catch {
      setFormError('保存失败，请稍后重试');
      setSaving(false);
    }
  };

  const openFolder = (folder: FolderEntry) => {
    setPath((previous) => [...previous, { id: folder.id, name: folder.name }]);
    setFormError('');
  };

  return (
    <div
      className="modal-backdrop picker-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div className="picker-modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="picker-head">
          <div className="picker-head-icon">
            <FolderPlus size={23} />
          </div>
          <div className="picker-head-text">
            <h2 id={titleId}>选择要一起看的文件夹</h2>
            <p>勾选任意多个文件夹，照片和视频会按日期合并到同一条时间线。</p>
          </div>
          <button type="button" className="icon-button picker-close" onClick={onClose} disabled={saving} aria-label="关闭">
            <X size={20} />
          </button>
        </header>

        <div className="picker-body">
          <section className="picker-browse" aria-label="云盘文件夹">
            <div className="picker-toolbar">
              <nav className="breadcrumbs" aria-label="当前位置">
                {path.map((crumb, index) => (
                  <span className="crumb-wrap" key={crumb.id}>
                    {index > 0 && <ChevronRight size={13} className="crumb-sep" />}
                    <button
                      type="button"
                      className={`crumb ${index === path.length - 1 ? 'is-current' : ''}`}
                      onClick={() => setPath((previous) => previous.slice(0, index + 1))}
                    >
                      {index === 0 && <Home size={14} />}
                      {crumb.name}
                    </button>
                  </span>
                ))}
              </nav>
              <button
                type="button"
                className={`current-select ${currentSelected ? 'is-selected' : ''}`}
                onClick={() => toggleFolder(current, pathLabel)}
              >
                {currentSelected ? <Check size={15} strokeWidth={2.5} /> : <Plus size={15} />}
                {currentSelected ? '已选择当前文件夹' : '选择当前文件夹'}
              </button>
            </div>

            <div className="folder-list" aria-busy={loading}>
              {loading &&
                Array.from({ length: 6 }, (_, index) => (
                  <div className="folder-row folder-row-skeleton" key={index}>
                    <span className="skeleton skeleton-check" />
                    <span className="skeleton skeleton-icon" />
                    <span className="skeleton skeleton-line" style={{ width: `${36 + ((index * 17) % 32)}%` }} />
                  </div>
                ))}
              {!loading && loadError && (
                <div className="picker-inline-state">
                  <CircleAlert size={28} />
                  <strong>没法打开这个文件夹</strong>
                  <span>{loadError}</span>
                  <button type="button" className="btn-ghost btn-small" onClick={() => setReloadKey((value) => value + 1)}>
                    <RotateCw size={14} /> 再试一次
                  </button>
                </div>
              )}
              {!loading && !loadError && folders.length === 0 && (
                <div className="picker-inline-state">
                  <FolderOpen size={32} strokeWidth={1.5} />
                  <strong>这里没有子文件夹</strong>
                  <span>可以直接选择当前文件夹，或者点左上角返回上一层。</span>
                </div>
              )}
              {!loading &&
                !loadError &&
                folders.map((folder) => {
                  const selected = isSelected(folder.id);
                  return (
                    <div className={`folder-row ${selected ? 'is-selected' : ''}`} key={folder.id}>
                      <button
                        type="button"
                        className={`folder-check ${selected ? 'is-on' : ''}`}
                        role="checkbox"
                        aria-checked={selected}
                        aria-label={`${selected ? '取消选择' : '选择'} ${folder.name}`}
                        onClick={() => toggleFolder(folder, `${pathLabel} / ${folder.name}`)}
                      >
                        {selected && <Check size={15} strokeWidth={2.8} />}
                      </button>
                      <button type="button" className="folder-go" onClick={() => openFolder(folder)} title={`打开 ${folder.name}`}>
                        <span className="folder-glyph">
                          <Folder size={21} strokeWidth={1.8} />
                        </span>
                        <span className="folder-name">{folder.name}</span>
                        <ChevronRight size={17} className="folder-arrow" />
                      </button>
                    </div>
                  );
                })}
            </div>
          </section>

          <aside className="picker-chosen" aria-label="已选文件夹">
            <div className="chosen-head">
              <h3>已选文件夹</h3>
              <span className="chosen-count">{draft.length}</span>
            </div>
            <div className="chosen-list">
              {draft.length === 0 ? (
                <div className="chosen-empty">
                  <span className="chosen-empty-art">
                    <FolderPlus size={27} strokeWidth={1.6} />
                  </span>
                  <strong>还想看哪些文件夹？</strong>
                  <p>
                    从左边勾选，可以同时选多个。
                    <br />
                    也可以直接选择整个「我的文件」。
                  </p>
                </div>
              ) : (
                draft.map((entry, index) => (
                  <div className="picked-card" key={entry.id}>
                    <div className="picked-main">
                      <span className="source-dot" style={{ background: SOURCE_COLORS[index % SOURCE_COLORS.length] }} />
                      <div className="picked-info">
                        <div className="picked-name" title={entry.name}>
                          {entry.name}
                        </div>
                        <div className="picked-path" title={entry.path}>
                          {entry.path}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="picked-remove"
                        aria-label={`移除 ${entry.name}`}
                        title="移除"
                        onClick={() => toggleFolder(entry, entry.path)}
                      >
                        <X size={15} />
                      </button>
                    </div>
                    <div className="picked-option">
                      <span>包含子文件夹</span>
                      <button
                        type="button"
                        className={`switch ${entry.recursive ? 'is-on' : ''}`}
                        role="switch"
                        aria-checked={entry.recursive}
                        aria-label={`${entry.name} 包含子文件夹`}
                        onClick={() =>
                          setDraft((previous) =>
                            previous.map((item) =>
                              item.id === entry.id ? { ...item, recursive: !item.recursive } : item,
                            ),
                          )
                        }
                      >
                        <span />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
            {draft.length > 0 && (
              <div className="chosen-note">
                <Layers size={15} />
                保存后，这些文件夹里的照片和视频会按日期合在一起。
              </div>
            )}
          </aside>
        </div>

        <footer className="picker-foot">
          <div className="picker-foot-left">
            <span className="readonly-note">
              <ShieldCheck size={15} />
              只读浏览，不会改动云盘里的文件
            </span>
            {formError && (
              <span className="picker-error" role="alert">
                <CircleAlert size={14} />
                {formError}
              </span>
            )}
          </div>
          <div className="picker-actions">
            <button type="button" className="btn-ghost" onClick={onClose} disabled={saving}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={saving || (draft.length === 0 && sources.length === 0)}
              onClick={() => void save()}
            >
              {saving && <LoaderCircle size={15} className="spin" />}
              {saving ? '正在保存…' : draft.length === 0 && sources.length > 0 ? '清空并返回' : '保存并合并'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
