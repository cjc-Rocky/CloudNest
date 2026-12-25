import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Download,
  Film,
  Heart,
  ImageOff,
  LoaderCircle,
  MonitorPlay,
  Play,
  X,
} from 'lucide-react';
import type { MediaItem, SourceFolder } from '../../shared/types';
import { formatBytes, formatFullDate, isLivePhoto, isNativelyDisplayableImage, resolveTimelineTime } from '../../shared/media';
import { IDENTITY_ZOOM, panFromDrag, wheelZoomFactor, zoomAroundPoint, type ImageZoomState } from '../../shared/zoom';
import type { ToastKind } from '../types';

interface LightboxProps {
  items: MediaItem[];
  currentId: string;
  sources: SourceFolder[];
  favorites: Set<string>;
  thumbRev: number;
  onClose: () => void;
  onNavigate: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  onToast: (kind: ToastKind, title: string, detail?: string) => void;
}

interface ViewerContentProps {
  item: MediaItem;
  sources: SourceFolder[];
  favorite: boolean;
  thumbRev: number;
  onClose: () => void;
  onToggleFavorite: () => void;
  onToast: LightboxProps['onToast'];
}

function ViewerContent({
  item,
  sources,
  favorite,
  thumbRev,
  onClose,
  onToggleFavorite,
  onToast,
}: ViewerContentProps) {
  const originalSrc = `cloudnest://original/${encodeURIComponent(item.id)}`;
  const previewSrc = `cloudnest://preview/${encodeURIComponent(item.id)}?v=${thumbRev}`;
  const liveVideoSrc = `cloudnest://live-video/${encodeURIComponent(item.id)}`;
  const nativeImage = item.kind === 'image' && isNativelyDisplayableImage(item.name);
  const livePhoto = item.kind === 'image' && isLivePhoto(item.name);
  const [imageSrc, setImageSrc] = useState(nativeImage ? originalSrc : previewSrc);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [usingPreview, setUsingPreview] = useState(!nativeImage);
  const [videoReady, setVideoReady] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [livePlaying, setLivePlaying] = useState(livePhoto);
  const [liveVideoReady, setLiveVideoReady] = useState(false);
  const [liveVideoFailed, setLiveVideoFailed] = useState(false);
  const [liveReplayKey, setLiveReplayKey] = useState(0);
  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const livePauseRetries = useRef(0);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [externalBusy, setExternalBusy] = useState(false);
  const [zoom, setZoom] = useState<ImageZoomState>(IDENTITY_ZOOM);
  const zoomRef = useRef<ImageZoomState>(IDENTITY_ZOOM);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; state: ImageZoomState } | null>(null);
  const [dragging, setDragging] = useState(false);
  const showLiveVideo = livePhoto && livePlaying && !liveVideoFailed;
  const zoomAllowed = item.kind === 'image' && imageLoaded && !imageFailed && !showLiveVideo;

  const source = sources.find((entry) => entry.id === item.sourceId);
  const trail = source
    ? item.folderName && item.folderName !== source.name
      ? `${source.name} / ${item.folderName}`
      : source.name
    : item.folderName;
  const resolved = resolveTimelineTime(item);
  const meta = `${formatFullDate(resolved.at)} · ${trail || '我的文件'}`;
  const canOpenExternally = item.kind === 'video' || !nativeImage;

  const applyZoom = (next: ImageZoomState) => {
    zoomRef.current = next;
    setZoom(next);
  };

  const resetZoom = () => {
    if (zoomRef.current.scale !== 1 || zoomRef.current.x !== 0 || zoomRef.current.y !== 0) {
      applyZoom(IDENTITY_ZOOM);
    }
  };

  // A Live Photo's motion always plays at fit size. When the motion ends (or fails)
  // the static image takes over and immediately becomes zoomable.
  useEffect(() => {
    if (showLiveVideo) resetZoom();
  }, [showLiveVideo]);

  useEffect(() => {
    if (!zoomAllowed) return;
    const stage = stageRef.current;
    const image = imageRef.current;
    if (!stage || !image) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const factor = wheelZoomFactor(event.deltaY, event.deltaMode);
      if (factor === 1) return;
      const current = zoomRef.current;
      const stageRect = stage.getBoundingClientRect();
      const next = zoomAroundPoint(
        current,
        current.scale * factor,
        event.clientX - stageRect.left,
        event.clientY - stageRect.top,
        image.offsetLeft + image.offsetWidth / 2,
        image.offsetTop + image.offsetHeight / 2,
        image.offsetWidth,
        image.offsetHeight,
        stage.clientWidth,
        stage.clientHeight,
      );
      if (next.scale !== current.scale || next.x !== current.x || next.y !== current.y) applyZoom(next);
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, [zoomAllowed, imageSrc]);

  useEffect(() => {
    if (!livePhoto || !livePlaying) return;
    const element = liveVideoRef.current;
    if (!element) return;
    element.muted = true;
    livePauseRetries.current = 0;
    const start = () => {
      const started = element.play();
      if (!started) return;
      void started.catch((error: unknown) => {
        // A play() interrupted by unmount/replay navigation is not a decode failure.
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setLiveVideoFailed(true);
        setLivePlaying(false);
        setLiveVideoReady(false);
      });
    };
    // Wait for the custom-protocol video to be playable; calling play() on a brand-new
    // <video> before its first range response can reject and incorrectly hide the motion.
    if (element.readyState >= 2) {
      start();
      return;
    }
    element.addEventListener('canplay', start, { once: true });
    return () => element.removeEventListener('canplay', start);
  }, [livePhoto, livePlaying, liveReplayKey]);

  const handlePanStart = (event: ReactPointerEvent<HTMLImageElement>) => {
    if (!zoomAllowed || event.button !== 0 || zoomRef.current.scale <= 1) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a convenience; panning still works without it (and
      // with synthetic pointer events that are not active native pointers).
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      state: zoomRef.current,
    };
    setDragging(true);
  };

  const handlePanMove = (event: ReactPointerEvent<HTMLImageElement>) => {
    const drag = dragRef.current;
    const stage = stageRef.current;
    const image = imageRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !stage || !image) return;
    applyZoom(
      panFromDrag(
        drag.state,
        event.clientX - drag.startX,
        event.clientY - drag.startY,
        image.offsetWidth,
        image.offsetHeight,
        stage.clientWidth,
        stage.clientHeight,
      ),
    );
  };

  const handlePanEnd = (event: ReactPointerEvent<HTMLImageElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Synthetic pointer events may not have an active capture.
      }
    }
  };

  const handleImageError = () => {
    resetZoom();
    dragRef.current = null;
    setDragging(false);
    if (imageSrc === originalSrc && !usingPreview) {
      setImageSrc(previewSrc);
      setUsingPreview(true);
      setImageLoaded(false);
      return;
    }
    setImageFailed(true);
    setImageLoaded(false);
  };

  const handleDownload = async () => {
    if (downloadBusy) return;
    setDownloadBusy(true);
    try {
      const result = await window.cloudnest.media.download(item.id);
      if (!result.ok) onToast('error', '没有保存成功', result.error);
    } catch {
      onToast('error', '没有保存成功', '请稍后再试一次');
    } finally {
      setDownloadBusy(false);
    }
  };

  const handleExternal = async () => {
    if (externalBusy) return;
    setExternalBusy(true);
    try {
      const result = await window.cloudnest.media.openExternally(item.id);
      if (!result.ok) onToast('error', '没能用系统应用打开', result.error);
      else if (!result.value.started) onToast('error', '没能用系统应用打开', '这个文件已经不在相册里了');
    } catch {
      onToast('error', '没能用系统应用打开', '请稍后再试一次');
    } finally {
      setExternalBusy(false);
    }
  };

  const showImageSpinner = livePhoto
    ? livePlaying
      ? !liveVideoReady && !liveVideoFailed
      : !imageLoaded && !imageFailed
    : !imageLoaded && !imageFailed;

  return (
    <>
      <header className="viewer-top">
        <div className="viewer-heading">
          <button type="button" className="viewer-round viewer-close" onClick={onClose} aria-label="返回相册" title="返回相册（Esc）">
            <X size={20} />
          </button>
          <div className="viewer-heading-text">
            <h2>{item.name}</h2>
            <p>{meta}</p>
          </div>
        </div>
        <div className="viewer-actions">
          <button
            type="button"
            className={`viewer-round ${favorite ? 'is-favorite' : ''}`}
            onClick={onToggleFavorite}
            title={favorite ? '取消收藏' : '收藏'}
            aria-label={favorite ? '取消收藏' : '收藏'}
            aria-pressed={favorite}
          >
            <Heart size={19} fill={favorite ? 'currentColor' : 'none'} />
          </button>
          <button
            type="button"
            className="viewer-round"
            onClick={() => void handleDownload()}
            title="保存原文件"
            aria-label="保存原文件"
            disabled={downloadBusy}
          >
            {downloadBusy ? <LoaderCircle size={19} className="spin" /> : <Download size={19} />}
          </button>
          {canOpenExternally && (
            <button
              type="button"
              className="viewer-round"
              onClick={() => void handleExternal()}
              title="用系统应用打开"
              aria-label="用系统应用打开"
              disabled={externalBusy}
            >
              {externalBusy ? <LoaderCircle size={19} className="spin" /> : <MonitorPlay size={20} />}
            </button>
          )}
        </div>
      </header>

      {item.kind === 'image' ? (
        <div className={`viewer-stage ${livePhoto ? 'viewer-stage-live' : ''}`} ref={stageRef}>
          <img className="viewer-blur" src={previewSrc} alt="" aria-hidden="true" />
          {showLiveVideo ? (
            <video
              ref={liveVideoRef}
              key={liveReplayKey}
              className="viewer-video viewer-live-video"
              src={liveVideoSrc}
              poster={previewSrc}
              muted
              playsInline
              preload="auto"
              aria-label={`${item.name} 的实况动态`}
              onPlaying={() => setLiveVideoReady(true)}
              onCanPlay={() => setLiveVideoReady(true)}
              onPause={(event) => {
                const element = event.currentTarget;
                if (!livePlaying || element.ended) return;
                if (livePauseRetries.current >= 1) return;
                livePauseRetries.current += 1;
                window.setTimeout(() => {
                  const current = liveVideoRef.current;
                  if (current !== element || !current.paused || current.ended) return;
                  void current.play().catch(() => {
                    setLiveVideoFailed(true);
                    setLivePlaying(false);
                    setLiveVideoReady(false);
                  });
                }, 0);
              }}
              onEnded={() => {
                setLivePlaying(false);
                setLiveVideoReady(false);
              }}
              onError={() => {
                setLivePlaying(false);
                setLiveVideoFailed(true);
                setLiveVideoReady(false);
              }}
            />
          ) : !imageFailed ? (
            <img
              ref={imageRef}
              key={imageSrc}
              className={`viewer-image ${imageLoaded ? 'is-loaded' : ''} ${zoom.scale > 1 ? 'is-zoomed' : ''} ${dragging ? 'is-dragging' : ''}`}
              src={imageSrc}
              alt={item.name}
              draggable={false}
              style={{ transform: `translate3d(${zoom.x}px, ${zoom.y}px, 0) scale(${zoom.scale})` }}
              onLoad={() => setImageLoaded(true)}
              onError={handleImageError}
              onPointerDown={handlePanStart}
              onPointerMove={handlePanMove}
              onPointerUp={handlePanEnd}
              onPointerCancel={handlePanEnd}
              onDragStart={(event) => event.preventDefault()}
            />
          ) : (
            <div className="viewer-unsupported">
              <span className="viewer-unsupported-icon">
                <ImageOff size={34} strokeWidth={1.5} />
              </span>
              <h3>这张图片暂时无法在应用内显示</h3>
              <p>可以保存原文件，或用系统里的图片查看器打开。</p>
              <div className="viewer-unsupported-actions">
                <button type="button" className="btn-light" onClick={() => void handleExternal()}>
                  <MonitorPlay size={16} /> 用系统应用打开
                </button>
                <button type="button" className="btn-outline-light" onClick={() => void handleDownload()}>
                  <Download size={16} /> 保存原文件
                </button>
              </div>
            </div>
          )}
          {showImageSpinner && (
            <span className="viewer-spinner" aria-label="正在载入图片">
              <LoaderCircle size={26} className="spin" />
            </span>
          )}
          {zoomAllowed && zoom.scale !== 1 && (
            <div className="viewer-zoom-readout" role="status" aria-live="polite" data-zoom={zoom.scale.toFixed(3)}>
              <span>{Math.round(zoom.scale * 100)}%</span>
              <button
                type="button"
                className="viewer-zoom-reset"
                onClick={resetZoom}
                title="还原到适合窗口的大小"
              >
                还原
              </button>
            </div>
          )}
          {livePhoto && (
            <div className="viewer-live-tools">
              {livePlaying ? (
                <span className="viewer-live-status">
                  <i className="viewer-live-dot" />
                  实况播放中
                </span>
              ) : (
                <>
                  {liveVideoFailed && (
                    <span className="viewer-live-status is-error">实况动态暂不可用 · 静态照片仍可查看</span>
                  )}
                  <button
                    type="button"
                    className="viewer-live-replay"
                    onClick={() => {
                      setLiveVideoFailed(false);
                      setLiveVideoReady(false);
                      setLiveReplayKey((value) => value + 1);
                      setLivePlaying(true);
                    }}
                  >
                    <Play size={14} fill="currentColor" strokeWidth={0} />
                    {liveVideoFailed ? '重试实况' : '重播实况'}
                  </button>
                </>
              )}
            </div>
          )}
          {usingPreview && !livePhoto && !imageFailed && (
            <span className="viewer-preview-tag">
              {imageLoaded ? '云盘预览图 · 下载可保存原图' : '正在打开预览图…'}
            </span>
          )}
        </div>
      ) : (
        <div className="viewer-stage">
          {!videoFailed ? (
            <>
              <video
                className="viewer-video"
                src={originalSrc}
                poster={previewSrc}
                controls
                autoPlay
                playsInline
                onCanPlay={() => setVideoReady(true)}
                onLoadedData={() => setVideoReady(true)}
                onError={() => {
                  setVideoFailed(true);
                  setVideoReady(false);
                }}
              />
              {!videoReady && (
                <span className="viewer-spinner viewer-video-spinner" aria-label="正在载入视频">
                  <LoaderCircle size={26} className="spin" />
                </span>
              )}
            </>
          ) : (
            <div className="viewer-unsupported viewer-video-fallback">
              <img src={previewSrc} alt="" aria-hidden="true" />
              <div className="viewer-video-fallback-shade" />
              <div className="viewer-unsupported-body">
                <span className="viewer-unsupported-icon">
                  <Film size={34} strokeWidth={1.5} />
                </span>
                <h3>这个视频的编码无法在应用内播放</h3>
                <p>原视频还在云盘里。下载后，或用系统里的播放器打开它。</p>
                <div className="viewer-unsupported-actions">
                  <button type="button" className="btn-light" onClick={() => void handleExternal()}>
                    <MonitorPlay size={16} /> 用系统播放器打开
                  </button>
                  <button type="button" className="btn-outline-light" onClick={() => void handleDownload()}>
                    <Download size={16} /> 保存原视频
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <footer className="viewer-bottom">
        <span className="viewer-file-tag">
          {item.ext ? item.ext.toUpperCase() : item.kind === 'video' ? 'VIDEO' : 'IMAGE'}
          <i />
          {formatBytes(item.size)}
        </span>
        <span className="viewer-hint">
          <kbd>←</kbd>
          <kbd>→</kbd> 切换
          <span className="viewer-hint-sep">·</span>
          <kbd>Esc</kbd> 返回
          {zoomAllowed && (
            <>
              <span className="viewer-hint-sep">·</span>
              <kbd>滚轮</kbd> 缩放
            </>
          )}
        </span>
        <span className="viewer-counter" />
      </footer>
    </>
  );
}

export function Lightbox({
  items,
  currentId,
  sources,
  favorites,
  thumbRev,
  onClose,
  onNavigate,
  onToggleFavorite,
  onToast,
}: LightboxProps) {
  const index = items.findIndex((item) => item.id === currentId);
  const item = index >= 0 ? items[index] : null;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'ArrowLeft' && index > 0) {
        event.preventDefault();
        onNavigate(items[index - 1].id);
      } else if (event.key === 'ArrowRight' && index >= 0 && index < items.length - 1) {
        event.preventDefault();
        onNavigate(items[index + 1].id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, items, onNavigate, onClose]);

  if (!item) return null;

  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label={`查看 ${item.name}`}>
      <ViewerContent
        key={item.id}
        item={item}
        sources={sources}
        favorite={favorites.has(item.id)}
        thumbRev={thumbRev}
        onClose={onClose}
        onToggleFavorite={() => onToggleFavorite(item.id)}
        onToast={onToast}
      />
      {index > 0 && (
        <button
          type="button"
          className="viewer-nav viewer-nav-prev"
          onClick={() => onNavigate(items[index - 1].id)}
          aria-label="上一个"
          title="上一个（←）"
        >
          <ChevronLeft size={26} />
        </button>
      )}
      {index < items.length - 1 && (
        <button
          type="button"
          className="viewer-nav viewer-nav-next"
          onClick={() => onNavigate(items[index + 1].id)}
          aria-label="下一个"
          title="下一个（→）"
        >
          <ChevronRight size={26} />
        </button>
      )}
      <div className="viewer-page-indicator">
        {index + 1} / {items.length}
      </div>
      {index < 0 && <CircleAlert size={24} />}
    </div>
  );
}
