import type { EnvConfig, WandConfig } from './wand.js';

export const SpellType = {
  PROJECTILE: 0,
  STATIC_PROJECTILE: 1,
  MODIFIER: 2,
  DRAW_MANY: 3,
  MATERIAL: 4,
  OTHER: 5,
  UTILITY: 6,
  PASSIVE: 7,
} as const;

export type SpellType = (typeof SpellType)[keyof typeof SpellType];

export interface SpellDefinition {
  id: string;
  modId?: string;
  nameKey: string;
  nameEn: string;
  nameZh: string;
  descriptionKey: string;
  type: SpellType;
  mana: number;
  maxUses: number;
  recursive: boolean;
  sprite: string;
  bgSprite: string;
  relatedProjectiles?: string[];
}

export interface CardInstance {
  instanceId: number;
  actionId: string;
  deckIndex: number;
  usesRemaining: number;
  isAlwaysCast: boolean;
  sprite: string;
  type: SpellType;
  mana: number;
}

export interface ExtraEntityEntry {
  id: string;
  count: number;
}

export interface CastStateSnapshot {
  action_id: string;
  action_type: number;
  action_mana_drain: number;
  action_draw_many_count: number;
  state_shuffled: boolean;
  state_cards_drawn: number;
  state_discarded_action: boolean;
  state_destroyed_action: boolean;
  fire_rate_wait: number;
  reload_time: number;
  speed_multiplier: number;
  child_speed_multiplier: number;
  dampening: number;
  explosion_radius: number;
  spread_degrees: number;
  pattern_degrees: number;
  screenshake: number;
  recoil: number;
  damage_melee_add: number;
  damage_projectile_add: number;
  damage_electricity_add: number;
  damage_fire_add: number;
  damage_explosion_add: number;
  damage_ice_add: number;
  damage_slice_add: number;
  damage_healing_add: number;
  damage_curse_add: number;
  damage_drill_add: number;
  damage_null_all: number;
  damage_critical_chance: number;
  damage_critical_multiplier: number;
  explosion_damage_to_materials: number;
  knockback_force: number;
  lightning_count: number;
  material: string;
  material_amount: number;
  trail_material: string;
  trail_material_amount: number;
  bounces: number;
  gravity: number;
  light: number;
  blood_count_multiplier: number;
  gore_particles: number;
  ragdoll_fx: number;
  friendly_fire: boolean;
  physics_impulse_coeff: number;
  lifetime_add: number;
  extra_entities: Record<string, number>;
  extra_entities_list?: ExtraEntityEntry[];
  last_extra_entity?: string;
  game_effect_entities: string;
  projectiles: string[];
  shot_type: string;
  timer: number;
}

export type EdgeType =
  | 'root'
  | 'draw'
  | 'always_cast'
  | 'trigger'
  | 'timer'
  | 'death_trigger'
  | 'copy'
  | 'divide';

export interface EvalTreeNode {
  nodeId: string;
  parentId: string | null;
  actionId: string;
  castNumber: number;
  edgeType: EdgeType;
  timerFrames?: number;
  recursionLevel: number;
  iteration: number;
  drawStep?: number;
  drawTotal?: number;
  recursionLimited?: boolean;
  flavorProjectiles?: string[];
  stepIndex: number;
}

export interface CompressedTreeNode {
  rowId: string;
  parentRowId: string | null;
  actionId: string;
  castNumber: number;
  edgeType: EdgeType;
  timerFrames?: number;
  recursionLevel?: number;
  recursionLimited?: boolean;
  iteration?: number;
  iterationLimited?: boolean;
  flavorProjectiles?: string[];
  repeatCount: number;
  stepIndices: number[];
  signature: string;
  children: CompressedTreeNode[];
}

export interface ProjectileGroup {
  groupId: string;
  blockIndex?: number;
  castNumber: number;
  triggerType: 'root' | 'trigger' | 'timer' | 'death_trigger';
  timerFrames?: number;
  parentProjectile?: string;
  projectiles: string[];
  children: ProjectileGroup[];
  castState: CastStateSnapshot;
}

export type CardZone = 'deck' | 'hand' | 'discarded' | 'alwaysCast';

export type BulkTransferKind =
  | 'hand_to_discarded'
  | 'discarded_to_deck'
  | 'reset_discard'
  | 'spell_skip';

export interface BulkCardMoveItem {
  kind: 'move';
  actionId: string;
  instanceId: number;
  source: CardZone;
  dest: CardZone;
  fromIndex: number;
  toIndex: number;
  isWrap?: boolean;
}

export interface BulkCardDestroyItem {
  kind: 'remove_always_cast' | 'remove_depleted';
  actionId: string;
  instanceId: number;
  source: 'hand';
  fromIndex: number;
}

export type BulkTransferItem = BulkCardMoveItem | BulkCardDestroyItem;

export type TraceEventType =
  | 'cast_start'
  | 'order_deck'
  | 'always_cast_add'
  | 'card_move'
  | 'bulk_card_transfer'
  | 'not_enough_mana'
  | 'no_uses_left'
  | 'action_start'
  | 'action_end'
  | 'recursion_limit'
  | 'new_cast_state'
  | 'projectile_add'
  | 'trigger_begin'
  | 'trigger_end'
  | 'register_action'
  | 'uses_changed'
  | 'always_cast_remove'
  | 'depleted_card_remove'
  | 'reload_start'
  | 'cast_done'
  | 'cast_wait';

export interface SpellStatMicroOp {
  kind: 'stat';
  ownerNodeId: string;
  ownerInstanceId?: number;
  scope: 'c' | 'shot_effects' | 'global';
  field: string;
  op: 'add' | 'mul' | 'set';
  oldValue?: unknown;
  newValue: unknown;
  delta?: number;
  factor?: number;
  castState?: CastStateSnapshot;
  reloadTime?: number;
}

export interface SpellExtraMicroOp {
  kind: 'extra';
  ownerNodeId: string;
  ownerInstanceId?: number;
  field: 'extra_entities' | 'game_effect_entities';
  entities: string[];
  castState?: CastStateSnapshot;
  reloadTime?: number;
}

export interface SpellDrawMicroOp {
  kind: 'draw';
  ownerNodeId: string;
  ownerInstanceId?: number;
  count: number;
  skipped: boolean;
}

export interface SpellActMicroOp {
  kind: 'act';
  ownerNodeId: string;
  ownerInstanceId?: number;
  targetActionId: string;
  targetInstanceId?: number;
}

export type SpellMicroOp =
  | SpellStatMicroOp
  | SpellExtraMicroOp
  | SpellDrawMicroOp
  | SpellActMicroOp;

export interface TraceEvent {
  stepIndex: number;
  castNumber: number;
  type: TraceEventType;
  info: Record<string, unknown>;
  mana: number;
  currentReloadTime: number;
  deck: CardInstance[];
  hand: CardInstance[];
  discarded: CardInstance[];
  castState: CastStateSnapshot;
  rootCastState?: CastStateSnapshot;
  currentBlockIndex?: number;
  activeNodeId?: string;
  compressedRowId?: string;
  compressedTreesSnapshot?: CompressedTreeNode[];
  projectileGroupsSnapshot?: ProjectileGroup[];
  preMicroOps?: SpellMicroOp[];
}

export interface SimulationTrace {
  wand: WandConfig;
  env: EnvConfig;
  startDeck: CardInstance[];
  alwaysCasts: CardInstance[];
  events: TraceEvent[];
  compressedTrees: CompressedTreeNode[];
  projectileGroups: ProjectileGroup[];
  totalSteps: number;
  totalCasts: number;
  truncated: boolean;
  maxSteps: number;
}
