import { describe, expect, it } from 'vitest';
import {
  clampImageZoom,
  clampZoomPan,
  IDENTITY_ZOOM,
  MAX_IMAGE_ZOOM,
  MIN_IMAGE_ZOOM,
  panFromDrag,
  wheelZoomFactor,
  zoomAroundPoint,
} from '../src/shared/zoom';

describe('image viewer wheel zoom', () => {
  it('clamps zoom and maps wheel direction to in/out factors', () => {
    expect(clampImageZoom(0.01)).toBe(MIN_IMAGE_ZOOM);
    expect(clampImageZoom(99)).toBe(MAX_IMAGE_ZOOM);
    expect(clampImageZoom(Number.NaN)).toBe(1);
    expect(wheelZoomFactor(0, 0)).toBe(1);
    expect(wheelZoomFactor(-120, 0)).toBeGreaterThan(1);
    expect(wheelZoomFactor(120, 0)).toBeLessThan(1);
    expect(wheelZoomFactor(-3, 1)).toBeGreaterThan(1);
    expect(wheelZoomFactor(1, 2)).toBeLessThan(1);
  });

  it('keeps the point under the pointer fixed while zooming in', () => {
    const next = zoomAroundPoint(IDENTITY_ZOOM, 2, 800, 450, 600, 400, 1200, 800, 1600, 900);
    expect(next.scale).toBe(2);
    expect(next.x).toBe(-200);
    expect(next.y).toBe(-50);
    // The image point that was under (800,450) is still under it after scaling/panning.
    expect(600 + next.x + (800 - 600) * next.scale).toBeCloseTo(800);
    expect(400 + next.y + (450 - 400) * next.scale).toBeCloseTo(450);
  });

  it('clamps panning so a zoomed image cannot be dragged out of reach', () => {
    expect(clampZoomPan({ scale: 1, x: 999, y: -999 }, 800, 600, 1600, 900)).toEqual({
      scale: 1,
      x: 0,
      y: 0,
    });
    expect(clampZoomPan({ scale: 4, x: 9999, y: -9999 }, 800, 600, 1600, 900)).toEqual({
      scale: 4,
      x: 800,
      y: -750,
    });
  });

  it('does not zoom past the limits and re-centers when returning to fit', () => {
    const maxed = zoomAroundPoint({ scale: 5.5, x: 20, y: 4 }, 50, 800, 450, 800, 450, 1600, 900, 1600, 900);
    expect(maxed.scale).toBe(MAX_IMAGE_ZOOM);
    const fit = zoomAroundPoint({ scale: 2, x: 100, y: 50 }, 0.1, 800, 450, 800, 450, 1600, 900, 1600, 1800);
    expect(fit).toEqual({ scale: MIN_IMAGE_ZOOM, x: 0, y: 0 });
  });

  it('drags 1:1 from the pointer-down state instead of accelerating across pointermove events', () => {
    const origin = { scale: 2.5, x: 0, y: 10 };
    const moves = [
      [5, 7],
      [12, 9],
      [18, 12],
    ];
    // Each event reports total displacement from pointer-down, not an increment.
    const sizes = [960, 960, 1923, 800] as const;
    const states = moves.map(([dx, dy]) => panFromDrag(origin, dx, dy, ...sizes));
    expect(states.map((state) => state.x - origin.x)).toEqual([5, 12, 18]);
    expect(states.map((state) => state.y - origin.y)).toEqual([7, 9, 12]);
    // The third event must land at origin + (18,12), not the sum 5+12+18.
    expect(states.at(-1)).toEqual({ scale: 2.5, x: 18, y: 22 });
  });
});
