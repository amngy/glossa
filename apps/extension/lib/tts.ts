/** Between the offscreen document and the worker that speaks with the offline voice pack. */
export interface TtsWorkerRequest {
  id: number;
  /** Tagged pieces of text, spoken in order (see `packVoiceInput`). */
  pieces: string[];
  /** See `SPEECH_RATES`. */
  speed: number;
}

export type TtsWorkerReply = { id: number } & ({ audio: Float32Array; sampleRate: number; last: boolean } | { error: string });
