export interface ImageZoomState {
  scale: number;
  x: number;
  y: number;
}

export const IDENTITY_ZOOM: ImageZoomState = { scale: 1, x: 0, y: 0 };
export const MIN_IMAGE_ZOOM = 0.5;
export const MAX_IMAGE_ZOOM = 6;

export function clampImageZoom(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(MAX_IMAGE_ZOOM, Math.max(MIN_IMAGE_ZOOM, scale));
}

/** Positive wheel delta (scroll down) zooms out; one 120px mouse notch is about 20%. */
export function wheelZoomFactor(deltaY: number, deltaMode: number): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return 1;
  const pixels = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? 800 : 1);
  return Math.min(2, Math.max(0.5, Math.exp(-pixels * 0.0015)));
}

export function clampZoomPan(
  state: ImageZoomState,
  imageWidth: number,
  imageHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): ImageZoomState {
  const maxX = Math.max(0, (imageWidth * state.scale - viewportWidth) / 2);
  const maxY = Math.max(0, (imageHeight * state.scale - viewportHeight) / 2);
  const clampAxis = (value: number, max: number) => {
    const clamped = Math.min(max, Math.max(-max, value));
    return clamped === 0 ? 0 : clamped;
  };
  return {
    scale: state.scale,
    x: clampAxis(state.x, maxX),
    y: clampAxis(state.y, maxY),
  };
}

/**
 * Zoom around a pointer (in stage coordinates) so the image point under the cursor
 * stays put. centerX/centerY are the fitted image center relative to the stage.
 */
export function zoomAroundPoint(
  previous: ImageZoomState,
  requestedScale: number,
  pointerX: number,
  pointerY: number,
  centerX: number,
  centerY: number,
  imageWidth: number,
  imageHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): ImageZoomState {
  const scale = clampImageZoom(requestedScale);
  if (scale === previous.scale) {
    return clampZoomPan(previous, imageWidth, imageHeight, viewportWidth, viewportHeight);
  }
  const ratio = scale / previous.scale;
  const nextX = pointerX - centerX - (pointerX - centerX - previous.x) * ratio;
  const nextY = pointerY - centerY - (pointerY - centerY - previous.y) * ratio;
  return clampZoomPan(
    { scale, x: nextX, y: nextY },
    imageWidth,
    imageHeight,
    viewportWidth,
    viewportHeight,
  );
}

/**
 * Pan from the state captured at pointer-down plus the total pointer displacement.
 * Using the pointer-down state (not the latest transformed state) keeps dragging
 * exactly 1:1 with screen pixels; re-adding the displacement to a moving origin
 * would make the image accelerate ahead of the cursor.
 */
export function panFromDrag(
  dragStart: ImageZoomState,
  deltaX: number,
  deltaY: number,
  imageWidth: number,
  imageHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): ImageZoomState {
  return clampZoomPan(
    { scale: dragStart.scale, x: dragStart.x + deltaX, y: dragStart.y + deltaY },
    imageWidth,
    imageHeight,
    viewportWidth,
    viewportHeight,
  );
}
