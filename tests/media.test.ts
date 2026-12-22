import { describe, expect, it } from 'vitest';
import {
  extensionOf,
  formatBytes,
  formatCount,
  groupByDay,
  isLivePhoto,
  isNativelyDisplayableImage,
  mediaKindFromName,
  resolveTimelineTime,
  timestampFromFilename,
} from '../src/shared/media';
import type { MediaItem } from '../src/shared/types';

function item(overrides: Partial<MediaItem> & Pick<MediaItem, 'id' | 'name'>): MediaItem {
  return {
    kind: 'image',
    ext: extensionOf(overrides.name),
    size: 1024,
    createdAt: '2026-10-01T08:00:00+08:00',
    updatedAt: '2026-10-01T08:00:00+08:00',
    sourceId: 'src-phone',
    folderId: 'folder',
    folderName: '相册',
    ...overrides,
  };
}

describe('media classification', () => {
  it('recognises common photo and video extensions case-insensitively', () => {
    expect(mediaKindFromName('IMG_001.JPG')).toBe('image');
    expect(mediaKindFromName('iphone.heic')).toBe('image');
    expect(mediaKindFromName('clip.MOV')).toBe('video');
    expect(mediaKindFromName('holiday.mp4')).toBe('video');
    expect(mediaKindFromName('IMG_20261221_165512.LIVP')).toBe('image');
    expect(mediaKindFromName('IMG_20261221_165512.livP')).toBe('image');
    expect(isLivePhoto('IMG_20261221_165512.LIVP')).toBe(true);
    expect(isLivePhoto('IMG_20261221_165512.jpg')).toBe(false);
    expect(mediaKindFromName('notes.pdf')).toBeNull();
    expect(mediaKindFromName('README')).toBeNull();
    expect(mediaKindFromName('.jpg')).toBeNull();
  });

  it('separates directly displayable formats from preview-only formats', () => {
    expect(isNativelyDisplayableImage('a.jpg')).toBe(true);
    expect(isNativelyDisplayableImage('a.png')).toBe(true);
    expect(isNativelyDisplayableImage('a.heic')).toBe(false);
    expect(isNativelyDisplayableImage('a.tiff')).toBe(false);
    expect(extensionOf('folder/name.with.dots.JPEG')).toBe('jpeg');
  });
});

describe('timeline dates', () => {
  it('reads capture timestamps written into common phone filenames', () => {
    expect(timestampFromFilename('IMG_20261221_160512.jpg')).toBe(new Date(2026, 11, 21, 16, 5, 12).getTime());
    expect(timestampFromFilename('Screenshot_2026-09-01-21-08-30.jpg')).toBe(
      new Date(2026, 8, 1, 21, 8, 30).getTime(),
    );
    expect(timestampFromFilename('PXL_20240812_183045123.jpg')).toBe(new Date(2024, 7, 12, 18, 30, 45).getTime());
    expect(timestampFromFilename('mmexport1790915445000.jpg')).toBe(1790915445000);
    expect(timestampFromFilename('VID_20260722_102830.mp4')).toBe(new Date(2026, 6, 22, 10, 28, 30).getTime());
    expect(timestampFromFilename('IMG_20261221_165512.LIVP')).toBe(new Date(2026, 11, 21, 16, 55, 12).getTime());
  });

  it('uses local noon when the filename only carries a date, and ignores impossible dates', () => {
    expect(timestampFromFilename('Screenshot_2026-09-01.jpg')).toBe(new Date(2026, 8, 1, 12, 0, 0).getTime());
    expect(timestampFromFilename('IMG_20261340_250000.jpg')).toBeNull();
    expect(timestampFromFilename('DSC_0042.JPG')).toBeNull();
    expect(timestampFromFilename('mmexport123.jpg')).toBeNull();
  });

  it('prefers the capture time in a filename over cloud upload time', () => {
    const resolved = resolveTimelineTime(
      item({ id: '1', name: 'IMG_20240102_030405.jpg', createdAt: '2026-10-01T08:00:00+08:00' }),
    );
    expect(resolved.origin).toBe('filename');
    expect(resolved.at).toBe(new Date(2024, 0, 2, 3, 4, 5).getTime());
  });

  it('falls back to the cloud timestamp when the filename has no date', () => {
    const resolved = resolveTimelineTime(item({ id: '2', name: 'DSC_0042.JPG', createdAt: '2024-11-03T10:20:00+08:00' }));
    expect(resolved.origin).toBe('cloud');
    expect(resolved.at).toBe(new Date('2024-11-03T10:20:00+08:00').getTime());
  });

  it('prefers the capture time reported in media metadata over upload and filename times', () => {
    const resolved = resolveTimelineTime(
      item({
        id: '3',
        name: 'IMG_20261221_160512.HEIC',
        takenAt: '2024-06-15T09:30:00+08:00',
        createdAt: '2026-11-01T08:00:00+08:00',
      }),
    );
    expect(resolved.origin).toBe('capture');
    expect(resolved.at).toBe(new Date('2024-06-15T09:30:00+08:00').getTime());
  });

  it('ignores invalid capture-time sentinels and falls back to the filename or cloud time', () => {
    const fromName = resolveTimelineTime(
      item({ id: '4', name: 'IMG_20240102_030405.jpg', takenAt: '0001-01-01T00:00:00Z' }),
    );
    expect(fromName.origin).toBe('filename');
    expect(fromName.at).toBe(new Date(2024, 0, 2, 3, 4, 5).getTime());
    const fromCloud = resolveTimelineTime(
      item({ id: '5', name: 'IMG_8735.HEIC', takenAt: 'not-a-date', createdAt: '2024-11-03T10:20:00+08:00' }),
    );
    expect(fromCloud.origin).toBe('cloud');
  });
});

describe('timeline grouping', () => {
  const now = new Date(2026, 11, 21, 12, 0, 0);
  const items: MediaItem[] = [
    item({ id: 'a', name: 'IMG_20261221_083015.jpg' }),
    item({ id: 'b', name: 'IMG_20261221_160512.jpg' }),
    item({ id: 'c', name: 'IMG_20261220_194512.mp4', kind: 'video', ext: 'mp4' }),
    item({ id: 'd', name: 'DSC_0042.JPG', createdAt: '2024-11-03T10:20:00+08:00' }),
    item({ id: 'e', name: '生日那天的光.jpg', createdAt: '2025-12-21T18:30:00+08:00' }),
    item({ id: 'f', name: '未知日期.jpg', createdAt: '', updatedAt: '' }),
  ];

  it('orders days newest first, marks today/yesterday, and orders each day by time', () => {
    const groups = groupByDay(items, now);
    expect(groups.map((group) => group.key)).toEqual([
      '2026-12-21',
      '2026-12-20',
      '2025-12-21',
      '2024-11-03',
      'unknown',
    ]);
    expect(groups[0].relation).toBe('今天');
    expect(groups[0].entries.map((entry) => entry.item.id)).toEqual(['b', 'a']);
    expect(groups[1].relation).toBe('昨天');
    expect(groups[2].entries[0].item.id).toBe('e');
    expect(groups.at(-1)?.key).toBe('unknown');
    expect(groups.at(-1)?.entries[0].item.id).toBe('f');
  });

  it('groups a cloud-uploaded iPhone photo under its capture date', () => {
    const groups = groupByDay(
      [
        item({
          id: 'capture',
          name: 'IMG_8735.HEIC',
          takenAt: '2024-06-15T09:30:00+08:00',
          createdAt: '2026-11-01T08:00:00+08:00',
          updatedAt: '2026-11-01T08:00:00+08:00',
        }),
      ],
      now,
    );
    expect(groups[0].key).toBe('2024-06-15');
    expect(groups[0].year).toBe(2024);
    expect(groups[0].month).toBe(6);
    expect(groups[0].entries[0].origin).toBe('capture');
  });

  it('formats counts and sizes for the interface', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1024)).toBe('1.00 KB');
    expect(formatBytes(2.2 * 1024 ** 4)).toBe('2.20 TB');
    expect(formatCount(12345)).toBe('12,345');
  });
});
