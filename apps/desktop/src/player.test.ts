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
      resumed: async () => state.resumed,
      state: async () => state.media,
      inFront: async () => state.inFront,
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
    player.poll();
    await settle();
    expect(player.paused).toBe(true);
    state.resumed = true;
    state.now += 600;
    player.poll();
    await settle();
    expect(player.paused).toBe(false);
    expect(calls).toEqual(['pause']);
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
      player.poll();
      await settle();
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
    expect(calls).toEqual([]);
  });
});
