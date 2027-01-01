/** How Gemma in Glossa's Windows app is (app-gemma.ts). */
export type AppGemmaState =
  /** Firefox hasn't asked the viewer yet. */
  | 'no-permission'
  | 'no-app'
  /** From before it shared Gemma. */
  | 'old-app'
  | 'unsupported'
  /** Not downloaded. */
  | 'missing'
  /** Downloaded; it's loaded when it's needed. */
  | 'ready'
  | 'loading'
  | 'loaded';

export interface AppGemmaStatus {
  state: AppGemmaState;
  /** How long a line took the last time. */
  ms?: number | null;
  /** Too slow for subtitles on this PC. */
  slow?: boolean;
  /** Why it couldn't be loaded the last time. */
  problem?: string | null;
}
