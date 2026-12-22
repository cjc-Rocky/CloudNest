declare module 'heic-decode' {
  interface HeicDecodeResult {
    width: number;
    height: number;
    data: Uint8ClampedArray;
  }

  export default function decode(options: { buffer: Uint8Array }): Promise<HeicDecodeResult>;
}
