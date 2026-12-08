import { AudioEngine } from './engine.ts';
import type { Point3 } from './engine.ts';
import { Music } from './music.ts';
import { Sfx } from './sfx.ts';

export { AudioEngine } from './engine.ts';
export { Music } from './music.ts';
export { Sfx } from './sfx.ts';

const LOOKAHEAD = 0.35;
const TICK_MS = 80;

/**
 * 游戏里使用音频的唯一入口。
 * 浏览器要求在用户操作之后才能出声，所以一切都推迟到第一次点击或按键（unlock）时再创建；
 * 在那之前 sfx 为 null，调用方用 audio.sfx?.xxx() 即可。
 */
export class GameAudio {
  sfx: Sfx | null = null;
  private engine: AudioEngine | null = null;
  private music: Music | null = null;
  private campfires: readonly Point3[] = [];

  /** 换地图后营火的位置变了，营火声要跟着搬过去 */
  setCampfires(campfires: readonly Point3[]): void {
    this.campfires = campfires;
    if (!this.engine) return;
    this.engine.clearCampfires();
    for (const fire of campfires) this.engine.startCampfire(fire);
  }

  unlock(): void {
    if (!this.engine) {
      if (typeof AudioContext === 'undefined') return;
      const engine = new AudioEngine(new AudioContext());
      engine.setVolumes(0, 0);
      engine.startLoops();
      engine.startWind();
      for (const fire of this.campfires) engine.startCampfire(fire);
      this.engine = engine;
      this.music = new Music(engine);
      this.sfx = new Sfx(engine);
      window.setInterval(() => this.tick(), TICK_MS);
    }
    const ctx = this.engine.ctx;
    if (ctx instanceof AudioContext && ctx.state === 'suspended') void ctx.resume();
  }

  private tick(): void {
    const engine = this.engine;
    if (!engine || engine.ctx.state !== 'running') return;
    const until = engine.now + LOOKAHEAD;
    this.music?.schedule(until);
    engine.crackle(until);
  }

  /** 每帧调用：更新听者的位置朝向、各路音量，以及搓雪和蓄力两个持续音的状态 */
  frame(
    listener: Point3,
    forward: Point3,
    sfxVolume: number,
    musicVolume: number,
    scooping: boolean,
    charge: number,
  ): void {
    const engine = this.engine;
    if (!engine) return;
    engine.setListener(listener, forward);
    engine.setVolumes(sfxVolume, musicVolume);
    engine.setScoop(scooping);
    engine.setCharge(charge);
  }
}
