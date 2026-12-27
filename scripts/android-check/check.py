"""Loads Glossa into Firefox for Android on an emulator and watches one YouTube video (#7).

Run by .github/workflows/android-check.yml. Writes screenshots and a report to the folder in argv[2].
"""
import base64
import json
import re
import subprocess
import sys
import time
import traceback
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options

ADDON, OUT, PACKAGE, VIDEO = sys.argv[1], Path(sys.argv[2]), sys.argv[3], sys.argv[4]
OUT.mkdir(parents=True, exist_ok=True)
report: dict = {'steps': []}


def step(name, value=None):
    print(f'== {name}: {value}', flush=True)
    report['steps'].append({'name': name, 'value': value})


def shot(driver, name):
    # The whole phone screen, as a person sees it (WebDriver screenshots fail for tabs in the background).
    path = OUT / f'{len(report["steps"]):02d}-{name}.png'
    with open(path, 'wb') as file:
        subprocess.run(['adb', 'exec-out', 'screencap', '-p'], stdout=file, check=False)
    step(f'screenshot {name}', path.name)


SKIP_LABELS = ['Cancel', 'Continue', 'Not now', 'Skip', 'Maybe later', 'No thanks', 'Got it', 'Close', 'Dismiss', 'Accept all', 'Reject all', 'Stay in Firefox', 'Don’t allow', "Don't allow"]


def tap_through(label, rounds=12):
    """Taps past Firefox's first-run cards and similar dialogs, using the on-screen labels."""
    for _ in range(rounds):
        subprocess.run(['adb', 'shell', 'uiautomator', 'dump', '/sdcard/ui.xml'], capture_output=True, check=False)
        xml = subprocess.run(['adb', 'exec-out', 'cat', '/sdcard/ui.xml'], capture_output=True, check=False).stdout.decode('utf-8', 'replace')
        hit = None
        for match in re.finditer(r'<node [^>]*>', xml):
            node = match.group(0)
            text = re.search(r' text="([^"]*)"', node)
            desc = re.search(r' content-desc="([^"]*)"', node)
            name = (text.group(1) if text else '') or (desc.group(1) if desc else '')
            if name in SKIP_LABELS:
                bounds = re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', node)
                if bounds:
                    x1, y1, x2, y2 = map(int, bounds.groups())
                    hit = (name, (x1 + x2) // 2, (y1 + y2) // 2)
                    break
        if not hit:
            time.sleep(2)
            continue
        step(f'{label}: tap', hit[0])
        subprocess.run(['adb', 'shell', 'input', 'tap', str(hit[1]), str(hit[2])], check=False)
        time.sleep(2)


def finger_tap(driver, find_js, label):
    """Taps the middle of an element with adb. find_js is a JS expression for the element, looked up right before the tap."""
    box = driver.execute_script(
        "const root = document.querySelector('glossa-overlay')?.shadowRoot; const el = " + find_js + ";"
        "if (!el) return null; const r = el.getBoundingClientRect();"
        "return [r.left + r.width / 2 + (window.mozInnerScreenX || 0), r.top + r.height / 2 + (window.mozInnerScreenY || 0), devicePixelRatio, r.left, r.right, window.mozInnerScreenY];"
    )
    if not box:
        step(f'tap {label}', 'element not found')
        return
    # What a finger at that point would land on (the overlay, or a page layer above it).
    stack = driver.execute_script(
        "const root = document.querySelector('glossa-overlay')?.shadowRoot; const el = " + find_js + ";"
        "if (!el) return null; const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;"
        "const name = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\\s+/).slice(0, 3).join('.') : '') + ' z=' + getComputedStyle(e).zIndex;"
        "return { page: document.elementsFromPoint(x, y).slice(0, 6).map(name), overlay: root ? root.elementsFromPoint(x, y).slice(0, 3).map(name) : null };"
    )
    step(f'under {label}', stack)
    x, y = round(box[0] * box[2]), round(box[1] * box[2])
    step(f'tap {label}', {'screen': [x, y], 'cssLeftRight': [round(box[3]), round(box[4])], 'innerScreenY': box[5]})
    subprocess.run(['adb', 'shell', 'input', 'tap', str(x), str(y)], check=False)
    time.sleep(0.5)
    shot(driver, f'just-after-tap-{label.split(",")[0].replace(" ", "-").lower()}')
    step(f'after tap {label}', driver.execute_script(
        "const p = document.getElementById('movie_player'); const root = document.querySelector('glossa-overlay')?.shadowRoot;"
        "const t = root?.querySelector('.glossa-toolbar');"
        "return { playerClass: p?.className, paused: document.querySelector('video')?.paused, card: !!root?.querySelector('.glossa-card'), toolbar: t ? getComputedStyle(t).visibility : null };"
    ))


def push_subtitles():
    """Writes a WebVTT file with a line every 4 s into Firefox's own folder on the phone, where it may read it."""
    lines = ['WEBVTT', '']
    for i in range(0, 75):
        start, end = i * 4, i * 4 + 3.5
        stamp = lambda t: f'00:{int(t // 60):02d}:{t % 60:06.3f}'
        lines += [f'{stamp(start)} --> {stamp(end)}', f'Line {i + 1}: we are never going to give this up', '']
    local = OUT / 'test.vtt'
    local.write_text('\n'.join(lines))
    target = f'/data/data/{PACKAGE}/cache/glossa-test.vtt'
    subprocess.run(['adb', 'push', str(local), '/data/local/tmp/glossa-test.vtt'], check=False)
    owner = subprocess.run(['adb', 'shell', 'stat', '-c', '%u', f'/data/data/{PACKAGE}'], capture_output=True, text=True).stdout.strip()
    subprocess.run(['adb', 'shell', f'cp /data/local/tmp/glossa-test.vtt {target} && chown {owner}:{owner} {target} && chmod 644 {target}'], check=False)
    return target


STATE_JS = r"""
const host = document.querySelector('glossa-overlay');
const root = host && host.shadowRoot;
const video = document.querySelector('#movie_player video') || document.querySelector('video');
const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; };
return {
  url: location.href,
  title: document.title,
  viewport: [innerWidth, innerHeight, devicePixelRatio],
  moviePlayer: !!document.getElementById('movie_player'),
  moviePlayerClass: document.getElementById('movie_player')?.className ?? null,
  chromeBottom: !!document.querySelector('#movie_player .ytp-chrome-bottom'),
  playerBox: box(document.getElementById('movie_player')),
  glossaActive: document.documentElement.hasAttribute('data-glossa-active'),
  overlayHost: !!host,
  overlayHostBox: box(host),
  overlayText: root ? root.textContent.slice(0, 400) : null,
  words: root ? root.querySelectorAll('.glossa-word').length : 0,
  lineBox: box(root && root.querySelector('.glossa-line')),
  toolbarBox: box(root && root.querySelector('.glossa-toolbar')),
  toolbarVisible: root && root.querySelector('.glossa-toolbar') ? getComputedStyle(root.querySelector('.glossa-toolbar')).visibility : null,
  toolbarButtons: root ? [...root.querySelectorAll('.glossa-toolbar button')].map((b) => b.getAttribute('aria-label')) : [],
  card: root && root.querySelector('.glossa-card') ? root.querySelector('.glossa-card').textContent.slice(0, 300) : null,
  cardBox: box(root && root.querySelector('.glossa-card')),
  video: video ? { time: video.currentTime, paused: video.paused, muted: video.muted, duration: video.duration, box: box(video) } : null,
  ytCaptions: !!document.querySelector('.ytp-caption-window-container, .caption-window'),
  bodyStart: document.body ? document.body.innerText.slice(0, 120) : null,
  yt: (() => {
    // Page objects need wrappedJSObject from a WebDriver script.
    const w = window.wrappedJSObject || window;
    const p = w.document.getElementById('movie_player');
    if (!p) return null;
    const out = { api: {} };
    for (const name of ['getPlayerResponse', 'getVideoData', 'loadModule', 'getOption', 'setOption']) out.api[name] = typeof p[name];
    try {
      const tracks = p.getPlayerResponse?.()?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? null;
      out.responseTracks = tracks ? tracks.length : null;
      out.firstTrack = tracks && tracks[0] ? JSON.parse(JSON.stringify({ lang: tracks[0].languageCode, kind: tracks[0].kind, vss: tracks[0].vssId })) : null;
    } catch (e) { out.responseError = String(e); }
    try { out.optionTracklist = JSON.parse(JSON.stringify(p.getOption?.('captions', 'tracklist') ?? null)); } catch (e) { out.optionError = String(e); }
    try { out.optionTrack = JSON.parse(JSON.stringify(p.getOption?.('captions', 'track') ?? null)); } catch (e) {}
    out.fetchPatched = !/\[native code\]/.test(String(w.fetch));
    out.timedtextRequests = performance.getEntriesByType('resource').filter((e) => /timedtext|caption/.test(e.name)).map((e) => e.initiatorType + ' ' + e.name.slice(0, 160));
    return out;
  })(),
};
"""


def state(driver, label):
    try:
        value = driver.execute_script(STATE_JS)
    except Exception as error:  # noqa: BLE001
        value = {'error': repr(error)}
    step(f'state {label}', value)
    return value


class AndroidOptions(Options):
    # Selenium 4 no longer sends androidPackage, so set it here.
    def to_capabilities(self):
        caps = super().to_capabilities()
        # YouTube keeps asking to send notifications; block them so the prompt doesn't cover the player.
        caps['moz:firefoxOptions'] = {'androidPackage': PACKAGE, 'prefs': {'permissions.default.desktop-notification': 2}}
        caps.pop('moz:debuggerAddress', None)
        return caps


def main():
    options = AndroidOptions()
    # YouTube never quite finishes loading; don't wait for it.
    options.page_load_strategy = 'none'
    # geckodriver is started by run.sh, so its own log survives a failed start.
    driver = webdriver.Remote('http://127.0.0.1:4444', options=options)
    try:
        step('browser', driver.capabilities.get('browserVersion'))
        time.sleep(3)
        tap_through('first run')
        shot(driver, 'after-first-run')
        # webdriver.Remote lacks install_addon, so call geckodriver's endpoint directly.
        driver.command_executor.add_command('installAddon', 'POST', '/session/$sessionId/moz/addon/install')
        addon = base64.b64encode(Path(ADDON).read_bytes()).decode()
        addon_id = driver.execute('installAddon', {'addon': addon, 'temporary': True})['value']
        step('addon installed', addon_id)
        time.sleep(3)
        # Installing opens the settings page in a tab; go back to the first one.
        handles = driver.window_handles
        step('window handles', len(handles))
        # The settings page opens in a new tab in front; open YouTube in another new tab, which comes to the front.
        tap_through('after install', rounds=4)
        driver.switch_to.new_window('tab')
        time.sleep(2)
        shot(driver, 'after-install')

        driver.get(f'https://m.youtube.com/watch?v={VIDEO}')
        time.sleep(15)
        tap_through('youtube dialogs', rounds=3)
        shot(driver, 'youtube-loaded')
        state(driver, 'loaded')

        # Start playback with a real tap on the player (autoplay with sound is blocked).
        for attempt in range(3):
            info = driver.execute_script("const v = document.querySelector('video'); return v ? {paused: v.paused, t: v.currentTime} : null")
            if info and not info['paused'] and info['t'] > 0:
                break
            try:
                target = driver.find_element(By.CSS_SELECTOR, '#movie_player, .player-container, video')
                target.click()
            except Exception as error:  # noqa: BLE001
                step('tap player failed', repr(error))
            time.sleep(3)
            try:
                driver.find_element(By.CSS_SELECTOR, 'button.ytp-large-play-button, .ytp-large-play-button, button[aria-label*="Play"]').click()
            except Exception:  # noqa: BLE001
                pass
            time.sleep(2)
            shot(driver, f'play-attempt-{attempt}')
        if not info or info['paused']:
            step('fallback', 'muted play() from script')
            driver.execute_script("const v = document.querySelector('video'); if (v) { v.muted = true; v.play(); }")
        time.sleep(15)
        tap_through('while playing', rounds=2)
        shot(driver, 'playing')
        s = state(driver, 'playing')

        # Turn on YouTube's captions if Glossa found none yet (the player only fetches them when asked).
        if not s.get('words'):
            driver.execute_script("const p = document.getElementById('movie_player'); try { p.loadModule && p.loadModule('captions'); p.setOption && p.setOption('captions', 'track', {languageCode: 'en'}); } catch (e) {}")
            time.sleep(12)
            shot(driver, 'after-captions-on')
            s = state(driver, 'after-captions-on')

        # Ask the page hook what it saw: listen to its messages, then ask it for the tracks and to replay captions.
        bridge = driver.execute_async_script(r"""
const done = arguments[arguments.length - 1];
const log = [];
window.addEventListener('message', (e) => {
  const d = e.data || {};
  if (typeof d.source !== 'string' || !d.source.startsWith('glossa:')) return;
  log.push({ source: d.source, type: d.type, url: d.url ? String(d.url).slice(0, 200) : undefined, videoId: d.videoId,
    tracks: d.tracks ? d.tracks.map((t) => t.languageCode + '/' + (t.kind || '')) : undefined, bodyLength: d.body ? d.body.length : undefined });
});
for (const type of ['get-tracks', 'replay']) window.postMessage({ source: 'glossa:youtube-extension', type }, location.origin);
setTimeout(() => done(log), 4000);
""")
        step('page hook messages', bridge)
        overlay_text = driver.execute_script("""
const root = document.querySelector('glossa-overlay')?.shadowRoot;
if (!root) return null;
const clone = root.querySelector('.glossa-root')?.cloneNode(true);
if (!clone) return null;
clone.querySelectorAll('style').forEach((s) => s.remove());
return { text: clone.textContent.slice(0, 500), selects: [...root.querySelectorAll('select')].map((s) => [s.getAttribute('aria-label'), [...s.options].map((o) => o.textContent)]) };
""")
        step('overlay text', overlay_text)

        # YouTube sends empty caption files to an automated browser, so load a subtitle file with Glossa's file button.
        if not driver.execute_script("return document.querySelector('glossa-overlay')?.shadowRoot?.querySelectorAll('.glossa-word').length || 0"):
            device_path = push_subtitles()
            try:
                file_input = driver.find_element(By.CSS_SELECTOR, 'glossa-overlay').shadow_root.find_element(By.CSS_SELECTOR, 'input[type=file]')
                file_input.send_keys(device_path)
                time.sleep(4)
                step('loaded subtitle file', device_path)
                shot(driver, 'after-file')
                state(driver, 'after-file')
            except Exception:  # noqa: BLE001
                step('subtitle file failed', traceback.format_exc()[-1500:])

        # Where the mobile page puts its tap layer relative to the player (#7).
        step('mobile layout', driver.execute_script(r"""
const name = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/).slice(0, 4).join('.') : '');
const describe = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return name(e) + ` [${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)}x${Math.round(r.height)}] pos=${cs.position} z=${cs.zIndex}`; };
const chain = (e) => { const out = []; for (let n = e; n && n !== document.body; n = n.parentElement) out.push(describe(n)); return out; };
const overlay = document.getElementById('player-control-overlay');
return {
  player: chain(document.getElementById('movie_player')),
  controlOverlay: overlay ? chain(overlay) : null,
  controlOverlayClass: overlay?.className,
  controlOverlayChildren: overlay ? [...overlay.children].map(describe) : null,
};
"""))
        finger_tap(driver, "document.querySelector('#movie_player video')", 'video, to show the controls')
        step('controls after a tap', driver.execute_script("const o = document.getElementById('player-control-overlay'); return { cls: o?.className, children: o ? [...o.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().height > 0).slice(0, 12).map((e) => e.tagName.toLowerCase() + '.' + String(e.className).trim().split(/\\s+/).slice(0, 3).join('.')) : null }"))
        time.sleep(5)
        step('controls 5 s later', driver.execute_script("return document.getElementById('player-control-overlay')?.className"))

        # Which requests does the mobile player make when the caption track changes?
        requests = driver.execute_async_script(r"""
const done = arguments[arguments.length - 1];
const w = window.wrappedJSObject || window;
performance.setResourceTimingBufferSize(5000);
performance.clearResourceTimings();
const p = w.document.getElementById('movie_player');
// Note how the player reads caption responses.
const seen = [];
const send = w.XMLHttpRequest.prototype.send;
w.XMLHttpRequest.prototype.send = function (...args) {
  this.addEventListener('loadend', () => {
    if (!/timedtext/.test(this.responseURL)) return;
    let sample = null;
    try { sample = this.responseType === '' || this.responseType === 'text' ? this.responseText.slice(0, 120) : String(this.response).slice(0, 120); } catch (e) { sample = 'unreadable: ' + e; }
    seen.push({ url: this.responseURL, status: this.status, responseType: this.responseType, sample });
  });
  return send.apply(this, args);
};
try { p.setOption('captions', 'track', w.JSON.parse('{"languageCode":"ja"}')); } catch (e) {}
setTimeout(() => {
  const names = performance.getEntriesByType('resource').map((e) => e.initiatorType + ' ' + e.name);
  done({ count: names.length, xhr: seen, timedtext: names.filter((n) => /timedtext/.test(n)) });
}, 8000);
""")
        step('requests after switching to ja', requests)
        shot(driver, 'after-ja')

        # Tap a word.
        try:
            host = driver.find_element(By.CSS_SELECTOR, 'glossa-overlay')
            root = host.shadow_root
            words = root.find_elements(By.CSS_SELECTOR, '.glossa-word')
            step('words found', len(words))
            tap_through('before tapping', rounds=2)
            if words:
                # A real finger tap through Android, not a WebDriver click, so touch handling is what's tested.
                finger_tap(driver, "root.querySelectorAll('.glossa-word')[1]", 'word')
                time.sleep(3)
                shot(driver, 'word-card')
                state(driver, 'word-card')
                # Record which events a tap produces, and whether anything cancels them.
                driver.execute_script("""
window.__glossaEvents = [];
const saved = [];
for (const type of ['touchstart', 'touchend', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click']) {
  window.addEventListener(type, (e) => { saved.push(e); }, { capture: true });
}
window.__glossaEventsDump = () => saved.map((e) => e.type + (e.defaultPrevented ? ' prevented' : '') + ' ' + (e.composedPath()[0]?.tagName || '').toLowerCase());
""")
                finger_tap(driver, "root.querySelector('.glossa-card button[aria-label=Close]')", 'close button of the card')
                step('events of the close tap', driver.execute_script("return window.__glossaEventsDump()"))
                # The emulator sometimes drops a tap (no touch event reaches the page at all); try once more.
                if driver.execute_script("return !!document.querySelector('glossa-overlay').shadowRoot.querySelector('.glossa-card')"):
                    finger_tap(driver, "root.querySelector('.glossa-card button[aria-label=Close]')", 'close button again')
                    step('events of the second close tap', driver.execute_script("return window.__glossaEventsDump()"))
                time.sleep(2)
            # On the phone the toolbar shows while the video is paused. Closing the card should have resumed it.
            driver.execute_script("document.querySelector('#movie_player video').pause()")
            time.sleep(1.5)
            shot(driver, 'paused-toolbar')
            # Toolbar: replay and next line.
            for label in ['Next line', 'Previous line', 'Replay line']:
                # The toolbar shows while paused, and a line button plays on, so pause before each one.
                driver.execute_script("document.querySelector('#movie_player video').pause()")
                time.sleep(1.5)
                state(driver, f'before {label}')
                before = driver.execute_script("return document.querySelector('video').currentTime")
                finger_tap(driver, f"root.querySelector('.glossa-toolbar button[aria-label=\\'{label}\\']')", label)
                time.sleep(2)
                after = driver.execute_script("return document.querySelector('video').currentTime")
                step(f'button {label}', {'before': before, 'after': after})
                shot(driver, f'after-{label.replace(" ", "-").lower()}')
        except Exception as error:  # noqa: BLE001
            step('overlay interaction failed', traceback.format_exc())

        # Landscape and fullscreen-ish: rotate via JS is not possible; record the final state.
        time.sleep(5)
        shot(driver, 'final')
        state(driver, 'final')
    except Exception:  # noqa: BLE001
        step('fatal', traceback.format_exc())
        shot(driver, 'fatal')
    finally:
        (OUT / 'report.json').write_text(json.dumps(report, indent=2))
        driver.quit()


main()
