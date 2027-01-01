import { releaseOrigins } from '@/lib/site-list';
import { TRANSLATION_MODEL_ORIGINS } from '@/lib/translation-models';
import { isLastDownload } from './downloads';

/** Once nothing else downloads, also after a failure: the access to GitHub that downloads asked for is given back. */
export async function giveBackAccess(): Promise<void> {
  if (isLastDownload()) await releaseOrigins(TRANSLATION_MODEL_ORIGINS);
}
