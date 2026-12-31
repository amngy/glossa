/** True in the desktop app, which shows some of the extension’s settings (apps/desktop/vite.config.ts). */
interface ImportMetaEnv {
  readonly DESKTOP?: boolean;
  /** Set for a test build, whose overlay scripts can look into. */
  readonly WXT_OPEN_OVERLAY?: string;
}
