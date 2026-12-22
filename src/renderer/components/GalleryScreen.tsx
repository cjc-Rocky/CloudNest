import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  CalendarDays,
  Clapperboard,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  Images,
  Info,
  LoaderCircle,
  RefreshCw,
  Search,
  SearchX,
  X,
} from 'lucide-react';
import type { AuthStatus, LibrarySnapshot, MediaItem } from '../../shared/types';
import { calendarCountsFromGroups, parseDayKey } from '../../shared/calendar';
import { formatClock, formatCount, greetingFor, groupByDay } from '../../shared/media';
import { toggleSourceVisibility } from '../../shared/source-visibility';
import type { ToastKind, ViewFilter } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { DateJumpCalendar } from './DateJumpCalendar';
import { FolderPicker } from './FolderPicker';
import { Lightbox } from './Lightbox';
import { Sidebar } from './Sidebar';
import { SourceVisibilityPopover } from './SourceVisibilityPopover';
import { TimelineView } from './TimelineView';

interface GalleryScreenProps {
  auth: AuthStatus;
  library: LibrarySnapshot;
  onLogout: () => Promise<void>;
  onToast: (kind: ToastKind, title: string, detail?: string) => void;
}

const PAGE_SIZE = 180;

function ScanningEmpty() {
  return (
    <div className="scanning-empty">
      <div className="skeleton-grid" aria-hidden="true">
        {Array.from({ length: 12 }, (_, index) => (
          <span className="skeleton-tile" key={index} style={{ animationDelay: `${(index % 6) * 110}ms` }} />
        ))}
      </div>
      <p>
        <LoaderCircle size={16} className="spin" />
        正在把照片和视频排到同一条时间线上…
      </p>
    </div>
  );
}

function EmptyArt() {
  return (
    <div className="empty-art" aria-hidden="true">
      <div className="empty-frame empty-frame-back">
        <Clapperboard size={30} strokeWidth={1.5} />
      </div>
      <div className="empty-frame empty-frame-mid">
        <Images size={34} strokeWidth={1.5} />
      </div>
      <div className="empty-frame empty-frame-front">
        <FolderPlus size={38} strokeWidth={1.5} />
      </div>
      <span className="empty-spark spark-one" />
      <span className="empty-spark spark-two" />
      <span className="empty-spark spark-three" />
    </div>
  );
}

export function GalleryScreen({ auth, library, onLogout, onToast }: GalleryScreenProps) {
  const [filter, setFilter] = useState<ViewFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<string | null>(null);
  const [enabledSourceIds, setEnabledSourceIds] = useState<string[] | null>(null);
  const [query, setQuery] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [sourcePopoverOpen, setSourcePopoverOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [viewer, setViewer] = useState<{ ids: string[]; id: string } | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [visibleStartGroup, setVisibleStartGroup] = useState(0);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [pendingDay, setPendingDay] = useState<{ key: string; nonce: number } | null>(null);
  const [highlightDay, setHighlightDay] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const autoOpenedRef = useRef(false);

  const sources = library.sources;
  const sourcesKey = sources.map((source) => `${source.id}:${source.recursive}`).join('|');
  const favorites = useMemo(() => new Set(library.favorites), [library.favorites]);
  const itemById = useMemo(() => new Map(library.items.map((item) => [item.id, item])), [library.items]);

  useEffect(() => {
    if (sourceFilter && !sources.some((source) => source.id === sourceFilter)) setSourceFilter(null);
  }, [sources, sourceFilter]);

  useEffect(() => {
    setEnabledSourceIds((previous) => {
      if (previous === null) return previous;
      const allIds = sources.map((source) => source.id);
      const valid = previous.filter((id) => allIds.includes(id));
      if (valid.length === previous.length) return previous;
      return valid.length === allIds.length ? null : valid;
    });
  }, [sources]);

  useEffect(() => {
    if (viewer && !itemById.has(viewer.id)) setViewer(null);
  }, [itemById, viewer]);

  useEffect(() => {
    if (autoOpenedRef.current) return;
    if (sources.length > 0) {
      autoOpenedRef.current = true;
      return;
    }
    if (library.scan.status === 'scanning') return;
    autoOpenedRef.current = true;
    setPickerOpen(true);
  }, [sources.length, library.scan.status]);

  const filteredItems = useMemo(() => {
    let items = library.items;
    if (sourceFilter) {
      items = items.filter((item) => item.sourceId === sourceFilter);
    } else if (enabledSourceIds !== null) {
      const enabled = new Set(enabledSourceIds);
      items = items.filter((item) => enabled.has(item.sourceId));
    }
    if (filter === 'image' || filter === 'video') items = items.filter((item) => item.kind === filter);
    if (filter === 'favorite') items = items.filter((item) => favorites.has(item.id));
    const keyword = query.trim().toLowerCase();
    if (keyword) items = items.filter((item) => item.name.toLowerCase().includes(keyword));
    return items;
  }, [library.items, sourceFilter, enabledSourceIds, filter, favorites, query]);

  const groups = useMemo(() => groupByDay(filteredItems, new Date()), [filteredItems]);
  const orderedIds = useMemo(() => groups.flatMap((group) => group.entries.map((entry) => entry.item.id)), [groups]);
  const countsByDay = useMemo(() => calendarCountsFromGroups(groups), [groups]);
  const initialCalendarMonth = useMemo(() => {
    const firstDatedGroup = groups.find((group) => parseDayKey(group.key) !== null);
    const parsed = firstDatedGroup ? parseDayKey(firstDatedGroup.key) : null;
    const now = new Date();
    return parsed ? { year: parsed.year, month: parsed.month } : { year: now.getFullYear(), month: now.getMonth() + 1 };
  }, [groups]);

  const visibleGroups = useMemo(() => {
    let remaining = visibleCount - groups.slice(0, visibleStartGroup).reduce((total, group) => total + group.entries.length, 0);
    const output: typeof groups = [];
    for (const group of groups.slice(visibleStartGroup)) {
      if (remaining <= 0) break;
      const entries = group.entries.slice(0, remaining);
      if (entries.length === 0) continue;
      output.push({ ...group, entries });
      remaining -= entries.length;
    }
    return output;
  }, [groups, visibleCount, visibleStartGroup]);

  const activeSource = sourceFilter ? sources.find((source) => source.id === sourceFilter) ?? null : null;
  const enabledCount = enabledSourceIds === null ? sources.length : enabledSourceIds.length;
  const keyword = query.trim();
  let title = '全部时光';
  if (keyword) title = `“${keyword}”`;
  else if (activeSource) title = activeSource.name;
  else if (filter === 'image') title = '照片';
  else if (filter === 'video') title = '视频';
  else if (filter === 'favorite') title = '我的收藏';

  let meta = '';
  if (keyword) meta = `找到 ${formatCount(filteredItems.length)} 个瞬间`;
  else if (activeSource) meta = `${formatCount(filteredItems.length)} 个瞬间 · ${activeSource.path}`;
  else if (filter === 'all') {
    if (enabledSourceIds !== null) {
      meta =
        enabledCount === 0
          ? '所有文件夹都已关闭 · 在右上角「文件夹」重新开启'
          : `共 ${formatCount(filteredItems.length)} 个瞬间 · 已开启 ${enabledCount}/${sources.length} 个文件夹`;
    } else {
      meta = `共 ${formatCount(library.items.length)} 个瞬间 · 来自 ${sources.length} 个文件夹`;
    }
  }
  else if (filter === 'image') meta = `共 ${formatCount(filteredItems.length)} 张照片 · 留住生活的每一面`;
  else if (filter === 'video') meta = `共 ${formatCount(filteredItems.length)} 段视频 · 重温会动的时光`;
  else meta = `${formatCount(filteredItems.length)} 个收藏 · 喜欢的瞬间留在这里`;

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    setVisibleStartGroup(0);
    setPendingDay(null);
    setHighlightDay(null);
    setCalendarOpen(false);
    scrollRef.current?.scrollTo({ top: 0 });
  }, [filter, sourceFilter, enabledSourceIds, query, sourcesKey]);

  useEffect(() => {
    if (!pendingDay) return;
    const root = scrollRef.current;
    if (!root) return;
    const section = root.querySelector<HTMLElement>(`section[data-day-key="${pendingDay.key}"]`);
    if (!section) return;
    const key = pendingDay.key;
    const frame = requestAnimationFrame(() => {
      section.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setHighlightDay(key);
      setPendingDay(null);
      window.setTimeout(() => setHighlightDay((current) => (current === key ? null : current)), 2100);
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingDay, visibleGroups]);

  useEffect(() => {
    if (visibleStartGroup > 0 && visibleStartGroup >= groups.length) {
      setVisibleStartGroup(0);
      setVisibleCount(PAGE_SIZE);
      setPendingDay(null);
    }
  }, [groups.length, visibleStartGroup]);

  useEffect(() => {
    if (visibleCount >= orderedIds.length) return;
    const root = scrollRef.current;
    const target = sentinelRef.current;
    if (!root || !target) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((value) => Math.min(orderedIds.length, value + PAGE_SIZE));
        }
      },
      { root, rootMargin: '700px 0px' },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [visibleCount, orderedIds.length, groups]);

  useEffect(() => {
    if (viewer) return;
    const onKey = (event: KeyboardEvent) => {
      if (pickerOpen || confirmLogout || calendarOpen || sourcePopoverOpen) return;
      const target = event.target as HTMLElement | null;
      const editing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
      if (event.key === '/' && !editing) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [viewer, pickerOpen, confirmLogout, calendarOpen, sourcePopoverOpen]);

  const selectFilter = (next: ViewFilter) => {
    setFilter(next);
    setSourceFilter(null);
    setQuery('');
  };

  const selectSource = (id: string) => {
    setFilter('all');
    setSourceFilter(id);
    setQuery('');
    if (enabledSourceIds !== null && !enabledSourceIds.includes(id)) {
      setEnabledSourceIds(
        toggleSourceVisibility(enabledSourceIds, sources.map((source) => source.id), id, true),
      );
    }
  };

  const closeCalendar = useCallback(() => setCalendarOpen(false), []);
  const closeSourcePopover = useCallback(() => setSourcePopoverOpen(false), []);

  const toggleSource = (id: string, visible: boolean) => {
    // Turning a folder on/off is a view-wide action, so leave a single-folder
    // shortcut view and let the switches drive what is shown.
    setSourceFilter(null);
    setEnabledSourceIds((previous) =>
      toggleSourceVisibility(previous, sources.map((source) => source.id), id, visible),
    );
  };

  const jumpToDay = (key: string) => {
    const groupIndex = groups.findIndex((group) => group.key === key);
    if (groupIndex < 0) return;
    let end = 0;
    for (let index = 0; index <= groupIndex; index += 1) end += groups[index].entries.length;
    setCalendarOpen(false);
    const alreadyVisible = groupIndex >= visibleStartGroup && end <= visibleCount;
    if (!alreadyVisible) {
      // Only keep the target day and its neighbours in the DOM for a far jump;
      // otherwise an old date could require rendering thousands of tiles at once.
      setVisibleStartGroup(Math.max(0, groupIndex - 2));
      setVisibleCount(Math.max(PAGE_SIZE, end));
    }
    setPendingDay({ key, nonce: Date.now() });
  };

  const rewindToLatest = () => {
    setVisibleStartGroup(0);
    setVisibleCount(PAGE_SIZE);
    setPendingDay(null);
    setHighlightDay(null);
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const toggleFavorite = useCallback(
    async (id: string) => {
      try {
        await window.cloudnest.library.toggleFavorite(id);
      } catch {
        onToast('error', '收藏没有保存成功', '请稍后再试一次');
      }
    },
    [onToast],
  );

  const handleRefresh = async () => {
    if (library.scan.status === 'scanning') return;
    try {
      const result = await window.cloudnest.library.refresh();
      if (!result.ok) onToast('error', '这次更新没有开始', result.error);
      else if (!result.value.started && result.value.message) onToast('info', '暂时不用更新', result.value.message);
    } catch {
      onToast('error', '这次更新没有开始', '请稍后再试一次');
    }
  };

  const openViewer = (id: string) => setViewer({ ids: orderedIds, id });
  const navigateViewer = useCallback((id: string) => setViewer((previous) => (previous ? { ...previous, id } : previous)), []);
  const viewerItems = useMemo(() => {
    if (!viewer) return [];
    return viewer.ids.map((id) => itemById.get(id)).filter((item): item is MediaItem => Boolean(item));
  }, [viewer, itemById]);
  const closeViewer = useCallback(() => setViewer(null), []);

  const clearScope = () => {
    setFilter('all');
    setSourceFilter(null);
    setEnabledSourceIds(null);
    setQuery('');
  };

  const scanning = library.scan.status === 'scanning';
  const scanProgress =
    library.scan.sourcesTotal > 0
      ? Math.max(5, Math.round((library.scan.sourcesDone / library.scan.sourcesTotal) * 100))
      : 5;
  const refreshTitle = library.lastScanAt
    ? `上次整理：${formatClock(library.lastScanAt)}`
    : '从云盘整理最新内容';

  const renderBody = () => {
    if (sources.length === 0) {
      return (
        <div className="empty-hero">
          <EmptyArt />
          <div className="empty-hero-text">
            <span className="empty-kicker">从这里开始</span>
            <h2>先选几个文件夹，把回忆放在一起</h2>
            <p>
              选中的文件夹会合并成一条按日期排列的时间线，照片和视频不再分家。
              <br />
              之后还可以随时增减文件夹。
            </p>
            <div className="empty-hero-actions">
              <button type="button" className="btn-primary btn-large" onClick={() => setPickerOpen(true)}>
                <FolderPlus size={17} /> 选择文件夹
              </button>
              <span>
                <Info size={14} /> 只读访问，不会改动云盘里的内容
              </span>
            </div>
          </div>
        </div>
      );
    }
    if (library.items.length === 0) {
      if (scanning || library.scan.status === 'idle') return <ScanningEmpty />;
      if (library.scan.status === 'error') {
        return (
          <div className="empty-state">
            <span className="empty-state-icon empty-state-warn">
              <AlertTriangle size={30} strokeWidth={1.6} />
            </span>
            <h2>这次没能读取文件夹</h2>
            <p>{library.scan.message ?? '请检查网络后重试，云盘里的文件不会受到影响。'}</p>
            <div className="empty-state-actions">
              <button type="button" className="btn-primary" onClick={() => void handleRefresh()}>
                <RefreshCw size={16} /> 再试一次
              </button>
              <button type="button" className="btn-ghost" onClick={() => setPickerOpen(true)}>
                更换文件夹
              </button>
            </div>
          </div>
        );
      }
      return (
        <div className="empty-state">
          <span className="empty-state-icon">
            <FolderSearch size={32} strokeWidth={1.5} />
          </span>
          <h2>这些文件夹里还没有照片或视频</h2>
          <p>
            确认文件夹中包含 JPG、PNG、HEIC、GIF、LIVP、MP4、MOV 等常见格式，
            <br />
            或者换几个文件夹再看看。
          </p>
          <div className="empty-state-actions">
            <button type="button" className="btn-primary" onClick={() => setPickerOpen(true)}>
              <FolderPlus size={16} /> 更换文件夹
            </button>
            <button type="button" className="btn-ghost" onClick={() => void handleRefresh()}>
              <RefreshCw size={15} /> 重新整理
            </button>
          </div>
        </div>
      );
    }
    if (filteredItems.length === 0) {
      const allFoldersOff = !sourceFilter && enabledSourceIds !== null && enabledSourceIds.length === 0 && sources.length > 0;
      const isSearch = Boolean(keyword) && !allFoldersOff;
      return (
        <div className="empty-state">
          <span className="empty-state-icon">
            <SearchX size={32} strokeWidth={1.5} />
          </span>
          <h2>{allFoldersOff ? '所有文件夹都已关闭' : isSearch ? '没有找到符合条件的瞬间' : '这里还没有内容'}</h2>
          <p>
            {allFoldersOff
              ? '在右上角的「文件夹」里开启至少一个文件夹，或者点下面的按钮全部开启。'
              : isSearch
              ? '换个关键词，或者清除筛选后再看看。'
              : filter === 'favorite'
                ? '在照片或视频右上角点一下爱心，就能把喜欢的瞬间收在这里。'
                : filter === 'video'
                  ? '当前文件夹里还没有找到视频。'
                  : '当前文件夹里还没有找到照片。'}
          </p>
          <div className="empty-state-actions">
            {allFoldersOff && (
              <button type="button" className="btn-primary" onClick={() => setEnabledSourceIds(null)}>
                全部开启
              </button>
            )}
            {isSearch && (
              <button type="button" className="btn-primary" onClick={() => setQuery('')}>
                清除搜索
              </button>
            )}
            {!allFoldersOff && (
              <button type="button" className={isSearch ? 'btn-ghost' : 'btn-primary'} onClick={clearScope}>
                查看全部时光
              </button>
            )}
          </div>
        </div>
      );
    }
    return (
      <>
        <TimelineView
          groups={visibleGroups}
          favoriteSet={favorites}
          thumbRev={library.thumbRev}
          highlightKey={highlightDay}
          onOpen={openViewer}
          onToggleFavorite={(id) => void toggleFavorite(id)}
        />
        {visibleCount < orderedIds.length && (
          <div className="timeline-sentinel" ref={sentinelRef}>
            <LoaderCircle size={17} className="spin" /> 正在展开更多回忆…
          </div>
        )}
        <footer className="timeline-end">
          <span />
          已经看到这里了，共 {formatCount(filteredItems.length)} 个瞬间
          <span />
        </footer>
      </>
    );
  };

  return (
    <div className="gallery-layout">
      <Sidebar
        auth={auth}
        library={library}
        filter={filter}
        sourceFilter={sourceFilter}
        onSelectFilter={selectFilter}
        onSelectSource={selectSource}
        onManageFolders={() => setPickerOpen(true)}
        onLogout={() => setConfirmLogout(true)}
      />

      <main className="gallery-main">
        <header className="page-heading">
          <div className="page-heading-text">
            <div className="page-kicker">
              {greetingFor(new Date())}
              <span>·</span>
              {activeSource
                ? '只在看这个文件夹'
                : enabledSourceIds !== null
                  ? enabledCount === 0
                    ? '全部文件夹都已关闭'
                    : `已开启 ${enabledCount}/${sources.length} 个文件夹`
                  : keyword
                    ? '正在查找回忆'
                    : '你的云端回忆'}
            </div>
            <h1 title={title}>{title}</h1>
            <p title={meta}>{meta}</p>
          </div>
          <div className="page-actions">
            <label className="search-box">
              <Search size={17} />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    if (query) setQuery('');
                    else event.currentTarget.blur();
                  }
                }}
                placeholder="搜索文件名"
                aria-label="搜索文件名"
                spellCheck={false}
              />
              {query ? (
                <button type="button" className="search-clear" onClick={() => setQuery('')} aria-label="清除搜索">
                  <X size={14} />
                </button>
              ) : (
                <kbd className="search-kbd">/</kbd>
              )}
            </label>
            {visibleStartGroup > 0 && (
              <button type="button" className="btn-soft timeline-rewind" onClick={rewindToLatest}>
                <ArrowUp size={14} />
                <span>回到最新</span>
              </button>
            )}
            <div className="calendar-anchor">
              <button
                type="button"
                className={`btn-soft calendar-button ${calendarOpen ? 'is-active' : ''}`}
                onClick={() => {
                  setSourcePopoverOpen(false);
                  setCalendarOpen((open) => !open);
                }}
                aria-haspopup="dialog"
                aria-expanded={calendarOpen}
                title="按日期定位"
              >
                <CalendarDays size={16} />
                <span>日历</span>
              </button>
              {calendarOpen && (
                <DateJumpCalendar
                  countsByDay={countsByDay}
                  initialMonth={initialCalendarMonth}
                  onSelect={jumpToDay}
                  onClose={closeCalendar}
                />
              )}
            </div>
            <div className="view-sources-anchor">
              <button
                type="button"
                className={`btn-soft calendar-button view-sources-button ${sourcePopoverOpen ? 'is-active' : ''}`}
                onClick={() => {
                  setCalendarOpen(false);
                  setSourcePopoverOpen((open) => !open);
                }}
                aria-haspopup="dialog"
                aria-expanded={sourcePopoverOpen}
                title="选择在全部时光中显示哪些文件夹"
                disabled={sources.length === 0}
              >
                <FolderOpen size={16} />
                <span>文件夹</span>
                {enabledSourceIds !== null && sources.length > 0 && (
                  <span className="view-sources-count">
                    {enabledCount}/{sources.length}
                  </span>
                )}
              </button>
              {sourcePopoverOpen && sources.length > 0 && (
                <SourceVisibilityPopover
                  sources={sources}
                  items={library.items}
                  enabledIds={enabledSourceIds}
                  onToggle={toggleSource}
                  onEnableAll={() => setEnabledSourceIds(null)}
                  onClose={closeSourcePopover}
                />
              )}
            </div>
            <button
              type="button"
              className="btn-soft refresh-button"
              onClick={() => void handleRefresh()}
              disabled={scanning || sources.length === 0}
              title={refreshTitle}
            >
              <RefreshCw size={16} className={scanning ? 'spin' : ''} />
              <span>{scanning ? '整理中' : '更新'}</span>
            </button>
            <button type="button" className="btn-primary folder-button" onClick={() => setPickerOpen(true)}>
              <FolderPlus size={16} />
              <span>选择文件夹</span>
            </button>
          </div>
        </header>

        {scanning && (
          <div className="scan-banner" role="status">
            <LoaderCircle size={17} className="spin" />
            <div className="scan-banner-text">
              <strong>正在整理「{library.scan.currentSource ?? '你的文件夹'}」</strong>
              <span>
                已找到 {formatCount(library.scan.filesFound)} 个瞬间 · {library.scan.sourcesDone}/{library.scan.sourcesTotal} 个文件夹已完成
              </span>
            </div>
            <div className="scan-banner-bar">
              <span style={{ width: `${scanProgress}%` }} />
            </div>
          </div>
        )}
        {!scanning && library.scan.status === 'error' && sources.length > 0 && library.items.length > 0 && (
          <div className="scan-banner scan-banner-error" role="status">
            <AlertTriangle size={17} />
            <div className="scan-banner-text">
              <strong>部分内容没有更新</strong>
              <span>{library.scan.message ?? '正在显示上次整理的内容。'}</span>
            </div>
            <button type="button" className="scan-retry" onClick={() => void handleRefresh()}>
              重试
            </button>
          </div>
        )}

        <div className="gallery-scroll" ref={scrollRef}>
          <div className="gallery-content">{renderBody()}</div>
        </div>
      </main>

      {pickerOpen && (
        <FolderPicker
          sources={sources}
          onClose={() => setPickerOpen(false)}
          onSaved={() => {
            setPickerOpen(false);
            setFilter('all');
            setSourceFilter(null);
            setEnabledSourceIds(null);
            setQuery('');
            setViewer(null);
            setSourcePopoverOpen(false);
          }}
        />
      )}
      {confirmLogout && (
        <ConfirmDialog
          title="要退出当前账号吗？"
          description="退出后会清除这台电脑上的登录授权、相册索引和缩略图缓存。云盘里的照片、视频和文件夹不会受到任何影响。"
          confirmLabel="退出并清除本机数据"
          busyLabel="正在退出…"
          onCancel={() => setConfirmLogout(false)}
          onConfirm={onLogout}
        />
      )}
      {viewer && viewerItems.length > 0 && (
        <Lightbox
          items={viewerItems}
          currentId={viewer.id}
          sources={sources}
          favorites={favorites}
          thumbRev={library.thumbRev}
          onClose={closeViewer}
          onNavigate={navigateViewer}
          onToggleFavorite={(id) => void toggleFavorite(id)}
          onToast={onToast}
        />
      )}
    </div>
  );
}
