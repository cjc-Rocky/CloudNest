declare module 'heic-decode' {
  interface HeicDecodeResult {
    width: number;
    height: number;
    data: Uint8ClampedArray;
  }

  interface HeicDecodedImage {
    width: number;
    height: number;
    decode(): Promise<HeicDecodeResult>;
  }

  interface HeicDecodedImages extends Array<HeicDecodedImage> {
    dispose(): void;
  }

  interface HeicDecoder {
    (options: { buffer: Uint8Array }): Promise<HeicDecodeResult>;
    all(options: { buffer: Uint8Array }): Promise<HeicDecodedImages>;
  }

  const decode: HeicDecoder;
  export default decode;
}
