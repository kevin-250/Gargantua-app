import type { AttentionKind } from '../../shared/attention';

// Short synthesized chimes, one per event, so they are told apart without looking. No audio files to bundle.
const NOTES: Record<AttentionKind, number[]> = {
  'needs-input': [660, 880], // rising: asks something
  finished: [784, 1047, 1319], // bright arpeggio
  error: [440, 311], // falling
};

let ctx: AudioContext | null = null;

export function playAttentionSound(kind: AttentionKind, volume: number) {
  if (!(volume > 0)) return; // also skips NaN
  ctx ??= new AudioContext();
  const t0 = ctx.currentTime;
  NOTES[kind].forEach((hz, i) => {
    const osc = ctx!.createOscillator();
    const gain = ctx!.createGain();
    const t = t0 + i * 0.12;
    osc.type = 'sine';
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.25 * Math.min(1, volume), t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    osc.connect(gain).connect(ctx!.destination);
    osc.start(t);
    osc.stop(t + 0.4);
  });
}
