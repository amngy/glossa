import { describe, expect, it } from 'vitest';
import { PcPlayer, type MediaState } from './player';

const settle = () => new Promise((resolve) => setTimeout(resolve));

function setup(canPause = true) {
  const calls: string[] = [];
  const state = { now: 1000, resumed: false, media: 'playing' as MediaState, inFront: '1 Video' };
  const player = new PcPlayer(
    {
      pause: async () => (calls.push('pause'), canPause),
      resume: async () => void calls.push('resume'),
      watch: (on) => void calls.push(on ? 'watch' : 'unwatch'),
      news: () => ({ resumed: state.resumed, state: state.media, inFront: state.inFront }),
    },
    () => state.now,
  );
  return { calls, state, player };
}

describe('PcPlayer', () => {
  it('follows the clock and stops while paused', async () => {
    const { calls, state, player } = setup();
    state.now = 3000;
    expect(player.currentTime).toBe(2);
    player.pause();
    await settle();
    state.now = 9000;
    expect(player.currentTime).toBe(2);
    expect(player.onlyHeld).toBe(false);
    await player.play();
    expect(player.currentTime).toBe(2);
    state.now = 10_000;
    expect(player.currentTime).toBe(3);
    expect(calls).toEqual(['pause', 'resume']);
  });

  it('only holds the line when the app can’t be paused, and never presses play then', async () => {
    const { calls, state, player } = setup(false);
    player.pause();
    expect(player.onlyHeld).toBe(false);
    await settle();
    expect(player.onlyHeld).toBe(true);
    state.now = 9000;
    await player.play();
    expect(player.currentTime).toBe(8);
    expect(calls).toEqual(['pause']);
  });

  it('resumes the app when the viewer moved on before it had paused', async () => {
    const { calls, player } = setup();
    player.pause();
    await player.play();
    await settle();
    expect(calls).toEqual(['pause', 'resume']);
    expect(player.paused).toBe(false);
  });

  it('goes on when the viewer presses play in the app', async () => {
    const { calls, state, player } = setup();
    player.pause();
    await settle();
    player.follow(true);
    expect(player.paused).toBe(true);
    state.resumed = true;
    player.follow(true);
    expect(player.paused).toBe(false);
    expect(calls).toEqual(['pause', 'watch']);
  });

  it('shows an earlier line and stays there', async () => {
    const { state, player } = setup();
    state.now = 61_000;
    player.showTime(12);
    state.now = 70_000;
    expect(player.currentTime).toBe(12);
    await player.play();
    expect(player.currentTime).toBe(69);
  });

  it('stops while the viewer has paused the app itself', async () => {
    const { calls, state, player } = setup();
    const poll = async () => {
      state.now += 1000;
      player.follow(true);
    };
    // Something that was paused all along isn't what is heard.
    state.media = 'paused';
    await poll();
    expect(player.paused).toBe(false);
    state.media = 'playing';
    await poll();
    state.media = 'paused';
    await poll();
    expect(player.paused).toBe(true);
    const time = player.currentTime;
    expect(player.appStoppedAt).toBe(time);
    // Out of the way in another tab, back with the video; Glossa's own windows don't count.
    for (const [inFront, away] of [['1 Mail', true], ['1 (2) Video', false], ['', false], ['2 Notes', true]] as const) {
      state.inFront = inFront;
      await poll();
      expect(player.away).toBe(away);
    }
    state.now += 60_000;
    await poll();
    expect(player.currentTime).toBe(time);
    state.media = 'playing';
    await poll();
    expect(player.paused).toBe(false);
    expect(player.currentTime).toBe(time);
    expect(player.away).toBe(false);
    expect(calls).toEqual(['watch']);
  });

  it('looks what plays only while it listens or holds a line', async () => {
    const { calls, player } = setup();
    player.follow(false);
    expect(calls).toEqual([]);
    player.follow(true);
    player.follow(true);
    player.follow(false);
    player.pause();
    player.follow(false);
    await player.play();
    player.follow(false);
    expect(calls).toEqual(['watch', 'unwatch', 'pause', 'watch', 'resume', 'unwatch']);
  });
});
