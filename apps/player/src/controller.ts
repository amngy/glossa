import { languageFromFileName } from '@glossa/core';
import { VideoController } from '@/entrypoints/video.content/controller';

/** Subtitle files the player opens; the rest are treated as videos. */
export const SUBTITLE_FILE = /\.(srt|vtt|ass|ssa|ttml|dfxp|xml)$/i;

/**
 * The extension's controller for any HTML5 video, on the player's own video element. Subtitle files
 * opened with the video are added like the files a site downloads: one in another language is shown,
 * and one in the viewer's language becomes the translation.
 */
export class PlayerController extends VideoController {
  /** The title here is the file's name, which stays on the device. */
  override videoTitle(): string {
    return '';
  }

  private title = '';
  private fileCount = 0;

  /** Starts a new video: its subtitles are the ones opened with it. */
  newVideo(title: string): void {
    this.title = title;
    this.clearSiteFiles();
  }

  /** Reads a subtitle file and adds it to the current video. Errors show in the overlay's toolbar. */
  async addSubtitleFile(file: File): Promise<void> {
    const track = await this.readSubtitleFile(file);
    if (!track) return;
    // The language is only certain when the file name says it (`movie.ja.srt`); otherwise the toolbar offers to correct it.
    this.addSiteFile(`file:${++this.fileCount}:${file.name}`, track, !languageFromFileName(file.name));
  }

  protected override source(): { url: string; title: string } {
    // The video is a file on this device, so there's no link to save with a word.
    return { url: '', title: this.title || document.title };
  }
}
