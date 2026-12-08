import './style.css';
import {
  MAPS,
  TICK_DT,
  checkWall,
  clamp,
  computeThrow,
  findGuardian,
  lookDir,
  predictTrajectory,
  rescueTarget,
  specialThrow,
  targetScore,
  targetsAgainst,
} from '@snowball/shared';
import type { Actor, GameMode, PlayerInput, SimEvent } from '@snowball/shared';
import { GameAudio } from './audio/index.ts';
import { Game, PLAYER_TEAM } from './game.ts';
import type { MatchSetup } from './game.ts';
import { Controls } from './input/index.ts';
import { ActorsView } from './render/actors.ts';
import { updateCamera, updateFirstPersonCamera } from './render/camera.ts';
import { WorldObjects } from './render/dynamic.ts';
import { Effects } from './render/effects.ts';
import { ITEM_INFO } from './render/props.ts';
import { TEAM_COLORS, createScene } from './render/scene.ts';
import { ViewModel } from './render/viewmodel.ts';
import { Hud } from './ui/hud.ts';
import type { ResultData } from './ui/hud.ts';
import { Menu } from './ui/menu.ts';
import { TuningPanel, loadTuning } from './ui/tuning.ts';

const { cfg, opts } = loadTuning();
/** 触屏设备关闭实时阴影并降低分辨率，换取帧率 */
const highQuality = !window.matchMedia('(pointer: coarse)').matches;
/** 这个距离以外的脚步声、搓雪声不播放 */
const HEARING_RANGE = 18;
const COMBO_WINDOW = 3;
const MODES: readonly GameMode[] = ['team', 'guard'];
const MAP_HINTS: Record<string, string> = {
  pinetown: '白天 · 开阔，适合远投',
  icevalley: '黄昏 · 冰河与两座桥',
  market: '夜晚 · 掩体密，贴身混战',
};

/** 第一人称：眼睛离脚底的高度 */
const EYE_HEIGHT = 1.42;
const FIRST_PERSON_FOV = 75;
const THIRD_PERSON_FOV = 65;
/** 结算画面停留多久后自动开始下一局 */
const RESULT_TIME = 15;

function currentSetup(): MatchSetup {
  return {
    map: MAPS[clamp(Math.round(opts.map), 0, MAPS.length - 1)]!,
    mode: MODES[Math.round(opts.mode)] ?? 'team',
    allies: Math.round(opts.allies),
    enemies: Math.round(opts.enemies),
  };
}

const canvas = document.getElementById('scene') as HTMLCanvasElement;
const startOverlay = document.getElementById('start')!;
const startButton = document.getElementById('menu-go')!;
const touchRoot = document.getElementById('touch')!;
const game = new Game(cfg, currentSetup());
const view = createScene(canvas, highQuality);
view.setMap(game.setup.map);
const { scene, camera, renderer } = view;
const actorsView = new ActorsView(scene, view.shadows);
const effects = new Effects(scene, game.setup.map);
const worldObjects = new WorldObjects(scene);
const viewModel = new ViewModel(TEAM_COLORS[PLAYER_TEAM]);
viewModel.setBrightness(view.brightness);
const hud = new Hud();
const audio = new GameAudio();
audio.setCampfires(view.campfires);
const controls = new Controls(canvas, touchRoot, { yaw: game.local.state.yaw, pitch: 0 }, opts);
const panel = new TuningPanel(
  document.getElementById('tuning')!,
  document.getElementById('tuning-toggle')!,
  cfg,
  opts,
);
const menu = new Menu([
  {
    root: document.getElementById('menu-map')!,
    choices: MAPS.map((m) => ({ label: m.name, hint: MAP_HINTS[m.id] ?? '' })),
    get: () => clamp(Math.round(opts.map), 0, MAPS.length - 1),
    set: (i) => setOption('map', i),
  },
  {
    root: document.getElementById('menu-mode')!,
    choices: [
      { label: '团队雪仗', hint: '把对手打成雪人得分，先到目标分的一方获胜' },
      { label: '守护雪人', hint: '打倒对方的大雪人，守住自己的' },
    ],
    get: () => (Math.round(opts.mode) === 1 ? 1 : 0),
    set: (i) => setOption('mode', i),
  },
  {
    root: document.getElementById('menu-view')!,
    choices: [
      { label: '第一人称', hint: '从自己的眼睛看出去' },
      { label: '第三人称', hint: '镜头在身后，看得见自己' },
    ],
    get: () => (opts.firstPerson >= 0.5 ? 0 : 1),
    set: (i) => setOption('firstPerson', i === 0 ? 1 : 0),
  },
]);

function setOption(key: 'map' | 'mode' | 'firstPerson', value: number): void {
  opts[key] = value;
  panel.refresh();
  panel.save();
  menu.refresh();
}

let seq = 0;
let lastInput: PlayerInput = controls.sample(seq);
let combo = 0;
let comboTime = -Infinity;
let knockoutSeq = -1;
let chargeFullPlayed = false;
let lastSecond = -1;
let goTime = -Infinity;
let resultTimer = 0;
let alarmTime = -Infinity;
let chillTimer = 0;
let eye = EYE_HEIGHT;
let bobPhase = 0;
let kick = 0;
let last = performance.now();
let acc = 0;
let time = 0;
const heardBalls = new Set<number>();

const paused = () => !startOverlay.hidden;
const firstPersonWanted = () => opts.firstPerson >= 0.5;

function lockPointer(): void {
  if (controls.touchMode || controls.keyboard.locked) return;
  // 部分浏览器返回 Promise，部分不返回；被拒绝时保持未锁定状态即可
  const result = canvas.requestPointerLock() as Promise<void> | undefined;
  result?.catch(() => {});
}

function openMenu(): void {
  if (paused()) return;
  const midMatch = game.world.phase !== 'over' && game.world.time > 0;
  startButton.textContent = midMatch ? '继续游戏' : '开始游戏';
  menu.refresh();
  startOverlay.hidden = false;
  if (controls.keyboard.locked) document.exitPointerLock();
}

function closeMenu(): void {
  startOverlay.hidden = true;
  if (game.world.phase === 'over') resetMatch();
}

function resetMatch(): void {
  const setup = currentSetup();
  const mapChanged = setup.map !== game.setup.map;
  game.reset(setup);
  if (mapChanged) {
    view.setMap(setup.map);
    effects.setMap(setup.map);
    viewModel.setBrightness(view.brightness);
    audio.setCampfires(view.campfires);
  }
  document.title = `一起打雪仗 · ${setup.map.name}`;
  controls.look.yaw = game.local.state.yaw;
  controls.look.pitch = 0;
  combo = 0;
  lastSecond = -1;
  goTime = -Infinity;
  alarmTime = -Infinity;
  resultTimer = 0;
  acc = 0;
  eye = EYE_HEIGHT;
  kick = 0;
  heardBalls.clear();
  audio.sfx?.clear();
  hud.showResult(null);
  hud.clearFeed();
}
document.title = `一起打雪仗 · ${game.setup.map.name}`;

startButton.addEventListener('pointerdown', (e) => {
  audio.unlock();
  if (e.pointerType === 'touch') {
    controls.enableTouch();
    document.body.classList.add('touch');
  } else {
    lockPointer();
  }
  closeMenu();
});
document.getElementById('menu-toggle')!.addEventListener('click', openMenu);
document.getElementById('result-again')!.addEventListener('click', () => {
  resetMatch();
  lockPointer();
});
canvas.addEventListener('click', () => {
  audio.unlock();
  if (!panel.open) lockPointer();
});
controls.keyboard.onLockChange = (locked) => {
  if (locked) closeMenu();
  else if (!controls.touchMode && !panel.open) openMenu();
};
panel.onToggle = (open) => {
  if (open && controls.keyboard.locked) document.exitPointerLock();
};

window.addEventListener('keydown', (e) => {
  audio.unlock();
  if (e.code === 'Backquote') panel.toggle();
  else if (e.code === 'KeyR') resetMatch();
  else if (e.code === 'KeyV' && !e.repeat) setOption('firstPerson', firstPersonWanted() ? 0 : 1);
  else if (e.code === 'Enter' && game.world.phase === 'over' && !paused()) resetMatch();
  // 鼠标锁定时按 Esc 由浏览器解除锁定，菜单在锁定状态变化时打开；这里处理没有锁定的情况
  else if (e.code === 'Escape' && !controls.keyboard.locked) openMenu();
});

const feet = (a: Actor) => ({ x: a.state.x, y: a.state.y + 0.8, z: a.state.z });
const audible = (a: Actor) =>
  Math.hypot(a.state.x - camera.position.x, a.state.z - camera.position.z) < HEARING_RANGE;

/** 被打中时镜头往一侧歪一下。side 为正表示雪球从右边来 */
function shake(side: number): void {
  kick = side >= 0 ? -1 : 1;
}

function showResult(winner: number): void {
  const { world, local } = game;
  const outcome: ResultData['outcome'] = winner === -1 ? 'draw' : winner === local.team ? 'win' : 'lose';
  let detail: string;
  if (world.mode === 'guard') {
    const mine = Math.ceil(findGuardian(world, local.team)?.hp ?? 0);
    const theirs = Math.ceil(findGuardian(world, 1 - local.team)?.hp ?? 0);
    if (theirs <= 0 && mine > 0) detail = '对方的大雪人被打倒了';
    else if (mine <= 0 && theirs > 0) detail = '我方的大雪人被打倒了';
    else detail = `时间到 · 我方雪人 ${mine} : ${theirs} 对方雪人`;
  } else {
    const how = world.overtime ? ' · 加时决胜' : world.timeLeft <= 0 ? ' · 时间到' : '';
    detail = `红队 ${world.scores[0]} : ${world.scores[1]} 蓝队${how}`;
  }
  const rows = world.actors
    .filter((a) => !a.guardian)
    .sort((a, b) => a.team - b.team || b.stats.knockouts - a.stats.knockouts || b.stats.hits - a.stats.hits)
    .map((a) => ({
      name: a.name,
      team: a.team,
      isLocal: a === local,
      hits: a.stats.hits,
      throws: a.stats.throws,
      knockouts: a.stats.knockouts,
      frozen: a.stats.timesFrozen,
      rescues: a.stats.rescues,
    }));
  hud.showResult({ outcome, detail, rows });
  resultTimer = RESULT_TIME;
  audio.sfx?.clear();
  if (outcome === 'win') audio.sfx?.win();
  else if (outcome === 'lose') audio.sfx?.lose();
  else audio.sfx?.draw();
}

function handleEvent(ev: SimEvent): void {
  const local = game.local;
  const sfx = audio.sfx;
  switch (ev.type) {
    case 'throw': {
      actorsView.get(ev.actorId)?.playThrow();
      if (ev.actorId === local.id) {
        viewModel.playThrow();
        sfx?.throw(ev.charge, undefined, ev.kind);
      } else {
        sfx?.throw(ev.charge, ev, ev.kind);
      }
      return;
    }
    case 'scoop': {
      const actor = game.actor(ev.actorId);
      if (!actor) return;
      if (actor === local) {
        sfx?.scoopDone();
        if (local.state.ammo >= cfg.maxAmmo) sfx?.ammoFull();
      } else if (audible(actor)) {
        sfx?.scoopDone(feet(actor));
      }
      return;
    }
    case 'dodge': {
      const actor = game.actor(ev.actorId);
      if (!actor) return;
      effects.burst(actor.state.x, actor.state.y + 0.2, actor.state.z, 12, 3);
      if (actor === local) sfx?.dodge();
      else if (audible(actor)) sfx?.dodge(feet(actor));
      return;
    }
    case 'snowman': {
      const victim = game.actor(ev.actorId);
      const attacker = game.actor(ev.byId) ?? null;
      if (!victim) return;
      if (attacker) hud.pushFeed([attacker, ' ❄ ', victim]);
      else hud.pushFeed([victim, ev.byId === -1 ? ' 在对方基地冻成了雪人' : ' 变成了雪人']);
      effects.burst(victim.state.x, victim.state.y + 0.9, victim.state.z, 46, 6);
      if (victim === local) {
        sfx?.frozen();
      } else if (attacker === local) {
        knockoutSeq = seq;
        hud.flashHit('变成雪人！', true);
        sfx?.knockout();
      } else {
        sfx?.poof(feet(victim));
      }
      return;
    }
    case 'respawn': {
      const actor = game.actor(ev.actorId);
      if (!actor) return;
      effects.burst(actor.state.x, actor.state.y + 0.9, actor.state.z, 24, 4);
      if (actor === local) {
        controls.look.yaw = actor.state.yaw;
        controls.look.pitch = 0;
        sfx?.respawn();
      }
      return;
    }
    case 'rescue': {
      const mate = game.actor(ev.actorId);
      const by = game.actor(ev.byId);
      if (!mate || !by) return;
      hud.pushFeed([by, ' 救起了 ', mate]);
      effects.burst(mate.state.x, mate.state.y + 0.9, mate.state.z, 24, 4);
      if (mate === local) {
        sfx?.respawn();
        hud.toast(`${by.name} 把你救起来了`);
      } else if (by === local) {
        sfx?.rescue();
        hud.toast(`你救起了 ${mate.name}`);
      } else if (audible(mate)) {
        sfx?.rescue(feet(mate));
      }
      return;
    }
    case 'itemSpawn': {
      effects.burst(ev.x, ev.y + 0.7, ev.z, 14, 2.5);
      sfx?.itemSpawn(ev);
      return;
    }
    case 'pickup': {
      effects.burst(ev.x, ev.y + 0.7, ev.z, 18, 3);
      const actor = game.actor(ev.actorId);
      if (actor === local) {
        const info = ITEM_INFO[ev.kind];
        sfx?.pickup(ev.kind);
        hud.toast(`${info.name}：${info.hint}`);
      } else if (actor && audible(actor)) {
        sfx?.pickup(ev.kind, ev);
      }
      return;
    }
    case 'burst': {
      effects.ring(ev.x, ev.y, ev.z, cfg.burstRadius);
      effects.burst(ev.x, ev.y + 0.2, ev.z, 50, 7);
      sfx?.burst(ev);
      return;
    }
    case 'splash': {
      const victim = game.actor(ev.actorId);
      if (!victim || ev.freezeAdded <= 0) return;
      actorsView.get(victim.id)?.playHit();
      if (victim === local) {
        sfx?.hurt(local.freeze / cfg.freezeMax);
        shake(1);
      } else if (ev.ownerId === local.id && knockoutSeq !== seq) {
        hud.flashHit(`+${Math.round(ev.freezeAdded)}`, false);
        sfx?.hitConfirm(combo);
      }
      return;
    }
    case 'shieldBlock': {
      const actor = game.actor(ev.actorId);
      if (!actor) return;
      effects.burst(actor.state.x, actor.state.y + 1, actor.state.z, 20, 5);
      if (actor === local) {
        sfx?.shieldBlock();
        hud.toast('护盾挡下了一击');
      } else {
        sfx?.shieldBlock(feet(actor));
        if (ev.ownerId === local.id) hud.flashHit('被护盾挡住', false);
      }
      return;
    }
    case 'wallBuilt': {
      effects.burst(ev.x, ev.y + 0.5, ev.z, 22, 3);
      if (ev.ownerId === local.id) sfx?.wallBuilt();
      else sfx?.wallBuilt(ev);
      return;
    }
    case 'wallHit': {
      worldObjects.shakeWall(ev.wallId);
      sfx?.wallHit(ev);
      return;
    }
    case 'wallBroken': {
      effects.burst(ev.x, ev.y + 0.6, ev.z, 40, 5);
      sfx?.wallBreak(ev);
      return;
    }
    case 'guardianHit': {
      const guardian = findGuardian(game.world, ev.team);
      if (guardian) actorsView.get(guardian.id)?.playHit();
      const ours = ev.team === local.team;
      const mine = ev.ownerId === local.id;
      if (ev.amount > 0) {
        sfx?.guardianRepair(ev);
        if (mine) hud.flashHit(`修好 +${Math.round(ev.amount)}`, false);
      } else if (ev.amount < 0) {
        sfx?.guardianHit(ev, ours);
        if (mine) {
          hud.flashHit(`雪人 ${Math.round(ev.amount)}`, false);
          sfx?.guardianConfirm();
        } else if (ours && game.world.time - alarmTime > 6) {
          alarmTime = game.world.time;
          sfx?.alarm();
          hud.toast('我方的大雪人正在挨打！');
        }
      }
      return;
    }
    case 'phase': {
      if (ev.phase === 'play') {
        goTime = time;
        sfx?.countdown(true);
      } else if (ev.phase === 'over') {
        showResult(ev.winner);
      }
      return;
    }
    case 'impact': {
      const { hit } = ev;
      if (hit.kind === 'expired') return;
      if (hit.kind !== 'target') {
        effects.burst(hit.x, hit.y, hit.z, 8, 2.5);
        if (hit.kind === 'ground') effects.splat(hit.x, hit.z, cfg.snowballRadius * 2.2);
        // 砸在玩家筑的雪墙上另有 wallHit 事件负责出声
        if (hit.look !== 'wall') sfx?.impact(hit, hit.look);
        return;
      }
      const victim = hit.targetId === undefined ? undefined : game.actor(hit.targetId);
      effects.burst(hit.x, hit.y, hit.z, 16, 4);
      // 打在大雪人身上的反馈由 guardianHit 事件负责
      if (!victim || victim.guardian) return;
      const landed = ev.freezeAdded > 0;
      if (landed) actorsView.get(victim.id)?.playHit();

      if (victim === local) {
        if (landed) {
          sfx?.hurt(local.freeze / cfg.freezeMax);
          // 雪球飞来的方向相对当前视角的夹角，顺时针为正
          const { yaw } = controls.look;
          const right = -ev.dirX * Math.cos(yaw) + ev.dirZ * Math.sin(yaw);
          const front = ev.dirX * Math.sin(yaw) + ev.dirZ * Math.cos(yaw);
          hud.showHitDirection(Math.atan2(right, front));
          shake(right);
        }
      } else {
        sfx?.bodyHit(hit);
      }
      if (landed && ev.kind === 'ice') sfx?.iceHit(victim === local ? undefined : hit);

      if (ev.ownerId === local.id && knockoutSeq !== seq) {
        if (landed) {
          const now = game.world.time;
          combo = now - comboTime < COMBO_WINDOW ? combo + 1 : 0;
          comboTime = now;
          hud.flashHit(`+${Math.round(ev.freezeAdded)}`, false);
          sfx?.hitConfirm(combo);
        } else if (victim.protectTime > 0) {
          hud.flashHit('保护中', false);
        }
      }
      return;
    }
  }
}

function inZone(actor: Actor, team: number): boolean {
  const zone = game.map.bases[team === 0 ? 0 : 1];
  return Math.hypot(actor.state.x - zone.x, actor.state.z - zone.z) < zone.radius;
}

function noticeText(): string {
  const local = game.local;
  const p = local.state;
  if (local.snowmanTime > 0 || game.world.phase !== 'play') return '';
  if (lastInput.build && !local.channel && p.action === 'normal') {
    const { problem } = checkWall(game.world, local);
    if (problem === 'ammo') return `筑雪墙需要 ${Math.round(cfg.wallCost)} 个雪球`;
    if (problem === 'ground') return '只能在雪地上筑雪墙';
    if (problem === 'blocked') return '这里放不下雪墙';
  }
  if (lastInput.scoop && p.action !== 'dodging' && p.action !== 'recovering') {
    if (p.ammo >= cfg.maxAmmo) return '雪球已满';
    if (game.map.groundAt(p.x, p.z) !== 'snow') return '这里不能搓雪（冰面或硬地）';
  }
  if (lastInput.charge && !p.charging && p.ammo === 0 && p.action === 'normal') {
    return '没有雪球了，先搓雪';
  }
  return '';
}

function bannerText(): string {
  const local = game.local;
  if (game.world.phase !== 'play') return '';
  if (local.snowmanTime > 0) {
    const hint = game.setup.allies > 0 ? '，队友可以来救你' : '';
    return `你被打成雪人了！${Math.ceil(local.snowmanTime)} 秒后重生${hint}`;
  }
  if (inZone(local, 1 - local.team)) return '对方基地太冷了，快离开！';
  if (local.protectTime > 0) return `保护 ${Math.ceil(local.protectTime)} 秒（扔雪球会提前结束）`;
  return '';
}

function goalText(): string {
  const world = game.world;
  if (world.phase === 'over') return '';
  if (world.mode === 'guard') {
    return world.overtime ? '加时赛 · 先打中对方大雪人的一方获胜' : '打倒对方的大雪人，守住自己的';
  }
  return world.overtime ? '加时赛 · 下一分决胜' : `先打出 ${targetScore(world)} 个雪人的一方获胜`;
}

function timerText(): string {
  const world = game.world;
  if (world.phase === 'ready') return '准备';
  if (world.phase === 'over') return '结束';
  if (world.overtime) return '加时';
  const t = Math.ceil(world.timeLeft);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

function tick(): void {
  const before = lastInput;
  lastInput = controls.sample(++seq);
  const local = game.local;
  const playing = game.world.phase === 'play';
  const tryingToThrow = lastInput.charge && !before.charge;
  if (playing && tryingToThrow && local.snowmanTime <= 0 && local.state.ammo === 0 && local.state.action === 'normal') {
    audio.sfx?.empty();
  }
  for (const ev of game.tick(lastInput, opts.botDifficulty)) handleEvent(ev);

  // 开局倒计时每秒一声；最后十秒每秒一声提醒
  const world = game.world;
  const second = Math.ceil(world.timeLeft - 1e-6);
  if (second !== lastSecond) {
    lastSecond = second;
    if (world.phase === 'ready') audio.sfx?.countdown(false);
    else if (world.phase === 'play' && !world.overtime && second > 0 && second <= 10) audio.sfx?.clock();
  }
}

function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  time += dt;

  const wanted = currentSetup();
  const current = game.setup;
  if (
    wanted.map !== current.map ||
    wanted.mode !== current.mode ||
    wanted.allies !== current.allies ||
    wanted.enemies !== current.enemies
  ) {
    resetMatch();
  }

  // 菜单打开时对局暂停，画面照常渲染
  if (!paused()) {
    acc += dt;
    while (acc >= TICK_DT) {
      tick();
      acc -= TICK_DT;
    }
  }
  const alpha = acc / TICK_DT;

  const world = game.world;
  const map = game.map;
  const local = game.local;
  const p = local.state;
  const { yaw, pitch } = controls.look;
  const isSnowman = local.snowmanTime > 0;
  const playing = world.phase === 'play';
  // 变成雪人后镜头拉到身后，好看清自己的处境和赶来的队友
  const firstPerson = firstPersonWanted() && !isSnowman;

  let px = p.x;
  let py = p.y;
  let pz = p.z;
  for (const f of actorsView.update(world, local.id, alpha, dt, time, yaw, cfg, map)) {
    if (f.actor === local) {
      px = f.x;
      py = f.y;
      pz = f.z;
    }
    if (!f.stepped) continue;
    const surface = map.groundAt(f.x, f.z);
    if (f.actor === local) audio.sfx?.footstep(surface);
    else if (audible(f.actor)) audio.sfx?.footstep(surface, f, 0.8);
    if (surface === 'snow') effects.burst(f.x, f.y + 0.05, f.z, 2, 0.9);
  }
  actorsView.get(local.id)?.setHidden(firstPerson);
  worldObjects.sync(world, time, dt);
  effects.syncBalls(world.balls, alpha, cfg.snowballRadius);

  const chargeFraction = cfg.maxChargeTime > 0 ? p.chargeTime / cfg.maxChargeTime : 1;
  const charging = p.charging && !isSnowman && playing;

  const speed = Math.hypot(p.vx, p.vz);
  const moving = playing && !isSnowman ? clamp(speed / cfg.moveSpeed, 0, 1.2) : 0;
  const busy = p.action === 'scooping' || local.channel !== null;
  const diving = p.action === 'dodging' || p.action === 'recovering';
  // 竖屏时把视野拉大一些，不然左右两边几乎什么都看不到
  const portrait = camera.aspect < 1 ? 1 + (1 - camera.aspect) * 0.5 : 1;
  const fov = Math.min(100, (firstPerson ? FIRST_PERSON_FOV : THIRD_PERSON_FOV) * portrait);
  if (camera.fov !== fov) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  if (firstPerson) {
    // 搓雪时蹲下，扑倒时贴近地面
    const eyeTarget = p.action === 'dodging' ? 0.6 : p.action === 'recovering' ? 0.9 : busy ? 1.05 : EYE_HEIGHT;
    eye += (eyeTarget - eye) * (1 - Math.exp(-dt * 12));
    bobPhase += speed * dt * 2.9;
    kick *= Math.exp(-dt * 7);
    const bob = diving ? 0 : Math.abs(Math.sin(bobPhase)) * 0.035 * moving;
    const roll = kick * 0.07 + (diving ? 0 : Math.sin(bobPhase) * 0.004 * moving);
    updateFirstPersonCamera(camera, px, py + bob, pz, yaw, pitch, eye, roll);
    viewModel.update(
      dt,
      time,
      {
        ammo: p.ammo,
        charge: charging ? chargeFraction : -1,
        busy,
        lowered: diving,
        moving,
        special: local.special,
        ballRadius: cfg.snowballRadius,
      },
      camera.aspect,
    );
  } else {
    eye = EYE_HEIGHT;
    kick = 0;
    updateCamera(camera, px, py, pz, yaw, pitch, opts.camDistance, map);
  }
  view.update(dt, time);

  if (charging && opts.previewFraction > 0) {
    const spec = computeThrow(px, py, pz, yaw, pitch, chargeFraction, cfg);
    // 冰球飞得更快，预览要按实际扔出去的那个雪球来算；三连发只画中间那一个
    const { specs } = specialThrow(spec, local.special, cfg);
    const shown = specs[Math.floor(specs.length / 2)] ?? spec;
    const targets = { map, targets: targetsAgainst(world, local.team) };
    effects.showPreview(
      predictTrajectory(shown, targets, cfg, TICK_DT, local.id).points,
      opts.previewFraction,
      camera.position,
    );
  } else {
    effects.showPreview(null, 0);
  }
  effects.update(dt);

  // 对方的雪球擦着镜头飞过时的呼啸声，每个雪球只响一次
  for (const ball of world.balls) {
    if (ball.team === local.team || heardBalls.has(ball.id)) continue;
    const d = Math.hypot(ball.x - camera.position.x, ball.y - camera.position.y, ball.z - camera.position.z);
    if (d < 2.6) {
      heardBalls.add(ball.id);
      audio.sfx?.flyby(ball);
    }
  }
  if (heardBalls.size > 200) heardBalls.clear();

  if (charging && chargeFraction >= 1) {
    if (!chargeFullPlayed) audio.sfx?.chargeFull();
    chargeFullPlayed = true;
  } else {
    chargeFullPlayed = false;
  }
  audio.frame(
    camera.position,
    lookDir(yaw, pitch),
    opts.sfxVolume,
    opts.musicVolume,
    busy && !isSnowman && playing && !paused(),
    charging ? chargeFraction : -1,
  );

  const inEnemyBase = playing && !isSnowman && inZone(local, 1 - local.team);
  if (inEnemyBase && !paused()) {
    chillTimer -= dt;
    if (chillTimer <= 0) {
      chillTimer = 0.9;
      audio.sfx?.chill();
    }
  } else {
    chillTimer = 0;
  }

  // ---------- 界面 ----------
  const s = local.stats;
  const rate = s.throws > 0 ? `（${Math.round((s.hits / s.throws) * 100)}%）` : '';
  if (world.mode === 'guard') {
    hud.setScoreLabels('我方雪人', '对方雪人');
    hud.setScore(
      Math.ceil(findGuardian(world, local.team)?.hp ?? 0),
      Math.ceil(findGuardian(world, 1 - local.team)?.hp ?? 0),
    );
  } else {
    hud.setScoreLabels('红队（我方）', '蓝队');
    hud.setScore(world.scores[0], world.scores[1]);
  }
  hud.setTimer(timerText(), playing && !world.overtime && world.timeLeft <= 10);
  hud.setGoal(goalText());
  hud.setStats(
    `命中 ${s.hits} / 投掷 ${s.throws}${rate} · 打成雪人 ${s.knockouts} · 被冻 ${s.timesFrozen} · 救人 ${s.rescues}`,
  );
  hud.setAmmo(isSnowman ? 0 : p.ammo, Math.round(cfg.maxAmmo));
  hud.setCharge(charging, chargeFraction);
  hud.setDodge(cfg.dodgeCooldown > 0 ? 1 - p.dodgeCooldown / cfg.dodgeCooldown : 1);
  hud.setFreeze(Math.min(1, local.freeze / cfg.freezeMax), isSnowman);
  hud.setNotice(noticeText());
  hud.setBanner(bannerText());

  const channel = isSnowman ? null : local.channel;
  if (channel) {
    const mate = channel.kind === 'rescue' ? game.actor(channel.targetId) : undefined;
    const total = channel.kind === 'rescue' ? cfg.rescueTime : cfg.wallBuildTime;
    hud.setWork(true, total > 0 ? channel.progress / total : 1, mate ? `正在救 ${mate.name}…` : '正在筑雪墙…');
  } else {
    hud.setWork(p.action === 'scooping', cfg.scoopTime > 0 ? p.scoopProgress / cfg.scoopTime : 0);
  }

  const mate = playing && !channel ? rescueTarget(world, local) : null;
  hud.setPrompt(mate ? `${controls.touchMode ? '按住「救」' : '按住 F '}救起 ${mate.name}` : '');
  touchRoot.classList.toggle('can-rescue', mate !== null || channel?.kind === 'rescue');

  const special = isSnowman ? null : local.special;
  if (special) hud.setItem(ITEM_INFO[special].name, `#${ITEM_INFO[special].color.toString(16).padStart(6, '0')}`);
  else hud.setItem('', '');

  const buffs: string[] = [];
  if (!isSnowman) {
    if (local.shieldTime > 0) buffs.push(`护盾 ${Math.ceil(local.shieldTime)} 秒`);
    if (local.bootsTime > 0) buffs.push(`雪地靴 ${Math.ceil(local.bootsTime)} 秒`);
    if (local.slowTime > 0) buffs.push(`!被黏住 ${Math.ceil(local.slowTime)} 秒`);
    if (playing && local.freeze > 0 && inZone(local, local.team)) buffs.push('营火取暖中');
    if (inEnemyBase) buffs.push('!受冻中');
  }
  hud.setBuffs(buffs);

  if (world.phase === 'ready') hud.setCountdown(paused() ? '' : String(Math.ceil(world.timeLeft - 1e-6)));
  else hud.setCountdown(time - goTime < 0.9 ? '开始！' : '');

  if (world.phase === 'over' && !paused()) {
    resultTimer -= dt;
    const left = Math.max(0, Math.ceil(resultTimer));
    hud.setResultAuto(controls.touchMode ? `${left} 秒后自动开始下一局` : `${left} 秒后自动开始下一局 · 按 Enter 立即开始`);
    if (resultTimer <= 0) resetMatch();
  }

  renderer.render(scene, camera);
  if (firstPerson) viewModel.render(renderer);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

if (import.meta.env.DEV) {
  // 仅开发时暴露，方便在浏览器控制台里查看和驱动游戏状态
  (window as unknown as { __snowball: unknown }).__snowball = {
    game,
    controls,
    cfg,
    opts,
    camera,
    audio,
    renderer,
    view,
    hud,
    setOption,
    openMenu,
    closeMenu,
    resetMatch,
  };
}
