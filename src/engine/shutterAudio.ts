/**
 * Web Audio mechanical camera sound synthesizer:
 *  - Two-curtain focal-plane mechanical shutter click
 *  - Subtle knurled dial detent tick
 */
let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) audioCtx = new Ctor();
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playShutterSound(muted: boolean): void {
  if (muted) return;
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;

  // Curtain 1: crisp metallic transient
  triggerCurtain(ctx, now, 1650, 0.042, 0.34);
  // Curtain 2: slightly softer closing thud 48ms later
  triggerCurtain(ctx, now + 0.048, 920, 0.055, 0.24);
}

function triggerCurtain(
  ctx: AudioContext,
  startTime: number,
  filterFreq: number,
  duration: number,
  gainPeak: number
): void {
  const sampleCount = Math.floor(ctx.sampleRate * duration);
  const noiseBuf = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
  const data = noiseBuf.getChannelData(0);
  for (let i = 0; i < sampleCount; i++) {
    const env = Math.exp((-i / sampleCount) * 7.5);
    data[i] = (Math.random() * 2 - 1) * env;
  }

  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuf;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(filterFreq, startTime);
  filter.Q.setValueAtTime(1.4, startTime);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(gainPeak, startTime);
  gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

  noise.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  noise.start(startTime);

  // Subtle mechanical body resonance thump
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(185, startTime);
  osc.frequency.exponentialRampToValueAtTime(62, startTime + 0.032);
  const oscGain = ctx.createGain();
  oscGain.gain.setValueAtTime(gainPeak * 0.45, startTime);
  oscGain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.035);
  osc.connect(oscGain);
  oscGain.connect(ctx.destination);
  osc.start(startTime);
  osc.stop(startTime + 0.038);
}

export function playDialTick(muted: boolean): void {
  if (muted) return;
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(2400, now);
  osc.frequency.exponentialRampToValueAtTime(880, now + 0.012);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.06, now);
  gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.014);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.016);
}

/**
 * Crisp self-timer countdown beep (higher pitch on final second).
 */
export function playTimerBeep(muted: boolean, isFinal = false): void {
  if (muted) return;
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(isFinal ? 1320 : 880, now);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.09, now);
  gain.gain.exponentialRampToValueAtTime(0.0008, now + (isFinal ? 0.14 : 0.08));

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + (isFinal ? 0.15 : 0.09));
}
