import { describe, expect, it } from 'vitest';
import { Endpointer, formatWebVtt, HeardSpans, parseTextSubtitles, ReadinessGate } from '../src';

describe('ReadinessGate', () => {
  it('pauses for a line that is not ready and plays once it is', () => {
    const gate = new ReadinessGate();
    expect(gate.update(0, 5, true, true)).toBeNull();
    expect(gate.update(100, 5.1, false, true)).toBe('pause');
    expect(gate.update(200, 5.1, false, false)).toBeNull();
    expect(gate.update(600, 5.1, true, false)).toBe('resume');
    expect(gate.waiting).toBe(false);
  });

  it('waits at most maxWait, then not again until the cooldown has played', () => {
    const gate = new ReadinessGate({ maxWait: 1500, cooldown: 10 });
    expect(gate.update(0, 20, false, true)).toBe('pause');
    expect(gate.update(1400, 20, false, false)).toBeNull();
    expect(gate.update(1500, 20, false, false)).toBe('resume');
    expect(gate.update(1600, 20.1, false, true)).toBeNull();
    expect(gate.update(5000, 29, false, true)).toBeNull();
    expect(gate.update(6000, 30, false, true)).toBe('pause');
  });

  it('waits again at once when the lines caught up or the viewer went back', () => {
    const gate = new ReadinessGate({ maxWait: 1000 });
    gate.update(0, 20, false, true);
    expect(gate.update(1000, 20, false, false)).toBe('resume');
    expect(gate.update(1100, 21, true, true)).toBeNull();
    expect(gate.update(1200, 22, false, true)).toBe('pause');

    const back = new ReadinessGate({ maxWait: 1000 });
    back.update(0, 20, false, true);
    back.update(1000, 20, false, false);
    expect(back.update(1100, 10, false, true)).toBe('pause');
  });

  it('lets the viewer play through a wait', () => {
    const gate = new ReadinessGate();
    expect(gate.update(0, 5, false, true)).toBe('pause');
    expect(gate.update(300, 5, false, true)).toBeNull();
    expect(gate.waiting).toBe(false);
    expect(gate.update(400, 6, false, true)).toBeNull();
  });
});

describe('Endpointer.settled', () => {
  it('moves past silence but stops at the start of an unfinished utterance', () => {
    const rate = 16000;
    const endpointer = new Endpointer({ next: (frame) => Math.min(1, Math.max(...frame) * 4) });
    endpointer.push(new Float32Array(rate));
    expect(endpointer.settled / rate).toBeGreaterThan(0.95);
    endpointer.push(Float32Array.from({ length: rate }, (_, i) => 0.2 * Math.sin(i * 0.3)));
    // The utterance started about 1 s in (less the pre-roll) and hasn't ended.
    expect(endpointer.settled / rate).toBeGreaterThan(0.7);
    expect(endpointer.settled / rate).toBeLessThanOrEqual(1);
    endpointer.push(new Float32Array(rate));
    expect(endpointer.settled / rate).toBeGreaterThan(2.9);
  });
});

describe('HeardSpans.addSpan', () => {
  it('joins touching spans', () => {
    const spans = new HeardSpans();
    spans.addSpan(0, 10);
    spans.addSpan(20, 30);
    expect(spans.covers(15)).toBe(false);
    spans.addSpan(10, 20);
    expect(spans.covers(15)).toBe(true);
    expect(spans.covers(29.5, 1)).toBe(false);
  });
});

describe('formatWebVtt', () => {
  it('writes cues that parse back', () => {
    const vtt = formatWebVtt(
      [
        { start: 1.5, end: 3.25, text: 'Hola.' },
        { start: 3661.001, end: 3662, text: 'a --> b\n\nc' },
        { start: 4000, end: 4001, text: '  ' },
      ],
    );
    expect(vtt.startsWith('WEBVTT\n\n00:00:01.500 --> 00:00:03.250\nHola.\n\n01:01:01.001 --> 01:01:02.000\n')).toBe(true);
    const back = parseTextSubtitles(vtt);
    expect(back).toHaveLength(2);
    expect(back[0]).toMatchObject({ start: 1.5, end: 3.25, text: 'Hola.' });
    expect(back[1]!.text).toBe('a - -> b\nc');
  });
});
