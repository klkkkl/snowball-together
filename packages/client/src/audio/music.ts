import type { AudioEngine } from './engine.ts';

/*
 * 背景音乐：一段 8 小节、轻快的冬日小调，现场合成，循环播放。
 * 四个声部：八音盒般的铃音旋律、柔和的和弦铺底、拨弦低音、雪橇铃。
 * 音符用 MIDI 编号书写（60 是中央 C），0 表示这一拍休止。
 */

const BPM = 104;
const STEP = 60 / BPM / 2;
const STEPS_PER_BAR = 8;

// prettier-ignore
const MELODY = [
  76, 0, 79, 0, 84, 0, 79, 76,
  81, 0, 76, 0, 84, 0, 81, 0,
  77, 0, 81, 0, 84, 81, 77, 0,
  79, 0, 83, 0, 86, 0, 83, 79,
  88, 0, 86, 84, 79, 0, 76, 0,
  79, 0, 83, 0, 88, 0, 83, 0,
  81, 84, 89, 0, 88, 0, 84, 81,
  79, 0, 86, 0, 83, 0, 79, 0,
];

/** 每小节的和弦：[低音, 和弦的三个音] */
const BARS: ReadonlyArray<readonly [number, readonly number[]]> = [
  [48, [60, 64, 67]],
  [45, [57, 60, 64]],
  [41, [53, 57, 60]],
  [43, [55, 59, 62]],
  [48, [60, 64, 67]],
  [52, [52, 55, 59]],
  [41, [53, 57, 60]],
  [43, [55, 59, 62]],
];

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

export class Music {
  private readonly e: AudioEngine;
  private step = 0;
  private nextTime = 0;

  constructor(engine: AudioEngine) {
    this.e = engine;
  }

  /** 把 until（音频时钟）之前该响的音符都排好。由定时器每隔几十毫秒调用一次。 */
  schedule(until: number): void {
    const now = this.e.now;
    // 页面被切到后台再回来时不去补播落下的音符
    if (this.nextTime < now) this.nextTime = now + 0.03;
    while (this.nextTime < until) {
      this.playStep(this.step, this.nextTime - now);
      this.step = (this.step + 1) % MELODY.length;
      this.nextTime += STEP;
    }
  }

  private playStep(step: number, delay: number): void {
    const out = this.e.music;
    const inBar = step % STEPS_PER_BAR;
    const [bass, chord] = BARS[Math.floor(step / STEPS_PER_BAR)]!;

    const note = MELODY[step]!;
    if (note > 0) {
      const f = hz(note);
      this.e.tone(out, 0.85, { f0: f, gain: 0.15, delay });
      this.e.tone(out, 0.22, { f0: f * 3, gain: 0.03, delay });
      this.e.tone(out, 0.4, { type: 'triangle', f0: f * 2, gain: 0.022, delay });
    }

    if (inBar === 0) {
      for (const n of chord) {
        this.e.tone(out, STEP * STEPS_PER_BAR * 1.05, { type: 'triangle', f0: hz(n), gain: 0.035, attack: 0.5, delay });
      }
    }
    if (inBar === 0 || inBar === 4) {
      this.e.tone(out, 0.42, { type: 'triangle', f0: hz(bass), gain: 0.15, delay });
    } else if (inBar === 6) {
      this.e.tone(out, 0.3, { type: 'triangle', f0: hz(bass + 7), gain: 0.1, delay });
    }

    // 雪橇铃：每个八分音符都响，正拍重一点
    this.e.noise(out, 0.05, { type: 'highpass', f0: 7500, gain: inBar % 2 === 0 ? 0.04 : 0.02, delay });
    if (inBar % 2 === 0) this.e.tone(out, 0.06, { f0: 5200, gain: 0.008, delay });
  }
}
