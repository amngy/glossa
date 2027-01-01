import { fromBase64, toBase64 } from '../base64';

/** Samples as base64 of their little-endian f32 bytes (all supported platforms are little-endian). */
export const encodePcm = (pcm: Float32Array): string => toBase64(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));

export const decodePcm = (base64: string): Float32Array => new Float32Array(fromBase64(base64).buffer);
