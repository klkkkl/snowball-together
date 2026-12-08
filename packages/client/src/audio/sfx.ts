import type { GroundType, ItemKind, ObstacleLook, SpecialKind } from '@snowball/shared';
import type { AudioEngine, Point3 } from './engine.ts';

/** 连续命中时提示音沿着这个五声音阶一路升高 */
const COMBO_STEPS = [0, 2, 4, 7, 9, 12, 14, 16];
const semitones = (n: number) => Math.pow(2, n / 12);
const jitter = (amount: number) => 1 + (Math.random() * 2 - 1) * amount;

/**
 * 每一种游戏音效的配方。where 省略表示这是玩家自己发出的或界面提示音，
 * 传入位置则会从场景里的那个方向传来，可以听声辨位。
 */
export class Sfx {
  private readonly e: AudioEngine;

  constructor(engine: AudioEngine) {
    this.e = engine;
  }

  private out(where?: Point3): AudioNode {
    return where ? this.e.at(where) : this.e.ui;
  }

  /** 脚步：雪地是"咯吱"，冰面是清脆的"嗒"，石板是闷闷的"咚" */
  footstep(surface: GroundType, where?: Point3, level = 1): void {
    const out = this.out(where);
    const p = jitter(0.15);
    if (surface === 'snow') {
      this.e.noise(out, 0.09, { f0: 700 * p, f1: 430 * p, q: 0.8, gain: 0.2 * level });
      this.e.noise(out, 0.05, { f0: 2700 * p, f1: 1900 * p, q: 2.2, gain: 0.07 * level, delay: 0.035 });
    } else if (surface === 'ice') {
      this.e.noise(out, 0.03, { type: 'highpass', f0: 3600 * p, gain: 0.065 * level });
      this.e.tone(out, 0.03, { f0: 1900 * p, f1: 1500 * p, gain: 0.035 * level });
    } else {
      this.e.noise(out, 0.06, { type: 'lowpass', f0: 280 * p, gain: 0.55 * level });
      this.e.noise(out, 0.02, { f0: 1300 * p, gain: 0.1 * level });
    }
  }

  /** 搓好一个雪球：拍两下，加一声上扬的提示 */
  scoopDone(where?: Point3): void {
    const out = this.out(where);
    const level = where ? 0.7 : 1;
    this.e.noise(out, 0.05, { type: 'lowpass', f0: 520, f1: 300, gain: 0.3 * level });
    this.e.noise(out, 0.05, { type: 'lowpass', f0: 480, f1: 280, gain: 0.26 * level, delay: 0.07 });
    if (!where) this.e.tone(out, 0.09, { f0: 520, f1: 790, gain: 0.09, delay: 0.09 });
  }

  ammoFull(): void {
    this.e.tone(this.e.ui, 0.09, { f0: 990, gain: 0.09 });
    this.e.tone(this.e.ui, 0.15, { f0: 1320, gain: 0.09, delay: 0.085 });
  }

  /** 想扔却没有雪球 */
  empty(): void {
    this.e.tone(this.e.ui, 0.05, { type: 'square', f0: 240, f1: 170, gain: 0.06 });
    this.e.noise(this.e.ui, 0.02, { f0: 900, gain: 0.08 });
  }

  chargeFull(): void {
    this.e.tone(this.e.ui, 0.05, { f0: 1560, gain: 0.07 });
  }

  /** 出手的破风声，蓄力越满越响、越尖。特殊雪球在出手时各有一点自己的音色 */
  throw(charge: number, where?: Point3, kind: SpecialKind | null = null): void {
    const out = this.out(where);
    const level = where ? 0.85 : 1;
    const dur = 0.13 + 0.09 * charge;
    this.e.noise(out, dur, { f0: 500, f1: 1300 + 1500 * charge, q: 1.2, gain: (0.2 + 0.28 * charge) * level });
    this.e.tone(out, 0.07, { f0: 150, f1: 70, gain: 0.12 * level });
    if (kind === 'ice') {
      this.e.tone(out, 0.22, { f0: 2400, f1: 3600, gain: 0.07 * level });
    } else if (kind === 'burst') {
      this.e.tone(out, 0.25, { type: 'triangle', f0: 110, f1: 60, gain: 0.25 * level });
    } else if (kind === 'sticky') {
      this.e.noise(out, 0.12, { type: 'lowpass', f0: 500, f1: 200, gain: 0.3 * level, attack: 0.03 });
    } else if (kind === 'triple') {
      for (const delay of [0.04, 0.08]) {
        this.e.noise(out, dur, { f0: 600, f1: 2000 + 1200 * charge, q: 1.4, gain: 0.2 * level, delay });
      }
    }
  }

  /** 对方的雪球擦身而过 */
  flyby(where: Point3): void {
    const out = this.e.at(where);
    this.e.noise(out, 0.1, { f0: 900, f1: 2500, q: 3, gain: 0.5 });
    this.e.noise(out, 0.16, { f0: 2500, f1: 650, q: 3, gain: 0.45, delay: 0.09 });
  }

  /** 雪球砸在地上或雪做的东西上 */
  private splat(out: AudioNode, level: number): void {
    this.e.noise(out, 0.13, { type: 'lowpass', f0: 1400, f1: 260, gain: 0.42 * level });
    this.e.tone(out, 0.08, { f0: 120, f1: 60, gain: 0.2 * level });
    for (const delay of [0.03, 0.07, 0.12]) {
      this.e.noise(out, 0.025, { f0: 2200 * jitter(0.25), q: 1.5, gain: 0.08 * level, delay });
    }
  }

  /** 雪球砸在场景上：木头、石头、树冠各有各的声音 */
  impact(where: Point3, look: ObstacleLook | undefined, level = 1): void {
    const out = this.e.at(where);
    switch (look) {
      case 'crate':
      case 'cabin':
      case 'roof':
      case 'tree':
      case 'fence':
        this.e.tone(out, 0.09, { type: 'triangle', f0: 210 * jitter(0.1), f1: 120, gain: 0.36 * level });
        this.e.noise(out, 0.04, { f0: 900, gain: 0.2 * level });
        this.e.noise(out, 0.1, { type: 'lowpass', f0: 1200, f1: 300, gain: 0.2 * level });
        break;
      case 'rock':
      case 'lamp':
        this.e.noise(out, 0.02, { type: 'highpass', f0: 3000, gain: 0.15 * level });
        this.e.tone(out, 0.05, { f0: look === 'lamp' ? 1250 : 520, f1: look === 'lamp' ? 1180 : 380, gain: 0.12 * level });
        this.e.noise(out, 0.1, { type: 'lowpass', f0: 1200, f1: 300, gain: 0.22 * level });
        break;
      case 'foliage':
        this.e.noise(out, 0.2, { f0: 3600, f1: 2200, q: 0.7, gain: 0.16 * level, attack: 0.02 });
        this.e.noise(out, 0.1, { type: 'lowpass', f0: 1000, f1: 300, gain: 0.18 * level });
        break;
      default:
        this.splat(out, level);
    }
  }

  /** 雪球砸在别的角色身上，从对方的位置传来 */
  bodyHit(where: Point3): void {
    const out = this.e.at(where);
    this.e.noise(out, 0.1, { type: 'lowpass', f0: 900, f1: 200, gain: 0.5 });
    this.e.tone(out, 0.09, { f0: 180, f1: 90, gain: 0.3 });
  }

  /**
   * 命中确认：我打中了对手。这是一局里出现最多的声音，要清脆、让人想再听一次。
   * combo 是短时间内的连续命中次数，音高随之升高。
   */
  hitConfirm(combo: number): void {
    const f = 880 * semitones(COMBO_STEPS[Math.min(combo, COMBO_STEPS.length - 1)]!);
    this.e.tone(this.e.ui, 0.17, { f0: f, f1: f * 0.985, gain: 0.26 });
    this.e.tone(this.e.ui, 0.07, { type: 'triangle', f0: f * 2, gain: 0.07 });
    this.e.noise(this.e.ui, 0.03, { type: 'highpass', f0: 4000, gain: 0.12 });
  }

  /** 我把对手打成了雪人：一串上行的铃音 */
  knockout(): void {
    [1046.5, 1318.5, 1568, 2093].forEach((f, i) => {
      const last = i === 3;
      this.e.tone(this.e.ui, last ? 0.5 : 0.28, { f0: f, gain: 0.2, delay: i * 0.07 });
      this.e.tone(this.e.ui, 0.12, { f0: f * 3, gain: 0.035, delay: i * 0.07 });
    });
    this.e.noise(this.e.ui, 0.5, { type: 'highpass', f0: 6000, gain: 0.05, attack: 0.1 });
  }

  /** 我被打中：一声闷响，随后世界短暂发闷。amount 是打完之后的冻结程度 0–1 */
  hurt(amount: number): void {
    this.e.tone(this.e.ui, 0.2, { f0: 160, f1: 55, gain: 0.5 });
    this.e.noise(this.e.ui, 0.16, { type: 'lowpass', f0: 800, f1: 200, gain: 0.45 });
    this.e.duck(0.5 + 0.5 * amount, 0.25);
  }

  /** 我变成了雪人：下行的几个音，夹着结冰的噼啪声，之后声音一直发闷 */
  frozen(): void {
    [784, 622, 466, 392].forEach((f, i) => {
      this.e.tone(this.e.ui, 0.3, { type: 'triangle', f0: f, gain: 0.2, delay: i * 0.12 });
    });
    for (let i = 0; i < 12; i++) {
      this.e.noise(this.e.ui, 0.012, { type: 'highpass', f0: 5000, gain: 0.16, delay: Math.random() * 0.7 });
    }
    this.e.setMuffled(true);
  }

  /** 对局重置或结束：不管之前是不是雪人，声音都恢复清晰 */
  clear(): void {
    this.e.setMuffled(false);
  }

  /** 我重生了：冰壳碎开，声音恢复清晰 */
  respawn(): void {
    this.e.setMuffled(false);
    for (let i = 0; i < 8; i++) {
      this.e.noise(this.e.ui, 0.015, { type: 'highpass', f0: 4200, gain: 0.18, delay: Math.random() * 0.25 });
    }
    this.e.noise(this.e.ui, 0.35, { type: 'highpass', f0: 800, f1: 6000, gain: 0.18, attack: 0.25 });
    [523.25, 659.25, 784].forEach((f, i) => {
      this.e.tone(this.e.ui, 0.6, { f0: f, gain: 0.11, delay: 0.1 + i * 0.04 });
    });
  }

  /** 别人被打成了雪人，从那个方向传来 */
  poof(where: Point3): void {
    const out = this.e.at(where);
    this.e.noise(out, 0.3, { type: 'lowpass', f0: 1000, f1: 200, gain: 0.55 });
    this.e.tone(out, 0.25, { f0: 660, f1: 440, gain: 0.16 });
  }

  /** 扑倒：扑出去的风声，接着在雪地上滑行 */
  dodge(where?: Point3): void {
    const out = this.out(where);
    const level = where ? 0.8 : 1;
    this.e.noise(out, 0.24, { type: 'lowpass', f0: 700, f1: 180, gain: 0.4 * level });
    this.e.noise(out, 0.28, { f0: 1100, q: 0.7, gain: 0.16 * level, attack: 0.05, delay: 0.18 });
  }

  // ---------- 道具 ----------

  /** 礼物盒刷出来了：远处传来的一声铃 */
  itemSpawn(where: Point3): void {
    const out = this.e.at(where);
    this.e.tone(out, 0.5, { f0: 1760, gain: 0.3 });
    this.e.tone(out, 0.5, { f0: 2637, gain: 0.18, delay: 0.09 });
  }

  /** 捡到道具。自己捡到时每种道具有不同的后半段，听声音就知道拿到了什么 */
  pickup(kind: ItemKind, where?: Point3): void {
    const out = this.out(where);
    const level = where ? 0.6 : 1;
    this.e.noise(out, 0.07, { f0: 2500, q: 1.2, gain: 0.16 * level });
    this.e.tone(out, 0.1, { f0: 784, gain: 0.14 * level });
    this.e.tone(out, 0.16, { f0: 1175, gain: 0.14 * level, delay: 0.07 });
    if (where) return;
    const ui = this.e.ui;
    switch (kind) {
      case 'ice':
        this.e.tone(ui, 0.35, { f0: 2637, f1: 3136, gain: 0.1, delay: 0.16 });
        this.e.noise(ui, 0.03, { type: 'highpass', f0: 6000, gain: 0.14, delay: 0.16 });
        break;
      case 'burst':
        this.e.tone(ui, 0.3, { type: 'triangle', f0: 196, f1: 98, gain: 0.3, delay: 0.16 });
        break;
      case 'sticky':
        this.e.tone(ui, 0.22, { type: 'triangle', f0: 330, f1: 220, gain: 0.2, delay: 0.16 });
        this.e.noise(ui, 0.1, { type: 'lowpass', f0: 600, f1: 250, gain: 0.25, delay: 0.2 });
        break;
      case 'triple':
        [1319, 1568, 1976].forEach((f, i) => this.e.tone(ui, 0.1, { f0: f, gain: 0.12, delay: 0.16 + i * 0.06 }));
        break;
      case 'cocoa':
        // 暖起来的感觉：一个缓缓上升的柔和长音
        this.e.tone(ui, 0.7, { type: 'triangle', f0: 262, f1: 523, gain: 0.2, attack: 0.2, delay: 0.14 });
        this.e.tone(ui, 0.7, { f0: 392, f1: 784, gain: 0.1, attack: 0.2, delay: 0.14 });
        break;
      case 'boots':
        this.e.noise(ui, 0.4, { f0: 500, f1: 3500, q: 2, gain: 0.3, attack: 0.25, delay: 0.14 });
        break;
      case 'shield':
        this.shieldUp();
        break;
      case 'bag':
        for (let i = 0; i < 4; i++) {
          this.e.noise(ui, 0.05, { type: 'lowpass', f0: 520, f1: 300, gain: 0.26, delay: 0.16 + i * 0.07 });
        }
        break;
    }
  }

  private shieldUp(): void {
    this.e.tone(this.e.ui, 0.5, { f0: 880, f1: 1320, gain: 0.16, attack: 0.12, delay: 0.14 });
    this.e.tone(this.e.ui, 0.5, { f0: 1320, f1: 1980, gain: 0.08, attack: 0.12, delay: 0.14 });
  }

  /** 护盾挡下了一个雪球：清脆的一声"叮"，然后碎掉 */
  shieldBlock(where?: Point3): void {
    const out = this.out(where);
    this.e.tone(out, 0.3, { f0: 2093, gain: 0.3 });
    this.e.tone(out, 0.2, { f0: 3136, gain: 0.14 });
    for (let i = 0; i < 6; i++) {
      this.e.noise(out, 0.015, { type: 'highpass', f0: 5000, gain: 0.16, delay: 0.05 + Math.random() * 0.2 });
    }
  }

  /** 冰球命中：在普通的命中声上加一层冰裂的脆响 */
  iceHit(where?: Point3): void {
    const out = this.out(where);
    this.e.tone(out, 0.18, { f0: 3520, f1: 2637, gain: 0.16 });
    for (let i = 0; i < 5; i++) {
      this.e.noise(out, 0.012, { type: 'highpass', f0: 6000, gain: 0.2, delay: Math.random() * 0.12 });
    }
  }

  /** 雪崩球炸开：一声低沉的闷响，接着是雪块四散落地 */
  burst(where: Point3): void {
    const out = this.e.at(where);
    this.e.tone(out, 0.4, { f0: 95, f1: 38, gain: 0.9 });
    this.e.noise(out, 0.45, { type: 'lowpass', f0: 1800, f1: 180, gain: 0.8 });
    for (let i = 0; i < 7; i++) {
      this.e.noise(out, 0.04, { f0: 1500 * jitter(0.4), q: 1.2, gain: 0.14, delay: 0.12 + Math.random() * 0.35 });
    }
  }

  // ---------- 雪墙 ----------

  /** 雪墙筑好了：把雪拍实的几下 */
  wallBuilt(where?: Point3): void {
    const out = this.out(where);
    const level = where ? 0.8 : 1;
    for (const [delay, f] of [
      [0, 420],
      [0.09, 360],
      [0.2, 300],
    ] as const) {
      this.e.noise(out, 0.08, { type: 'lowpass', f0: f, f1: f * 0.5, gain: 0.5 * level, delay });
    }
    this.e.tone(out, 0.12, { f0: 90, f1: 55, gain: 0.35 * level, delay: 0.2 });
  }

  /** 雪球砸在雪墙上：比砸在地上更闷、更实 */
  wallHit(where: Point3): void {
    const out = this.e.at(where);
    this.e.noise(out, 0.12, { type: 'lowpass', f0: 700, f1: 200, gain: 0.5 });
    this.e.tone(out, 0.1, { f0: 100, f1: 55, gain: 0.3 });
  }

  /** 雪墙塌了 */
  wallBreak(where: Point3): void {
    const out = this.e.at(where);
    this.e.noise(out, 0.5, { type: 'lowpass', f0: 1100, f1: 150, gain: 0.7, attack: 0.03 });
    for (let i = 0; i < 6; i++) {
      this.e.noise(out, 0.05, { type: 'lowpass', f0: 500 * jitter(0.3), gain: 0.3, delay: 0.05 + Math.random() * 0.3 });
    }
  }

  // ---------- 救援 ----------

  /** 队友被救起来了 */
  rescue(where?: Point3): void {
    const out = this.out(where);
    const level = where ? 0.7 : 1;
    for (let i = 0; i < 6; i++) {
      this.e.noise(out, 0.015, { type: 'highpass', f0: 4200, gain: 0.16 * level, delay: Math.random() * 0.15 });
    }
    [659.25, 784, 987.77, 1318.5].forEach((f, i) => {
      this.e.tone(out, 0.3, { f0: f, gain: 0.14 * level, delay: 0.08 + i * 0.06 });
    });
  }

  // ---------- 守护雪人 ----------

  /** 大雪人挨了一下。ours 为 true 是自家的雪人在挨打，声音更沉、更让人着急 */
  guardianHit(where: Point3, ours: boolean): void {
    const out = this.e.at(where);
    this.e.noise(out, 0.16, { type: 'lowpass', f0: 800, f1: 180, gain: 0.7 });
    this.e.tone(out, 0.16, { f0: ours ? 110 : 150, f1: ours ? 55 : 80, gain: 0.5 });
  }

  /** 我打中了对方的大雪人 */
  guardianConfirm(): void {
    this.e.tone(this.e.ui, 0.12, { type: 'triangle', f0: 587, f1: 440, gain: 0.2 });
    this.e.noise(this.e.ui, 0.03, { type: 'highpass', f0: 3000, gain: 0.1 });
  }

  /** 把雪糊回自家大雪人身上 */
  guardianRepair(where: Point3): void {
    const out = this.e.at(where);
    this.e.noise(out, 0.1, { type: 'lowpass', f0: 600, f1: 300, gain: 0.4 });
    this.e.tone(out, 0.2, { f0: 523, f1: 784, gain: 0.2, delay: 0.03 });
  }

  /** 自家的大雪人正在挨打的警报，短促的两声 */
  alarm(): void {
    this.e.tone(this.e.ui, 0.1, { type: 'square', f0: 440, gain: 0.07 });
    this.e.tone(this.e.ui, 0.1, { type: 'square', f0: 440, gain: 0.07, delay: 0.16 });
  }

  // ---------- 对局流程 ----------

  /** 开局倒计时的一声；last 为 true 是"开始"的那一声 */
  countdown(last: boolean): void {
    if (last) {
      this.e.tone(this.e.ui, 0.5, { f0: 1046.5, gain: 0.25 });
      this.e.tone(this.e.ui, 0.5, { f0: 1568, gain: 0.16 });
    } else {
      this.e.tone(this.e.ui, 0.14, { f0: 523.25, gain: 0.22 });
    }
  }

  /** 最后 10 秒每秒一声的提示 */
  clock(): void {
    this.e.tone(this.e.ui, 0.06, { f0: 1320, gain: 0.1 });
  }

  win(): void {
    [523.25, 659.25, 784, 1046.5, 1318.5].forEach((f, i) => {
      const last = i === 4;
      this.e.tone(this.e.ui, last ? 0.9 : 0.25, { f0: f, gain: 0.2, delay: i * 0.11 });
      this.e.tone(this.e.ui, last ? 0.9 : 0.25, { type: 'triangle', f0: f / 2, gain: 0.1, delay: i * 0.11 });
    });
    this.e.noise(this.e.ui, 0.9, { type: 'highpass', f0: 6000, gain: 0.05, attack: 0.3, delay: 0.4 });
  }

  lose(): void {
    [392, 349.23, 311.13, 261.63].forEach((f, i) => {
      this.e.tone(this.e.ui, i === 3 ? 0.8 : 0.3, { type: 'triangle', f0: f, gain: 0.2, delay: i * 0.16 });
    });
  }

  draw(): void {
    [523.25, 523.25].forEach((f, i) => this.e.tone(this.e.ui, 0.3, { f0: f, gain: 0.18, delay: i * 0.2 }));
  }

  /** 在对方基地里被冻的提示：每隔一会儿"咔"一声结冰的声音 */
  chill(): void {
    for (let i = 0; i < 3; i++) {
      this.e.noise(this.e.ui, 0.012, { type: 'highpass', f0: 5000, gain: 0.14, delay: Math.random() * 0.1 });
    }
    this.e.tone(this.e.ui, 0.1, { f0: 220, f1: 160, gain: 0.1 });
  }
}
