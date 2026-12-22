import { describe, expect, it } from 'vitest';
import { zipSync } from 'fflate';
import {
  extractLivePhoto,
  parseLivp,
  prepareLiveStill,
  resizeRgba,
  sniffLiveStillFormat,
} from '../src/main/live-photo';

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const MP4 = Uint8Array.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0, 0, 0, 0x10,
]);
const QUICKTIME = Uint8Array.from([
  0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20, 0, 0, 0, 0,
]);

function heicSignature(brand = 'heic'): Uint8Array {
  const bytes = new Uint8Array(16);
  bytes.set([0x66, 0x74, 0x79, 0x70], 4);
  for (let index = 0; index < 4; index += 1) bytes[8 + index] = brand.charCodeAt(index);
  return bytes;
}

function makeZip(
  files: Record<string, Uint8Array>,
  level: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 = 6,
): Uint8Array {
  const input: Record<string, [Uint8Array, { level: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 }]> = {};
  for (const [name, data] of Object.entries(files)) input[name] = [data, { level }];
  return zipSync(input);
}

function jpegOfSize(size: number): Uint8Array {
  const data = new Uint8Array(size);
  data.set(JPEG);
  data.fill(0x33, JPEG.length);
  return data;
}

describe('LIVP still format sniffing', () => {
  it('recognises JPEG, PNG and HEIF-family stills from magic bytes', () => {
    expect(sniffLiveStillFormat(JPEG)).toBe('jpeg');
    expect(sniffLiveStillFormat(PNG)).toBe('png');
    expect(sniffLiveStillFormat(heicSignature('heic'))).toBe('heic');
    expect(sniffLiveStillFormat(heicSignature('mif1'))).toBe('heic');
    expect(sniffLiveStillFormat(heicSignature('avif'))).toBeNull();
    expect(sniffLiveStillFormat(new Uint8Array())).toBeNull();
  });
});

describe('LIVP archive parsing', () => {
  it('extracts a JPEG member even when the archive calls it .HEIC, plus the MOV motion part', () => {
    const still = jpegOfSize(400);
    const video = new Uint8Array(1500);
    video.set(QUICKTIME);
    const archive = makeZip({ 'photo.HEIC': still, 'motion.MOV': video });
    const result = parseLivp(archive);
    expect(result).not.toBeNull();
    expect(result?.still).toEqual(Buffer.from(still));
    expect(result?.stillName).toBe('photo.HEIC');
    expect(result?.video).toEqual(Buffer.from(video));
    expect(result?.videoMime).toBe('video/quicktime');
  });

  it('accepts stored ZIP entries and a still-only package', () => {
    const archive = makeZip({ 'still.jpg': jpegOfSize(300) }, 0);
    const result = parseLivp(archive);
    expect(result?.still.byteLength).toBe(300);
    expect(result?.video).toBeUndefined();
  });

  it('chooses the largest valid still and video, ignoring metadata and unrelated files', () => {
    const small = jpegOfSize(100);
    const large = jpegOfSize(700);
    const video = new Uint8Array(1200);
    video.set(MP4);
    const archive = makeZip({
      '__MACOSX/photo.jpg': jpegOfSize(9000),
      '__MACOSX/._photo.jpg': jpegOfSize(8000),
      '._video.mov': video,
      'readme.txt': new Uint8Array(1000).fill(0x41),
      'small.jpg': small,
      'photo.JPG': large,
      'motion.mp4': video,
    });
    const result = parseLivp(archive);
    expect(result?.still.byteLength).toBe(700);
    expect(result?.video?.byteLength).toBe(1200);
    expect(result?.videoMime).toBe('video/mp4');
  });

  it('recognises a QuickTime brand for motion video', () => {
    const video = new Uint8Array(120);
    video.set(QUICKTIME);
    const result = parseLivp(makeZip({ 'photo.jpg': JPEG, 'motion.mov': video }));
    expect(result?.videoMime).toBe('video/quicktime');
  });

  it('rejects non-ZIP data, truncated archives and packages without a supported still', () => {
    expect(parseLivp(new Uint8Array(64))).toBeNull();
    expect(parseLivp(new TextEncoder().encode('not a live photo, just some text contents'))).toBeNull();
    const archive = makeZip({ 'photo.jpg': jpegOfSize(300), 'motion.mov': MP4 });
    expect(parseLivp(archive.subarray(0, archive.byteLength - 30))).toBeNull();
    expect(parseLivp(makeZip({ 'motion.mov': MP4, 'readme.txt': new Uint8Array(50) }))).toBeNull();
    expect(parseLivp(makeZip({ 'motion.mov': MP4, 'bad.jpg': new Uint8Array(500).fill(0x42) }))).toBeNull();
  });

});

describe('LIVP still preparation and pixel resampling', () => {
  it('passes through JPEG/PNG stills without needless transcoding', async () => {
    const jpeg = await prepareLiveStill(Buffer.from(jpegOfSize(512)));
    expect(jpeg?.sourceFormat).toBe('jpeg');
    expect(jpeg?.stillMime).toBe('image/jpeg');
    expect(jpeg?.small.equals(Buffer.from(jpeg.large))).toBe(true);
    const png = await prepareLiveStill(Buffer.from(PNG));
    expect(png?.sourceFormat).toBe('png');
    expect(png?.stillMime).toBe('image/png');
    expect(await prepareLiveStill(Buffer.from([1, 2, 3, 4]))).toBeNull();
  });

  it('averages a 2x2 RGBA block into its centre when downscaling', () => {
    const pixels = Uint8Array.from([
      0, 50, 100, 255,
      100, 150, 200, 255,
      200, 250, 0, 255,
      50, 100, 150, 255,
    ]);
    const scaled = resizeRgba(pixels, 2, 2, 1);
    expect(scaled.width).toBe(1);
    expect(scaled.height).toBe(1);
    expect([...scaled.data]).toEqual([88, 138, 113, 255]);
  });

  it('keeps the aspect ratio and caps the long side', () => {
    const scaled = resizeRgba(new Uint8Array(400 * 200 * 4).fill(255), 400, 200, 100);
    expect(scaled.width).toBe(100);
    expect(scaled.height).toBe(50);
    expect(scaled.data.byteLength).toBe(100 * 50 * 4);
  });

  it('extracts still and motion assets in one call', async () => {
    const archive = makeZip({ 'IMG_20261221_165512.jpg': JPEG, 'IMG_20261221_165512.mp4': MP4 });
    const assets = await extractLivePhoto(archive);
    expect(assets?.small).toEqual(Buffer.from(JPEG));
    expect(assets?.video).toEqual(Buffer.from(MP4));
    expect(assets?.videoMime).toBe('video/mp4');
    expect(await extractLivePhoto(new Uint8Array(64))).toBeNull();
  });
});
