import { Clapperboard, FolderCog, Heart, Images, Plus, Settings, ShieldCheck } from 'lucide-react';
import type { AuthStatus, LibrarySnapshot } from '../../shared/types';
import { formatBytes, formatCount } from '../../shared/media';
import type { ViewFilter } from '../types';

interface SidebarProps {
  auth: AuthStatus;
  library: LibrarySnapshot;
  filter: ViewFilter;
  sourceFilter: string | null;
  onSelectFilter: (filter: ViewFilter) => void;
  onSelectSource: (id: string) => void;
  onManageFolders: () => void;
  onOpenSettings: () => void;
}

function maskInitials(masked: string | null): string {
  if (!masked) return '映';
  const digits = masked.replace(/\D/g, '');
  if (digits.length >= 4) return digits.slice(-2);
  return masked.slice(0, 1);
}

export function Sidebar({
  auth,
  library,
  filter,
  sourceFilter,
  onSelectFilter,
  onSelectSource,
  onManageFolders,
  onOpenSettings,
}: SidebarProps) {
  const favoriteSet = new Set(library.favorites);
  const counts = {
    all: library.items.length,
    image: library.items.filter((item) => item.kind === 'image').length,
    video: library.items.filter((item) => item.kind === 'video').length,
    favorite: library.items.filter((item) => favoriteSet.has(item.id)).length,
  };
  const sourceCounts = new Map<string, number>();
  for (const item of library.items) sourceCounts.set(item.sourceId, (sourceCounts.get(item.sourceId) ?? 0) + 1);
  const quota = auth.quota;
  const usedPercent = quota && quota.totalBytes > 0 ? Math.min(100, (quota.usedBytes / quota.totalBytes) * 100) : 0;

  const navItems: { id: ViewFilter; label: string; icon: typeof Images; count: number }[] = [
    { id: 'all', label: '全部时光', icon: Images, count: counts.all },
    { id: 'image', label: '照片', icon: Images, count: counts.image },
    { id: 'video', label: '视频', icon: Clapperboard, count: counts.video },
    { id: 'favorite', label: '收藏', icon: Heart, count: counts.favorite },
  ];

  return (
    <aside className="sidebar">
      <div className="sidebar-scroll">
        <div className="account-card">
          <div className="account-main">
            <div className="account-avatar">{maskInitials(auth.accountMasked)}</div>
            <div className="account-text">
              <div className="account-phone">{auth.accountMasked ?? '已登录'}</div>
              <div className="account-status">
                <span className="online-dot" />
                个人云 · 已授权
              </div>
            </div>
          </div>
          <div className="quota-block">
            <div className="quota-line">
              <span>云盘空间</span>
              <span>
                {quota ? `${formatBytes(quota.usedBytes)} / ${formatBytes(quota.totalBytes)}` : '连接正常'}
              </span>
            </div>
            <div className="quota-track">
              <div className="quota-fill" style={{ width: `${Math.max(usedPercent, quota ? 2 : 0)}%` }} />
            </div>
          </div>
        </div>

        <nav className="side-nav" aria-label="媒体类型">
          <div className="side-label">浏览</div>
          {navItems.map(({ id, label, icon: Icon, count }) => {
            const active = !sourceFilter && filter === id;
            return (
              <button
                key={id}
                type="button"
                className={`nav-item ${active ? 'is-active' : ''}`}
                onClick={() => onSelectFilter(id)}
                aria-current={active ? 'page' : undefined}
              >
                <Icon size={18} strokeWidth={2.1} />
                <span>{label}</span>
                {count > 0 && <span className="nav-count">{formatCount(count)}</span>}
              </button>
            );
              })}
            </nav>

        <div className="side-folders">
          <div className="side-label side-label-row">
            <span>一起看的文件夹</span>
            <button type="button" className="side-add" onClick={onManageFolders} title="管理文件夹">
              <Plus size={16} />
            </button>
          </div>
          {library.sources.length === 0 ? (
            <button type="button" className="source-empty" onClick={onManageFolders}>
              <FolderCog size={19} />
              <span>
                还没有选择文件夹
                <small>点这里添加</small>
              </span>
            </button>
          ) : (
            <div className="source-list">
              {library.sources.map((source) => {
                const active = sourceFilter === source.id;
                return (
                  <button
                    key={source.id}
                    type="button"
                    className={`source-item ${active ? 'is-active' : ''}`}
                    onClick={() => onSelectSource(source.id)}
                    title={source.path}
                  >
                    <span className="source-dot" style={{ background: source.color }} />
                    <span className="source-name">{source.name}</span>
                    <span className="source-count">{formatCount(sourceCounts.get(source.id) ?? 0)}</span>
                  </button>
                );
              })}
              <button type="button" className="source-manage" onClick={onManageFolders}>
                <FolderCog size={14} />
                管理文件夹
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="sidebar-bottom">
        <button
          type="button"
          className="settings-button"
          onClick={onOpenSettings}
          aria-haspopup="dialog"
          title="打开设置"
        >
          <Settings size={16} />
          <span>设置</span>
        </button>
        <div className="sidebar-foot">
          <ShieldCheck size={16} />
          <p>
            只读访问 · 在本机整理
            <br />
            <span>授权凭据已在本机加密保存</span>
          </p>
        </div>
      </div>
    </aside>
  );
}
