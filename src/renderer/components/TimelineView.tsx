import { CalendarX } from 'lucide-react';
import type { TimelineGroup } from '../../shared/media';
import { MediaTile } from './MediaTile';

interface TimelineViewProps {
  groups: TimelineGroup[];
  favoriteSet: Set<string>;
  thumbRev: number;
  highlightKey: string | null;
  onOpen: (id: string) => void;
  onToggleFavorite: (id: string) => void;
}

function headingLabel(group: TimelineGroup, currentYear: number): string {
  if (group.relation) return group.relation;
  if (group.key === 'unknown') return '日期未知';
  return group.year === currentYear
    ? `${group.month}月${group.day}日 ${group.weekday}`
    : `${group.year}年${group.month}月${group.day}日 ${group.weekday}`;
}

export function TimelineView({
  groups,
  favoriteSet,
  thumbRev,
  highlightKey,
  onOpen,
  onToggleFavorite,
}: TimelineViewProps) {
  const currentYear = new Date().getFullYear();
  return (
    <div className="timeline">
      {groups.map((group) => {
        const label = headingLabel(group, currentYear);
        return (
          <section
            className={`day-group ${group.key === highlightKey ? 'is-jump-target' : ''}`}
            key={group.key}
            data-day-key={group.key}
            aria-label={group.key === 'unknown' ? '日期未知' : `${group.year}年${group.month}月${group.day}日`}
          >
            <header className="day-heading">
              {group.key === 'unknown' ? (
                <h2 className="day-label day-label-unknown">
                  <CalendarX size={17} strokeWidth={1.8} />
                  日期未知
                </h2>
              ) : (
                <h2 className="day-label">{label}</h2>
              )}
              <span className="day-count">{group.entries.length} 个瞬间</span>
            </header>
            <div className="media-grid">
              {group.entries.map(({ item }) => (
                <MediaTile
                  key={item.id}
                  item={item}
                  favorite={favoriteSet.has(item.id)}
                  thumbRev={thumbRev}
                  onOpen={onOpen}
                  onToggleFavorite={onToggleFavorite}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
