/**
 * iOS Live Photo package (.livp) support.
 *
 * A .LIVP exported by iOS is a ZIP archive with one still image (HEIC/HEIF or
 * JPEG/PNG) and one short video (MOV/MP4). Some backup tools even name a JPEG
 * member with a .heic suffix, so the still format is always sniffed from its
 * bytes rather than trusted from the member name.
 *
 * The format behaviour follows jarkViewer's reference implementation
 * (jark006/JarkViewer: ImageDatabase::unzipLivp / loadLivp, GPL-3.0). This
 * implementation was written in TypeScript for CloudNest and adds bounded
 * decompression, HEIC thumbnail transcoding and cacheable asset output.
 */
import path from 'node:path';
import { unzipSync } from 'fflate';
import decodeHeic from 'heic-decode';
import { encode as encodeJpeg } from 'jpeg-js';

export const MAX_LIVP_BYTES = 320 * 1024 * 1024;
const MAX_STILL_BYTES = 80 * 1024 * 1024;
const MAX_VIDEO_BYTES = 300 * 1024 * 1024;
const MAX_TOTAL_UNCOMPRESSED_BYTES = 360 * 1024 * 1024;
const MAX_SELECTED_ENTRIES = 256;
const MAX_HEIC_PIXELS = 100_000_000;
const MAX_HEIC_SIDE = 24_000;

export type LiveStillFormat = 'jpeg' | 'png' | 'heic';
export type LiveStillMime = 'image/jpeg' | 'image/png';

export interface LivpContents {
  still: Buffer;
  stillName: string;
  video?: Buffer;
  videoName?: string;
  videoMime?: 'video/quicktime' | 'video/mp4';
}

export interface PreparedLiveStill {
  /** Small, browser-displayable still used by timeline tiles. */
  small: Buffer;
  /** Browser-displayable still used by the viewer. */
  large: Buffer;
  stillMime: LiveStillMime;
  /** Original format of the embedded still (HEIC is transcoded for preview). */
  sourceFormat: LiveStillFormat;
  width?: number;
  height?: number;
}

export interface LivePhotoAssets extends PreparedLiveStill {
  video?: Buffer;
  videoMime?: 'video/quicktime' | 'video/mp4';
  videoExt?: 'mov' | 'mp4';
}

const STILL_EXTENSIONS = new Set(['jpg', 'jpeg', 'heic', 'heif', 'png']);
const VIDEO_EXTENSIONS = new Set(['mov', 'mp4']);

function memberBaseName(name: string): string {
  return name.split(/[\\/]/).pop() ?? name;
}

function memberExtension(name: string): string {
  const base = memberBaseName(name);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

function ignoredMember(name: string): boolean {
  if (name.endsWith('/')) return true;
  if (/^(?:.*[\\/])?__MACOSX(?:[\\/]|$)/.test(name)) return true;
  return memberBaseName(name).startsWith('._');
}

/** Sniff the still image format from magic bytes; member extensions can be wrong. */
export function sniffLiveStillFormat(bytes: Uint8Array): LiveStillFormat | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'png';
  }
  if (bytes.length >= 16) {
    const boxType = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
    if (boxType === 'ftyp') {
      const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
      if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'heif', 'mif1', 'msf1'].includes(brand)) {
        return 'heic';
      }
    }
  }
  return null;
}

function sniffVideoMime(bytes: Uint8Array, extension: string): 'video/quicktime' | 'video/mp4' {
  if (bytes.length >= 12 && String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]) === 'ftyp') {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (brand === 'qt  ') return 'video/quicktime';
    return 'video/mp4';
  }
  return extension === 'mov' ? 'video/quicktime' : 'video/mp4';
}

/**
 * Extract the still and motion components from an untrusted .LIVP/ZIP buffer.
 * Returns null for non-LIVP data, malformed archives, or packages without a
 * supported still image. All decompressed sizes are bounded before allocation.
 */
export function parseLivp(data: Uint8Array): LivpContents | null {
  if (data.byteLength < 22 || data.byteLength > MAX_LIVP_BYTES) return null;
  // Local file header / empty archive / spanned marker, as accepted by jarkViewer.
  if (!(data[0] === 0x50 && data[1] === 0x4b)) return null;
  const signature = data[2] * 256 + data[3];
  if (signature !== 0x0304 && signature !== 0x0506 && signature !== 0x0708) return null;

  let selectedCount = 0;
  let selectedBytes = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(data, {
      filter: (file) => {
        if (selectedCount >= MAX_SELECTED_ENTRIES) return false;
        if (ignoredMember(file.name)) return false;
        if (file.compression !== 0 && file.compression !== 8) return false;
        const ext = memberExtension(file.name);
        const isStill = STILL_EXTENSIONS.has(ext);
        const isVideo = VIDEO_EXTENSIONS.has(ext);
        if (!isStill && !isVideo) return false;
        if (!Number.isSafeInteger(file.originalSize) || file.originalSize <= 0) return false;
        if (file.originalSize > (isVideo ? MAX_VIDEO_BYTES : MAX_STILL_BYTES)) return false;
        if (selectedBytes + file.originalSize > MAX_TOTAL_UNCOMPRESSED_BYTES) return false;
        selectedCount += 1;
        selectedBytes += file.originalSize;
        return true;
      },
    });
  } catch {
    return null;
  }

  const stills: { name: string; bytes: Buffer }[] = [];
  const videos: { name: string; ext: string; bytes: Buffer }[] = [];
  for (const [name, raw] of Object.entries(files)) {
    const bytes = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
    const ext = memberExtension(name);
    if (STILL_EXTENSIONS.has(ext)) {
      if (bytes.byteLength <= MAX_STILL_BYTES) stills.push({ name, bytes });
    } else if (VIDEO_EXTENSIONS.has(ext)) {
      if (bytes.byteLength <= MAX_VIDEO_BYTES) videos.push({ name, ext, bytes });
    }
  }

  stills.sort((a, b) => b.bytes.byteLength - a.bytes.byteLength);
  let chosenStill: { name: string; bytes: Buffer } | null = null;
  for (const candidate of stills) {
    if (sniffLiveStillFormat(candidate.bytes)) {
      chosenStill = candidate;
      break;
    }
  }
  if (!chosenStill) return null;

  videos.sort((a, b) => b.bytes.byteLength - a.bytes.byteLength);
  const chosenVideo = videos[0];
  return {
    still: chosenStill.bytes,
    stillName: memberBaseName(chosenStill.name),
    video: chosenVideo?.bytes,
    videoName: chosenVideo ? memberBaseName(chosenVideo.name) : undefined,
    videoMime: chosenVideo ? sniffVideoMime(chosenVideo.bytes, chosenVideo.ext) : undefined,
  };
}

function rgbaRowBilinear(
  source: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  destination: Buffer,
  destinationWidth: number,
  destinationHeight: number,
): void {
  for (let y = 0; y < destinationHeight; y += 1) {
    const sy = Math.max(0, Math.min(height - 1, ((y + 0.5) * height) / destinationHeight - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < destinationWidth; x += 1) {
      const sx = Math.max(0, Math.min(width - 1, ((x + 0.5) * width) / destinationWidth - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(width - 1, x0 + 1);
      const fx = sx - x0;
      const a = (y0 * width + x0) * 4;
      const b = (y0 * width + x1) * 4;
      const c = (y1 * width + x0) * 4;
      const d = (y1 * width + x1) * 4;
      const out = (y * destinationWidth + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        const top = source[a + channel] * (1 - fx) + source[b + channel] * fx;
        const bottom = source[c + channel] * (1 - fx) + source[d + channel] * fx;
        destination[out + channel] = Math.round(top * (1 - fy) + bottom * fy);
      }
    }
  }
}

/** Downscale RGBA pixels to fit within `maxDimension` (long side), preserving orientation. */
export function resizeRgba(
  source: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  maxDimension: number,
): { data: Buffer; width: number; height: number } {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error('图片尺寸无效');
  }
  const longSide = Math.max(width, height);
  if (longSide <= maxDimension) {
    return {
      data: Buffer.from(source.buffer, source.byteOffset, source.byteLength),
      width,
      height,
    };
  }
  const scale = maxDimension / longSide;
  const destinationWidth = Math.max(1, Math.round(width * scale));
  const destinationHeight = Math.max(1, Math.round(height * scale));
  const output = Buffer.allocUnsafe(destinationWidth * destinationHeight * 4);
  rgbaRowBilinear(source, width, height, output, destinationWidth, destinationHeight);
  return { data: output, width: destinationWidth, height: destinationHeight };
}

async function prepareHeicStill(still: Buffer): Promise<PreparedLiveStill> {
  const images = await decodeHeic.all({ buffer: still });
  try {
    const image = images[0];
    if (!image) throw new Error('HEIC 图片没有可解码的图像');
    // Check declared dimensions BEFORE heic-decode allocates its RGBA buffer.
    const { width, height } = image;
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width <= 0 ||
      height <= 0 ||
      width > MAX_HEIC_SIDE ||
      height > MAX_HEIC_SIDE ||
      width * height > MAX_HEIC_PIXELS
    ) {
      throw new Error('HEIC 图片尺寸超出支持范围');
    }
    const decoded = await image.decode();
    if (
      decoded.width !== width ||
      decoded.height !== height ||
      decoded.data.byteLength !== width * height * 4
    ) {
      throw new Error('HEIC 图片解码尺寸不一致');
    }
    const data = decoded.data;

    const largePixels = resizeRgba(data, width, height, 1600);
    const large = Buffer.from(
      encodeJpeg({ data: largePixels.data, width: largePixels.width, height: largePixels.height }, 86).data,
    );
    const smallPixels = resizeRgba(data, width, height, 640);
    const small = Buffer.from(
      encodeJpeg({ data: smallPixels.data, width: smallPixels.width, height: smallPixels.height }, 84).data,
    );
    return { small, large, stillMime: 'image/jpeg', sourceFormat: 'heic', width, height };
  } finally {
    images.dispose();
  }
}

/** Convert the package's still image into safe, browser-displayable cache buffers. */
export async function prepareLiveStill(still: Buffer): Promise<PreparedLiveStill | null> {
  const format = sniffLiveStillFormat(still);
  if (format === 'jpeg') {
    return { small: still, large: still, stillMime: 'image/jpeg', sourceFormat: 'jpeg' };
  }
  if (format === 'png') {
    return { small: still, large: still, stillMime: 'image/png', sourceFormat: 'png' };
  }
  if (format === 'heic') {
    try {
      return await prepareHeicStill(still);
    } catch {
      return null;
    }
  }
  return null;
}

export async function extractLivePhoto(data: Uint8Array): Promise<LivePhotoAssets | null> {
  const contents = parseLivp(data);
  if (!contents) return null;
  const still = await prepareLiveStill(contents.still);
  if (!still) return null;
  return {
    ...still,
    video: contents.video,
    videoMime: contents.videoMime,
    videoExt: contents.videoName ? (path.extname(contents.videoName).slice(1).toLowerCase() as 'mov' | 'mp4') : undefined,
  };
}
