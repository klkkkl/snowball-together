/*
 * 音频引擎：负责搭建混音结构，并提供合成声音用的基本零件。
 *
 *   界面音效 ─┐
 *   场景音效（带方位）─┼─→ 闷音滤波 ─→ 压限 ─→ 总音量 ─→ 输出
 *   环境声 ─┤        ↑
 *   音乐 ───┘     混响
 *
 * 所有声音都是用噪声和振荡器现场合成的，不需要加载任何音频文件。
 * 接受离线的 AudioContext，方便在测试里把声音渲染出来检查电平。
 */

export interface NoiseOptions {
  type?: BiquadFilterType;
  f0: number;
  /** 滤波频率在持续时间内滑到 f1，省略则保持不变 */
  f1?: number;
  q?: number;
  gain: number;
  attack?: number;
  /** 相对当前时刻延后多少秒开始 */
  delay?: number;
}

export interface ToneOptions {
  type?: OscillatorType;
  f0: number;
  f1?: number;
  gain: number;
  attack?: number;
  delay?: number;
}

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

const OPEN = 18000;

export class AudioEngine {
  readonly ctx: BaseAudioContext;
  /** 不带方位的界面与自身音效 */
  readonly ui: GainNode;
  /** 带方位的场景音效 */
  readonly world: GainNode;
  readonly ambience: GainNode;
  readonly music: GainNode;
  private readonly master: GainNode;
  private readonly muffle: BiquadFilterNode;
  private readonly noiseBuffer: AudioBuffer;
  private restFrequency = OPEN;

  private scoopLevel: GainNode | null = null;
  private chargeLevel: GainNode | null = null;
  private chargeOsc: OscillatorNode | null = null;
  private chargeNoise: GainNode | null = null;
  private chargeFilter: BiquadFilterNode | null = null;
  private readonly fires: { out: AudioNode; source: AudioBufferSourceNode; next: number }[] = [];

  constructor(ctx: BaseAudioContext) {
    this.ctx = ctx;
    this.master = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -14;
    limiter.knee.value = 10;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.2;
    this.muffle = ctx.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = OPEN;
    this.muffle.Q.value = 0.5;
    this.muffle.connect(limiter).connect(this.master).connect(ctx.destination);

    this.ui = ctx.createGain();
    this.world = ctx.createGain();
    this.ambience = ctx.createGain();
    this.music = ctx.createGain();
    for (const bus of [this.ui, this.world, this.ambience, this.music]) bus.connect(this.muffle);

    const rate = ctx.sampleRate;
    this.noiseBuffer = ctx.createBuffer(1, rate * 2, rate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    // 很短的混响，把各个零散的声音粘在同一个空间里
    const impulse = ctx.createBuffer(2, Math.floor(rate * 0.8), rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = impulse.getChannelData(ch);
      for (let i = 0; i < d.length; i++) {
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3.2);
      }
    }
    const reverb = ctx.createConvolver();
    reverb.buffer = impulse;
    const send = ctx.createGain();
    send.gain.value = 0.16;
    this.ui.connect(send);
    this.world.connect(send);
    send.connect(reverb).connect(this.muffle);
  }

  get now(): number {
    return this.ctx.currentTime;
  }

  setVolumes(sfx: number, music: number): void {
    const t = this.now;
    this.ui.gain.setTargetAtTime(sfx, t, 0.05);
    this.world.gain.setTargetAtTime(sfx * 1.6, t, 0.05);
    this.ambience.gain.setTargetAtTime(sfx * 0.8, t, 0.05);
    this.music.gain.setTargetAtTime(music * 0.55, t, 0.05);
  }

  setListener(pos: Point3, forward: Point3): void {
    const l = this.ctx.listener;
    if (l.positionX) {
      const t = this.now;
      l.positionX.setTargetAtTime(pos.x, t, 0.02);
      l.positionY.setTargetAtTime(pos.y, t, 0.02);
      l.positionZ.setTargetAtTime(pos.z, t, 0.02);
      l.forwardX.setTargetAtTime(forward.x, t, 0.02);
      l.forwardY.setTargetAtTime(forward.y, t, 0.02);
      l.forwardZ.setTargetAtTime(forward.z, t, 0.02);
      l.upX.value = 0;
      l.upY.value = 1;
      l.upZ.value = 0;
    } else {
      l.setPosition(pos.x, pos.y, pos.z);
      l.setOrientation(forward.x, forward.y, forward.z, 0, 1, 0);
    }
  }

  private panner(dest: AudioNode, p: Point3): PannerNode {
    const node = this.ctx.createPanner();
    node.panningModel = 'equalpower';
    node.distanceModel = 'inverse';
    node.refDistance = 3.5;
    node.rolloffFactor = 1.2;
    node.maxDistance = 90;
    if (node.positionX) {
      node.positionX.value = p.x;
      node.positionY.value = p.y;
      node.positionZ.value = p.z;
    } else {
      node.setPosition(p.x, p.y, p.z);
    }
    node.connect(dest);
    return node;
  }

  /** 得到一个位于场景中某一点的输出口：接到它上面的声音会有方向和远近 */
  at(p: Point3): AudioNode {
    return this.panner(this.world, p);
  }

  private envelope(dest: AudioNode, t: number, dur: number, gain: number, attack = 0.004): GainNode {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(gain, 0.0002), t + Math.min(attack, dur * 0.5));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.connect(dest);
    return g;
  }

  /** 一段经过滤波的噪声：雪的摩擦、破碎、风声都由它构成 */
  noise(dest: AudioNode, dur: number, o: NoiseOptions): void {
    const t = this.now + (o.delay ?? 0);
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = o.type ?? 'bandpass';
    filter.Q.value = o.q ?? 1;
    filter.frequency.setValueAtTime(o.f0, t);
    if (o.f1 !== undefined && o.f1 !== o.f0) filter.frequency.exponentialRampToValueAtTime(o.f1, t + dur);
    src.connect(filter).connect(this.envelope(dest, t, dur, o.gain, o.attack));
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.03);
  }

  /** 一个带音高的音：撞击的闷响、提示音、乐器 */
  tone(dest: AudioNode, dur: number, o: ToneOptions): void {
    const t = this.now + (o.delay ?? 0);
    const osc = this.ctx.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.f0, t);
    if (o.f1 !== undefined && o.f1 !== o.f0) osc.frequency.exponentialRampToValueAtTime(o.f1, t + dur);
    osc.connect(this.envelope(dest, t, dur, o.gain, o.attack));
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  /** 被雪球砸中时声音短暂发闷，像耳朵里进了雪。amount 为 0–1，越大越闷 */
  duck(amount: number, hold: number): void {
    const t = this.now;
    const f = OPEN * Math.pow(600 / OPEN, Math.min(1, Math.max(0, amount)));
    this.muffle.frequency.cancelScheduledValues(t);
    this.muffle.frequency.setTargetAtTime(f, t, 0.012);
    this.muffle.frequency.setTargetAtTime(this.restFrequency, t + hold, 0.3);
  }

  /** 变成雪人期间所有声音持续发闷 */
  setMuffled(on: boolean): void {
    this.restFrequency = on ? 1000 : OPEN;
    this.muffle.frequency.cancelScheduledValues(this.now);
    this.muffle.frequency.setTargetAtTime(this.restFrequency, this.now, on ? 0.1 : 0.25);
  }

  private loopingNoise(): AudioBufferSourceNode {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    src.start(this.now, Math.random());
    return src;
  }

  private filter(type: BiquadFilterType, frequency: number, q: number): BiquadFilterNode {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = frequency;
    f.Q.value = q;
    return f;
  }

  private gain(value: number): GainNode {
    const g = this.ctx.createGain();
    g.gain.value = value;
    return g;
  }

  /** 缓慢摆动的控制信号，接到某个参数上让它自己起伏 */
  private lfo(frequency: number, depth: number, target: AudioParam): void {
    const osc = this.ctx.createOscillator();
    osc.frequency.value = frequency;
    osc.connect(this.gain(depth)).connect(target);
    osc.start(this.now);
  }

  /** 搓雪和蓄力是持续的动作，对应一直开着、只调音量的循环声 */
  startLoops(): void {
    // 搓雪：一下一下的刮擦声
    const pulse = this.gain(0.55);
    this.lfo(7.5, 0.45, pulse.gain);
    this.scoopLevel = this.gain(0);
    this.loopingNoise().connect(this.filter('bandpass', 1500, 0.9)).connect(pulse).connect(this.scoopLevel);
    this.scoopLevel.connect(this.ui);

    // 蓄力：音调随蓄力升高，让人不看界面也知道蓄到了哪里
    this.chargeOsc = this.ctx.createOscillator();
    this.chargeOsc.type = 'triangle';
    this.chargeOsc.frequency.value = 170;
    this.chargeLevel = this.gain(0);
    this.chargeOsc.connect(this.filter('lowpass', 1100, 0.7)).connect(this.chargeLevel).connect(this.ui);
    this.chargeOsc.start(this.now);
    this.chargeFilter = this.filter('bandpass', 500, 1.5);
    this.chargeNoise = this.gain(0);
    this.loopingNoise().connect(this.chargeFilter).connect(this.chargeNoise).connect(this.ui);
  }

  setScoop(on: boolean): void {
    this.scoopLevel?.gain.setTargetAtTime(on ? 0.22 : 0, this.now, 0.03);
  }

  /** charge 为 0–1 的蓄力进度，小于 0 表示没有在蓄力 */
  setCharge(charge: number): void {
    const t = this.now;
    const on = charge >= 0;
    const c = Math.max(0, charge);
    this.chargeLevel?.gain.setTargetAtTime(on ? 0.03 + 0.04 * c : 0, t, 0.03);
    this.chargeNoise?.gain.setTargetAtTime(on ? 0.02 + 0.06 * c : 0, t, 0.03);
    this.chargeOsc?.frequency.setTargetAtTime(170 + 330 * c, t, 0.03);
    this.chargeFilter?.frequency.setTargetAtTime(500 + 1700 * c, t, 0.03);
  }

  /** 环境风声：低沉的底噪加一点时有时无的哨音，强弱自己慢慢变化 */
  startWind(): void {
    const low = this.filter('lowpass', 430, 0.5);
    const lowLevel = this.gain(0.1);
    this.lfo(0.07, 200, low.frequency);
    this.lfo(0.11, 0.05, lowLevel.gain);
    this.loopingNoise().connect(low).connect(lowLevel).connect(this.ambience);

    const whistle = this.filter('bandpass', 1500, 9);
    const whistleLevel = this.gain(0.012);
    this.lfo(0.09, 420, whistle.frequency);
    this.lfo(0.05, 0.011, whistleLevel.gain);
    this.loopingNoise().connect(whistle).connect(whistleLevel).connect(this.ambience);
  }

  /** 营火：固定在场景里的低鸣，噼啪声由 crackle 不断补充 */
  startCampfire(p: Point3): void {
    const out = this.panner(this.ambience, p);
    const source = this.loopingNoise();
    source.connect(this.filter('lowpass', 230, 0.6)).connect(this.gain(0.5)).connect(out);
    this.fires.push({ out, source, next: this.now + Math.random() * 0.2 });
  }

  /** 换地图时把旧地图的营火声都停掉 */
  clearCampfires(): void {
    for (const fire of this.fires) {
      fire.source.stop();
      fire.out.disconnect();
    }
    this.fires.length = 0;
  }

  /** 把 until 之前该出现的柴火噼啪声排好 */
  crackle(until: number): void {
    for (const fire of this.fires) {
      fire.next = Math.max(fire.next, this.now);
      while (fire.next < until) {
        this.noise(fire.out, 0.008 + Math.random() * 0.025, {
          type: 'highpass',
          f0: 1800 + Math.random() * 3500,
          gain: 0.08 + Math.random() * Math.random() * 0.5,
          delay: fire.next - this.now,
        });
        fire.next += -Math.log(1 - Math.random()) / 9;
      }
    }
  }
}
