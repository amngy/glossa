import { useEffect } from 'preact/hooks';
import { getVideoSites } from '@/lib/site-list';
import { removeVideoSite, watchVideoSites } from '@/lib/video-sites';
import { Section } from './field';
import { useKept } from './kept';

/** Sites where subtitles for any video start on their own, chosen from the toolbar popup. */
export function VideoSites() {
  const [sites, setSites] = useKept<string[]>('sites', []);
  useEffect(() => {
    void getVideoSites().then(setSites);
    return watchVideoSites(setSites);
  }, []);

  return (
    <Section
      title="Other sites"
      intro={
        <>
          Glossa works on YouTube by itself. On any other page with a video, click Glossa’s toolbar button and choose{' '}
          <strong>Subtitles for the video on this page</strong>. It uses the video’s own subtitles, or a .srt or .vtt
          file you load. Choose <strong>Always on</strong> there to start it on a site by itself.
        </>
      }
    >
      {sites.length === 0 ? (
        <p class="muted">No sites yet.</p>
      ) : (
        <ul class="sites">
          {sites.map((site) => (
            <li key={site}>
              <span>{site.replace(/\/\*$/, '')}</span>
              <button class="button small-button" onClick={() => void removeVideoSite(site)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
