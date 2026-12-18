import type {
  BulkTransferItem,
  BulkTransferKind,
  CardInstance,
  CastStateSnapshot,
  CompressedTreeNode,
  EdgeType,
  ProjectileGroup,
  SimulationTrace,
  TraceEvent,
} from './trace.js';
import type { EnvConfig, SimulationOptions, WandConfig } from './wand.js';

export type ModuleId = 'deckFlow' | 'evalTree' | 'evalStack' | 'castState' | 'projectiles' | 'envParams';

export type PacingPreset = 'detailed' | 'normal' | 'fast';

export interface LayoutRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ModuleLayoutOverride {
  x?: number | string;
  y?: number | string;
  width?: number | string;
  height?: number | string;
}

export type EasingName =
  | 'linear'
  | 'easeOutCubic'
  | 'easeInOutCubic'
  | 'easeOutBack'
  | 'easeOutQuad'
  | 'easeInOutSine';

export interface ActiveCardFlight {
  instanceId: number;
  actionId: string;
  fromZone: 'deck' | 'hand' | 'discarded' | 'alwaysCast';
  toZone: 'deck' | 'hand' | 'discarded' | 'alwaysCast';
  fromIndex: number;
  toIndex: number;
  isWrap?: boolean;
  rejected?: 'mana' | 'uses';
  highlightColor?: string;
}

export interface CastStateDelta {
  field: string;
  label: string;
  deltaText: string;
  positive: boolean;
}

export interface CameraState {
  scale: number;
  focusModule: ModuleId | null;
}

export interface ActiveActionFrame {
  nodeId: string;
  instanceId?: number;
  actionId: string;
  edgeType?: EdgeType;
}

export interface ActiveCastWait {
  waitKind: 'cast_delay' | 'recharge';
  castDelayFrames: number;
  reloadFrames: number;
  extraDelayFrames: number;
  totalWaitFrames: number;
  reloaded: boolean;
  manaGain: number;
}

export type TreeNodeTarget = string | null;

export interface TreeFocusCue {
  step: number;
  target: TreeNodeTarget;
}

export type SpotlightMode = 'once' | 'all';

export type SpotlightNodeSpec =
  | string
  | {
      target: string;
      mode?: SpotlightMode;
    };

export type SpotlightLogCategory = 'stat' | 'extra' | 'projectile' | 'draw' | 'act' | 'exit';

export interface SpotlightLogBadge {
  labelEn: string;
  labelZh: string;
  color: string;
}

export interface SpotlightLogEntry {
  id: number;
  category: SpotlightLogCategory;
  textEn: string;
  textZh: string;
  badge?: SpotlightLogBadge;
  accentColor: string;
}

export interface SpotlightFrame {
  nodeId: string;
  rowId: string | null;
  instanceId?: number;
  actionId: string;
  entries: SpotlightLogEntry[];
  litChildInstanceIds: number[];
  litChildNodeIds: string[];
  activeChildNodeId?: string;
  activeChildInstanceId?: number;
}

export interface EvalTreeScrollAnchor {
  rowId: string;
  mode: 'center' | 'reveal';
  lockedRowCount?: number;
  rowIndex?: number;
  prev?: EvalTreeScrollAnchor | null;
}

export interface CardHighlightStyle {
  color: string;
  alpha: number;
  lineWidth: number;
  dashed?: boolean;
}

export interface CardLandingHighlight extends CardHighlightStyle {
  instanceId: number;
}

export interface StageState {
  stepIndex: number;
  castNumber: number;
  visibleModules: ModuleId[];
  layoutOverrides: Partial<Record<ModuleId, ModuleLayoutOverride>>;
  wandMeta: Partial<WandConfig>;
  envParams: EnvConfig;
  mana: number;
  manaMax: number;
  reloadTime: number;
  deck: CardInstance[];
  hand: CardInstance[];
  discarded: CardInstance[];
  alwaysCasts: CardInstance[];
  compressedTrees: CompressedTreeNode[];
  activeTreeRowId: string | null;
  evalTreeScrollAnchor: EvalTreeScrollAnchor | null;
  evalTreeScrollY: number;
  castState: CastStateSnapshot | null;
  rootCastState: CastStateSnapshot | null;
  currentBlockIndex: number;
  lastDeltas: CastStateDelta[];
  projectileGroups: ProjectileGroup[];
  reloading: boolean;
  statusBanner: string | null;
  camera: CameraState;
  activeFlight: ActiveCardFlight | null;
  activeActionStack: ActiveActionFrame[];
  landingHighlight: CardLandingHighlight | null;
  activeRootGroupId: string | null;
  activeProjectileGroupId: string | null;
  activeCastWait: ActiveCastWait | null;
  spotlightStack: SpotlightFrame[];
  spotlightRowIds: string[];
}

export type StepOpType =
  | 'init_deck'
  | 'draw_spell'
  | 'move_card'
  | 'bulk_card_transfer'
  | 'discard_hand'
  | 'wrap_discard_to_deck'
  | 'shuffle_deck'
  | 'add_always_cast'
  | 'remove_always_cast'
  | 'remove_depleted_card'
  | 'consume_spell_use'
  | 'reject_card'
  | 'pulse_card'
  | 'push_active_action'
  | 'pop_active_action'
  | 'grow_tree_node'
  | 'increment_tree_repeat'
  | 'fold_tree_subtree'
  | 'activate_tree_node'
  | 'focus_tree_node'
  | 'mark_recursion_limit'
  | 'set_compressed_trees'
  | 'enter_spotlight'
  | 'spotlight_log'
  | 'spotlight_illuminate_child'
  | 'exit_spotlight'
  | 'update_cast_state'
  | 'set_mana'
  | 'trigger_reload'
  | 'update_env_param'
  | 'spawn_projectile_group'
  | 'add_projectile_to_group'
  | 'attach_trigger_payload'
  | 'set_projectile_groups'
  | 'set_active_projectile_group'
  | 'show_module'
  | 'hide_module'
  | 'move_module'
  | 'focus_region'
  | 'reset_camera'
  | 'set_status_banner'
  | 'cast_wait'
  | 'wait';

export interface StepAnimationOp {
  type: StepOpType;
  payload: Record<string, unknown>;
  easing?: EasingName;
  highlightColor?: string;
}

export interface AnimationStep {
  stepIndex: number;
  label: string;
  durationSec: number;
  ops: StepAnimationOp[];
  sourceEvent?: TraceEvent;
}

export interface StepFrameSample {
  stepIndex: number;
  progress: number;
  completed: boolean;
  preState: StageState;
  postState: StageState;
  activeOps: StepAnimationOp[];
  easing: EasingName;
}

export interface FramePlanItem {
  frameIndex: number;
  stepIndex: number;
  progress: number;
  completed: boolean;
  timeSec: number;
}

export interface CompileHooks {
  onCastStart?: (castNumber: number, event: TraceEvent) => Promise<void> | void;
  onCastEnd?: (castNumber: number, event: TraceEvent) => Promise<void> | void;
  beforeEvent?: (event: TraceEvent) => Promise<void> | void;
  afterEvent?: (event: TraceEvent) => Promise<void> | void;
}

export interface CompileOptions {
  modules?: ModuleId[];
  pacing?: PacingPreset;
  speed?: number;
  layoutOverrides?: Partial<Record<ModuleId, ModuleLayoutOverride>>;
  hooks?: CompileHooks;
  treeFocusCues?: TreeFocusCue[];
  spotlightNodes?: SpotlightNodeSpec[];
}

export interface SceneStageApi {
  setVisibleModules(modules: ModuleId[]): void;
  setLayoutOverride(moduleId: ModuleId, override: ModuleLayoutOverride): void;
  setWandMeta(wand: Partial<WandConfig>): void;
  setEnvParams(env: EnvConfig): void;
  initDeck(spells: Array<string | CardInstance>, alwaysCasts?: Array<string | CardInstance>): void;
  setSpotlightRowIds(rowIds: string[]): void;
}

export interface DrawSpellParams {
  fromIndex?: number;
  toZone?: 'hand' | 'discarded';
  duration?: number;
  highlightColor?: string;
  easing?: EasingName;
}

export interface MoveCardParams {
  fromZone: 'deck' | 'hand' | 'discarded' | 'alwaysCast';
  toZone: 'deck' | 'hand' | 'discarded' | 'alwaysCast';
  fromIndex: number;
  toIndex?: number;
  instanceId?: number;
  isWrap?: boolean;
  isDraw?: boolean;
  spotlightDraw?: boolean;
  spotlightTransfer?: boolean;
  duration?: number;
  highlightColor?: string;
  easing?: EasingName;
}

export interface BulkCardTransferParams {
  transferKind: BulkTransferKind;
  items: BulkTransferItem[];
  isWrap?: boolean;
  spotlightTransfer?: boolean;
  duration?: number;
  easing?: EasingName;
}

export interface GrowTreeNodeParams {
  rowId: string;
  parentRowId: string | null;
  actionId: string;
  castNumber?: number;
  edgeType?: EdgeType;
  timerFrames?: number;
  recursionLevel?: number;
  recursionLimited?: boolean;
  iteration?: number;
  iterationLimited?: boolean;
  duration?: number;
  highlightColor?: string;
}

export interface SceneAnimApi {
  drawSpell(params?: DrawSpellParams): Promise<void>;
  moveCard(params: MoveCardParams): Promise<void>;
  discardHand(params?: { duration?: number }): Promise<void>;
  wrapDiscardToDeck(params?: { duration?: number; highlightColor?: string }): Promise<void>;
  shuffleDeck(params?: { newOrder?: number[]; duration?: number }): Promise<void>;
  addAlwaysCast(params: { actionId: string; instanceId?: number; duration?: number }): Promise<void>;
  removeAlwaysCast(params: { index?: number; duration?: number }): Promise<void>;
  consumeSpellUse(params: { zone: 'deck' | 'hand' | 'discarded'; index: number; usesRemaining: number; duration?: number }): Promise<void>;
  rejectCard(params: { fromIndex?: number; reason: 'mana' | 'uses'; actionId?: string; duration?: number }): Promise<void>;
  pulseCard(params: { zone: 'deck' | 'hand' | 'discarded'; index: number; color?: string; duration?: number }): Promise<void>;

  growTreeNode(params: GrowTreeNodeParams): Promise<void>;
  incrementTreeRepeat(params: { rowId: string; repeatCount: number; duration?: number }): Promise<void>;
  foldTreeSubtree(params: { targetRowId: string; removedRowId: string; repeatCount: number; duration?: number }): Promise<void>;
  activateTreeNode(params: { rowId: string | null; duration?: number }): Promise<void>;
  focusTreeNode(params: { target: TreeNodeTarget; duration?: number }): Promise<void>;
  markRecursionLimit(params: { rowId: string; recursionLevel?: number; duration?: number }): Promise<void>;

  enterSpotlight(params: { nodeId: string; rowId?: string | null; instanceId?: number; actionId: string; duration?: number }): Promise<void>;
  spotlightLog(params: { entry: Omit<SpotlightLogEntry, 'id'>; duration?: number }): Promise<void>;
  exitSpotlight(params?: { nodeId?: string; duration?: number }): Promise<void>;

  updateCastState(params: { snapshot: CastStateSnapshot; deltas?: CastStateDelta[]; duration?: number }): Promise<void>;
  setMana(params: { mana: number; manaMax?: number; duration?: number }): Promise<void>;
  triggerReload(params: { reloadTime: number; duration?: number }): Promise<void>;
  updateEnvParam(params: { key: keyof EnvConfig; value: unknown; duration?: number }): Promise<void>;

  spawnProjectileGroup(params: { group: ProjectileGroup; duration?: number }): Promise<void>;
  addProjectileToGroup(params: { groupId: string; projectile: string; duration?: number }): Promise<void>;
  attachTriggerPayload(params: { parentGroupId: string; childGroup: ProjectileGroup; duration?: number }): Promise<void>;

  showModule(moduleId: ModuleId, params?: { duration?: number }): Promise<void>;
  hideModule(moduleId: ModuleId, params?: { duration?: number }): Promise<void>;
  moveModule(moduleId: ModuleId, override: ModuleLayoutOverride, params?: { duration?: number }): Promise<void>;
  focusRegion(moduleId: ModuleId, params?: { scale?: number; duration?: number }): Promise<void>;
  resetCamera(params?: { duration?: number }): Promise<void>;
  wait(duration?: number, label?: string): Promise<void>;

  parallel(...tasks: Array<Promise<void>>): Promise<void>;
  sequence(...tasks: Array<() => Promise<void>>): Promise<void>;
}

export interface SceneContext {
  readonly stage: SceneStageApi;
  readonly anim: SceneAnimApi;
  simulate(
    wand: Partial<WandConfig> & { spells: Array<string | WandConfig['spells'][number]> },
    env?: EnvConfig,
    options?: SimulationOptions,
  ): Promise<SimulationTrace>;
  emitRawStep(label: string, ops: StepAnimationOp[], durationSec?: number, sourceEvent?: TraceEvent): Promise<void>;
}

export type SceneBuilder = (ctx: SceneContext) => Promise<void> | void;
