import type { MapDef } from '../types.ts';
import { ICE_VALLEY } from './icevalley.ts';
import { XMAS_MARKET } from './market.ts';
import { PINE_TOWN } from './pinetown.ts';

export * from './range.ts';
export * from './pinetown.ts';
export * from './icevalley.ts';
export * from './market.ts';
export { STALL, TREE_TRUNK } from './kit.ts';

/** 可以选择的对战地图 */
export const MAPS: readonly MapDef[] = [PINE_TOWN, ICE_VALLEY, XMAS_MARKET];
