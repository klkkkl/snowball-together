import { DEFAULT_CONFIG, RANGE_MAP, TICK_RATE } from '@snowball/shared';

// 阶段 0 只做单机手感原型，服务端在阶段 1（联机原型）实现。
// 这里只确认共享包可以在 Node 中直接加载。
console.log(
  `服务端尚未实现。共享模拟已加载：地图「${RANGE_MAP.name}」，每秒 ${TICK_RATE} 步，移动速度 ${DEFAULT_CONFIG.moveSpeed} 米/秒。`,
);
