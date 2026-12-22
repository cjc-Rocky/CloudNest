import { useEffect, useState } from 'react';
import { Clapperboard, Heart, Image as ImageIcon } from 'lucide-react';
import type { MediaItem } from '../../shared/types';
import { formatClock, isLivePhoto, resolveTimelineTime } from '../../shared/media';

interface MediaTileProps {
  item: MediaItem;
  favorite: boolean;
  thumbRev: number;
  onOpen: (id: string) => void;
  onToggleFavorite: (id: string) => void;
}

const PLACEHOLDERS: [string, string][] = [
  ['#E7DDD0', '#CABCA8'],
  ['#DCE6DF', '#ACC7BC'],
  ['#E6DED1', '#D2BFA6'],
  ['#DCE2E9', '#B5C3D0'],
  ['#EADCCF', '#D8AE98'],
  ['#E0E5D4', '#BFCCA9'],
];

function placeholderFor(id: string): [string, string] {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  return PLACEHOLDERS[hash % PLACEHOLDERS.length];
}

export function MediaTile({ item, favorite, thumbRev, onOpen, onToggleFavorite }: MediaTileProps) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [item.id, thumbRev]);

  const [from, to] = placeholderFor(item.id);
  const resolved = resolveTimelineTime(item);
  const livePhoto = isLivePhoto(item.name);
  const showTime = item.kind === 'video' || resolved.origin !== 'filename';
  const clock = resolved.origin === 'filename' ? '' : formatClock(resolved.at);

  return (
    <article className={`tile ${favorite ? 'is-favorite' : ''}`}>
      <button
        type="button"
        className="tile-main"
        onClick={() => onOpen(item.id)}
        aria-label={`打开${livePhoto ? '实况照片' : item.kind === 'video' ? '视频' : '照片'} ${item.name}`}
      >
        <span className="tile-backdrop" style={{ background: `linear-gradient(145deg, ${from}, ${to})` }}>
          {!loaded && !failed && <span className="tile-shimmer" />}
          {failed && (
            <span className="tile-placeholder">
              {item.kind === 'video' ? <Clapperboard size={30} strokeWidth={1.5} /> : <ImageIcon size={30} strokeWidth={1.5} />}
              <span>{item.ext ? item.ext.toUpperCase() : '媒体'}</span>
            </span>
          )}
        </span>
        {!failed && (
          <img
            className={`tile-image ${loaded ? 'is-loaded' : ''}`}
            src={`cloudnest://thumb/${encodeURIComponent(item.id)}?v=${thumbRev}`}
            alt=""
            draggable={false}
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
          />
        )}
        {livePhoto && (
          <span className={`tile-live-badge ${loaded ? 'is-ready' : ''}`}>
            <span className="tile-live-mark" aria-hidden="true" />
            LIVE
          </span>
        )}
        {item.kind === 'video' && (
          <span className="tile-video-label">
            <Clapperboard size={12} />
            视频
          </span>
        )}
        <span className="tile-hover-shade" />
        <span className="tile-caption">
          <span className="tile-name">{item.name}</span>
          {item.kind === 'image' && showTime && clock && <span className="tile-clock">{clock}</span>}
        </span>
      </button>
      <button
        type="button"
        className={`tile-fav ${favorite ? 'is-on' : ''}`}
        title={favorite ? '取消收藏' : '收藏'}
        aria-label={favorite ? '取消收藏' : '收藏'}
        aria-pressed={favorite}
        onClick={() => onToggleFavorite(item.id)}
      >
        <Heart size={17} fill={favorite ? 'currentColor' : 'none'} strokeWidth={2.2} />
      </button>
    </article>
  );
}
