import type { MediaItem, MediaKind } from './types';

export const SOURCE_COLORS = [
  '#FF9A72',
  '#F2C464',
  '#73C2AD',
  '#7FB4E5',
  '#C6A0E8',
  '#EE8FAB',
  '#A1C66B',
  '#E4A36D',
];

const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'jfif',
  'png',
  'gif',
  'webp',
  'bmp',
  'avif',
  'heic',
  'heif',
  'livp',
  'tif',
  'tiff',
  'svg',
]);

const VIDEO_EXTENSIONS = new Set([
  'mp4',
  'mov',
  'm4v',
  'mkv',
  'webm',
  'avi',
  'wmv',
  'flv',
  'ts',
  '3gp',
  '3g2',
  'mts',
  'm2ts',
  'mpg',
  'mpeg',
  'rmvb',
  'rm',
]);

/** Formats Chromium can paint directly. Everything else falls back to the cloud preview. */
const NATIVE_IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'jfif', 'png', 'gif', 'webp', 'bmp', 'avif', 'svg']);

export function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

export function mediaKindFromName(name: string): MediaKind | null {
  const ext = extensionOf(name);
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (VIDEO_EXTENSIONS.has(ext)) return 'video';
  return null;
}

/** iOS Live Photo bundle: still image + short motion video inside one .livp archive. */
export function isLivePhoto(name: string): boolean {
  return extensionOf(name) === 'livp';
}

export function isNativelyDisplayableImage(name: string): boolean {
  return NATIVE_IMAGE_EXTENSIONS.has(extensionOf(name));
}

function validDateParts(
  year: number,
  month: number,
  day: number,
  hour = 12,
  minute = 0,
  second = 0,
): number | null {
  if (year < 1990 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;
  const date = new Date(year, month - 1, day, hour, minute, second, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute
  ) {
    return null;
  }
  return date.getTime();
}

/**
 * Phones commonly write the capture time into the filename. Reading it is instant and
 * makes the timeline useful even though the cloud listing only exposes upload timestamps.
 */
export function timestampFromFilename(name: string): number | null {
  const base = (name.split(/[\\/]/).pop() ?? name).replace(/\.[^.]+$/, '');

  // WeChat / Weibo style millisecond exports: mmexport1723456789012.jpg
  const epoch = /(?:mmexport|wx_camera_)[_-]?(\d{13})(?!\d)/i.exec(base);
  if (epoch) {
    const value = Number(epoch[1]);
    if (Number.isFinite(value) && value > 631152000000 && value < 4102444800000) return value;
  }

  // 2024-08-12 18:30:45 / Screenshot_2024-08-12-18-30-45 / 2024.08.12
  const separated =
    /(?:^|[^\d])((?:19|20)\d{2})[-_.](\d{1,2})[-_.](\d{1,2})(?:[-_. T](\d{1,2})[-_.:]?(\d{1,2})[-_.:]?(\d{1,2}))?/.exec(
      base,
    );
  if (separated) {
    const value = validDateParts(
      Number(separated[1]),
      Number(separated[2]),
      Number(separated[3]),
      separated[4] === undefined ? 12 : Number(separated[4]),
      separated[5] === undefined ? 0 : Number(separated[5]),
      separated[6] === undefined ? 0 : Number(separated[6]),
    );
    if (value !== null) return value;
  }

  // IMG_20240812_183045 / PXL_20240812_183045123 / VID_20240812_183045.
  const compact =
    /(?:^|[_-])((?:19|20)\d{2})(\d{2})(\d{2})[_-]?(\d{2})?(\d{2})?(\d{2})?(?:\d{0,3})?(?:$|[_\-.])/.exec(base);
  if (compact) {
    const value = validDateParts(
      Number(compact[1]),
      Number(compact[2]),
      Number(compact[3]),
      compact[4] === undefined ? 12 : Number(compact[4]),
      compact[5] === undefined ? 0 : Number(compact[5]),
      compact[6] === undefined ? 0 : Number(compact[6]),
    );
    if (value !== null) return value;
  }

  return null;
}

function parseCloudTime(value: string): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  if (Number.isFinite(parsed)) return parsed;
  // Some responses use "YYYY-MM-DD HH:mm:ss" without a zone.
  const local = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(value);
  if (local) {
    return validDateParts(
      Number(local[1]),
      Number(local[2]),
      Number(local[3]),
      Number(local[4]),
      Number(local[5]),
      Number(local[6]),
    );
  }
  return null;
}

export interface ResolvedTime {
  at: number;
  origin: 'capture' | 'filename' | 'cloud';
}

function parseCaptureTime(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = parseCloudTime(value);
  if (parsed === null) return null;
  const year = new Date(parsed).getFullYear();
  // Reject sentinel values such as 0001-01-01; phone captures are within this range.
  return year >= 1900 && year <= 2100 ? parsed : null;
}

export function resolveTimelineTime(
  item: Pick<MediaItem, 'name' | 'createdAt' | 'updatedAt'> & { takenAt?: string },
): ResolvedTime {
  const fromMetadata = parseCaptureTime(item.takenAt);
  if (fromMetadata !== null) return { at: fromMetadata, origin: 'capture' };
  const fromName = timestampFromFilename(item.name);
  if (fromName !== null) return { at: fromName, origin: 'filename' };
  const fromCloud = parseCloudTime(item.createdAt) ?? parseCloudTime(item.updatedAt) ?? 0;
  return { at: fromCloud, origin: 'cloud' };
}

export interface TimelineEntry {
  item: MediaItem;
  at: number;
  origin: ResolvedTime['origin'];
}

export interface TimelineGroup {
  key: string;
  year: number;
  month: number;
  day: number;
  weekday: string;
  relation: string | null;
  entries: TimelineEntry[];
}

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function relationFor(date: Date, now: Date): string | null {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diff = Math.round((today.getTime() - target.getTime()) / 86_400_000);
  if (diff === 0) return '今天';
  if (diff === 1) return '昨天';
  return null;
}

export function groupByDay(items: MediaItem[], now: Date = new Date()): TimelineGroup[] {
  const buckets = new Map<string, { date: Date; entries: TimelineEntry[] }>();
  for (const item of items) {
    const resolved = resolveTimelineTime(item);
    const date = resolved.at > 0 ? new Date(resolved.at) : new Date(0);
    const key = resolved.at > 0 ? dayKey(date) : 'unknown';
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { date, entries: [] };
      buckets.set(key, bucket);
    }
    bucket.entries.push({ item, at: resolved.at, origin: resolved.origin });
  }

  return [...buckets.entries()]
    .map(([key, bucket]) => {
      const date = bucket.date;
      const entries = bucket.entries.sort((a, b) => b.at - a.at || a.item.name.localeCompare(b.item.name, 'zh-CN'));
      return {
        key,
        year: key === 'unknown' ? 0 : date.getFullYear(),
        month: key === 'unknown' ? 0 : date.getMonth() + 1,
        day: key === 'unknown' ? 0 : date.getDate(),
        weekday: key === 'unknown' ? '日期未知' : WEEKDAYS[date.getDay()],
        relation: key === 'unknown' ? null : relationFor(date, now),
        entries,
      };
    })
    .sort((a, b) => {
      if (a.key === 'unknown') return 1;
      if (b.key === 'unknown') return -1;
      return b.key.localeCompare(a.key);
    });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  const digits = value >= 100 || index === 0 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[index]}`;
}

export function formatCount(value: number): string {
  return value.toLocaleString('zh-CN');
}

export function formatClock(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function formatFullDate(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '时间未知';
  const date = new Date(timestamp);
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${WEEKDAYS[date.getDay()]} ${formatClock(timestamp)}`;
}

export function greetingFor(date: Date = new Date()): string {
  const hour = date.getHours();
  if (hour < 6) return '夜深了';
  if (hour < 11) return '早上好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}
