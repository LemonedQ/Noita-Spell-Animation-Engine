import { resolveAssetPaths, getBackgroundSpritePath } from '../assets/index.js';
import { TranslationStore } from '../assets/translations.js';
import { resolveEffectiveModConfig } from '../mods/index.js';
import type {
  BulkTransferItem,
  BulkTransferKind,
  CardInstance,
  CardZone,
  CastStateSnapshot,
  CompressedTreeNode,
  EnvConfig,
  ProjectileGroup,
  SimulationOptions,
  SimulationTrace,
  SpellDefinition,
  SpellMicroOp,
  SpellType,
  TraceEvent,
  TraceEventType,
  WandConfig,
} from '../types/index.js';
import { createNoitaLuaRuntime, toJsArray, type LuaRuntime } from './luaBridge.js';
import { OnlineTreeCompressor, cloneCompressedTrees } from './treeCompressor.js';

export const DEFAULT_MAX_STEPS = 1000;
export const DEFAULT_HARD_MAX_STEPS = 10000;
export const DEFAULT_MAX_CASTS = 26;
export const DEFAULT_HISTORY_WINDOW = 2000;
export const DEFAULT_CHECKPOINT_INTERVAL = 100;

export function createDefaultWandConfig(overrides?: Partial<WandConfig>): WandConfig {
  return {
    actionsPerRound: overrides?.actionsPerRound ?? 1,
    shuffleDeckWhenEmpty: overrides?.shuffleDeckWhenEmpty ?? false,
    reloadTime: overrides?.reloadTime ?? 20,
    castDelay: overrides?.castDelay ?? 10,
    manaMax: overrides?.manaMax ?? 200,
    manaChargeSpeed: overrides?.manaChargeSpeed ?? 100,
    capacity: overrides?.capacity ?? Math.max(10, overrides?.spells?.length ?? 1),
    spreadDegrees: overrides?.spreadDegrees ?? 0,
    speedMultiplier: overrides?.speedMultiplier ?? 1,
    spells: overrides?.spells ?? [],
    alwaysCasts: overrides?.alwaysCasts ?? [],
  };
}

function normalizeCardList(raw: unknown): CardInstance[] {
  return toJsArray<Record<string, unknown>>(raw).map((item, i) => ({
    instanceId: Number(item.instanceId ?? i + 1),
    actionId: String(item.actionId ?? ''),
    deckIndex: Number(item.deckIndex ?? 0),
    usesRemaining: Number(item.usesRemaining ?? -1),
    isAlwaysCast: Boolean(item.isAlwaysCast),
    sprite: String(item.sprite ?? ''),
    type: Number(item.type ?? 0) as SpellType,
    mana: Number(item.mana ?? 10),
  }));
}

function normalizeMicroOps(raw: unknown): SpellMicroOp[] | undefined {
  const arr = toJsArray<Record<string, unknown>>(raw);
  if (arr.length === 0) return undefined;
  const out: SpellMicroOp[] = [];
  for (const item of arr) {
    const kind = String(item.kind ?? '');
    const ownerNodeId = String(item.ownerNodeId ?? '');
    const ownerInstanceId = typeof item.ownerInstanceId === 'number' ? item.ownerInstanceId : undefined;
    if (kind === 'stat') {
      const scopeRaw = String(item.scope ?? 'c');
      const scope = scopeRaw === 'shot_effects' || scopeRaw === 'global' ? scopeRaw : 'c';
      const opRaw = String(item.op ?? 'set');
      const op = opRaw === 'add' || opRaw === 'mul' ? opRaw : 'set';
      out.push({
        kind: 'stat',
        ownerNodeId,
        ownerInstanceId,
        scope,
        field: String(item.field ?? ''),
        op,
        oldValue: item.oldValue,
        newValue: item.newValue,
        delta: typeof item.delta === 'number' ? item.delta : undefined,
        factor: typeof item.factor === 'number' ? item.factor : undefined,
        castState: item.castState ? normalizeCastState(item.castState) : undefined,
        reloadTime: typeof item.reloadTime === 'number' ? item.reloadTime : undefined,
      });
    } else if (kind === 'extra') {
      out.push({
        kind: 'extra',
        ownerNodeId,
        ownerInstanceId,
        field: item.field === 'game_effect_entities' ? 'game_effect_entities' : 'extra_entities',
        entities: toJsArray<string>(item.entities),
        castState: item.castState ? normalizeCastState(item.castState) : undefined,
        reloadTime: typeof item.reloadTime === 'number' ? item.reloadTime : undefined,
      });
    } else if (kind === 'draw') {
      out.push({
        kind: 'draw',
        ownerNodeId,
        ownerInstanceId,
        count: Number(item.count ?? 0),
        skipped: Boolean(item.skipped),
      });
    } else if (kind === 'act') {
      out.push({
        kind: 'act',
        ownerNodeId,
        ownerInstanceId,
        targetActionId: String(item.targetActionId ?? ''),
        targetInstanceId: typeof item.targetInstanceId === 'number' ? item.targetInstanceId : undefined,
      });
    }
  }
  return out.length > 0 ? out : undefined;
}

function normalizeBulkTransferItems(raw: unknown): BulkTransferItem[] {
  return toJsArray<Record<string, unknown>>(raw).map((item) => {
    const kind = String(item.kind ?? 'move');
    if (kind === 'remove_always_cast' || kind === 'remove_depleted') {
      return {
        kind,
        actionId: String(item.actionId ?? ''),
        instanceId: Number(item.instanceId ?? 0),
        source: 'hand',
        fromIndex: Number(item.fromIndex ?? 0),
      };
    }
    return {
      kind: 'move',
      actionId: String(item.actionId ?? ''),
      instanceId: Number(item.instanceId ?? 0),
      source: String(item.source ?? 'deck') as CardZone,
      dest: String(item.dest ?? 'discarded') as CardZone,
      fromIndex: Number(item.fromIndex ?? 0),
      toIndex: Number(item.toIndex ?? 0),
      isWrap: Boolean(item.isWrap),
    };
  });
}

interface ZoneCardLists {
  deck: CardInstance[];
  hand: CardInstance[];
  discarded: CardInstance[];
}

function isCoalesciblePureMove(
  raw: Record<string, unknown> | null,
  coalesceSpellSkips: boolean,
): boolean {
  if (!raw || String(raw.type) !== 'card_move') return false;
  const info = (raw.info && typeof raw.info === 'object' ? raw.info : {}) as Record<string, unknown>;
  if (info.isDraw !== false) return false;
  const tk = typeof info.transferKind === 'string' ? info.transferKind : '';
  if (tk === 'hand_to_discarded' || tk === 'discarded_to_deck') return true;
  if (tk === 'spell_skip') return coalesceSpellSkips;
  return false;
}

function getZoneCards(zones: ZoneCardLists, zone: string): CardInstance[] {
  if (zone === 'deck') return zones.deck;
  if (zone === 'hand') return zones.hand;
  if (zone === 'discarded') return zones.discarded;
  return [];
}

function createStepperCoalescer(
  rawNext: (lightweight: boolean) => Record<string, unknown> | null,
  options: {
    coalesceSpellSkips: boolean;
    initialStepIndex?: number;
    initialZones: ZoneCardLists;
  },
) {
  let pendingRaw: Record<string, unknown> | null = null;
  let logicalStepIndex = options.initialStepIndex ?? 0;
  let prevZones: ZoneCardLists = {
    deck: [...options.initialZones.deck],
    hand: [...options.initialZones.hand],
    discarded: [...options.initialZones.discarded],
  };

  const updatePrevZones = (raw: Record<string, unknown>) => {
    if (raw.deck !== undefined || raw.hand !== undefined || raw.discarded !== undefined) {
      prevZones = {
        deck: normalizeCardList(raw.deck),
        hand: normalizeCardList(raw.hand),
        discarded: normalizeCardList(raw.discarded),
      };
    }
  };

  return {
    next(lightweight: boolean): Record<string, unknown> | null {
      const first = pendingRaw ?? rawNext(lightweight);
      pendingRaw = null;
      if (!first) return null;

      if (isCoalesciblePureMove(first, options.coalesceSpellSkips)) {
        const firstInfo = (first.info && typeof first.info === 'object' ? first.info : {}) as Record<string, unknown>;
        const firstCast = Number(first.castNumber ?? 1);
        const firstSource = String(firstInfo.source ?? '');
        const firstDest = String(firstInfo.dest ?? '');
        const firstWrap = Boolean(firstInfo.isWrap);
        const firstKind = String(firstInfo.transferKind ?? 'spell_skip') as BulkTransferKind;
        const firstOwnerNodeId = typeof firstInfo.ownerNodeId === 'string' ? firstInfo.ownerNodeId : '';
        const firstOwnerActionId = typeof firstInfo.ownerActionId === 'string' ? firstInfo.ownerActionId : '';
        const run: Record<string, unknown>[] = [first];

        while (true) {
          // Peek with lightweight=false so a non-matching terminator retains full state if caller later disables lightweight
          const nxt = rawNext(false);
          if (!nxt) break;
          if (!isCoalesciblePureMove(nxt, options.coalesceSpellSkips)) {
            pendingRaw = nxt;
            break;
          }
          const nxtInfo = (nxt.info && typeof nxt.info === 'object' ? nxt.info : {}) as Record<string, unknown>;
          const nxtOwnerNodeId = typeof nxtInfo.ownerNodeId === 'string' ? nxtInfo.ownerNodeId : '';
          if (
            Number(nxt.castNumber ?? 1) !== firstCast ||
            String(nxtInfo.source ?? '') !== firstSource ||
            String(nxtInfo.dest ?? '') !== firstDest ||
            Boolean(nxtInfo.isWrap) !== firstWrap ||
            String(nxtInfo.transferKind ?? '') !== firstKind ||
            nxtOwnerNodeId !== firstOwnerNodeId
          ) {
            pendingRaw = nxt;
            break;
          }
          run.push(nxt);
        }

        logicalStepIndex += 1;

        if (run.length === 1) {
          const singleOut: Record<string, unknown> = {
            ...first,
            stepIndex: logicalStepIndex,
          };
          if (!lightweight) updatePrevZones(singleOut);
          return singleOut;
        }

        const last = run[run.length - 1];
        const preSrcCards = getZoneCards(prevZones, firstSource);
        const postDstCards = !lightweight ? normalizeCardList(last[firstDest]) : [];

        const items: BulkTransferItem[] = run.map((ev, idx) => {
          const evInfo = (ev.info && typeof ev.info === 'object' ? ev.info : {}) as Record<string, unknown>;
          const instanceId = Number(evInfo.instanceId ?? 0);
          const preIdx = preSrcCards.findIndex((c) => c.instanceId === instanceId);
          const postIdx = postDstCards.findIndex((c) => c.instanceId === instanceId);
          return {
            kind: 'move',
            actionId: String(evInfo.actionId ?? ''),
            instanceId,
            source: firstSource as CardZone,
            dest: firstDest as CardZone,
            fromIndex: preIdx >= 0 ? preIdx : Math.max(0, Number(evInfo.fromIndex ?? 1) - 1),
            toIndex: postIdx >= 0 ? postIdx : Math.max(0, postDstCards.length - run.length + idx),
            isWrap: firstWrap,
          };
        });

        const combinedMicroOps: unknown[] = [];
        for (const ev of run) {
          if (ev.preMicroOps) {
            combinedMicroOps.push(...toJsArray<unknown>(ev.preMicroOps));
          }
        }

        const merged: Record<string, unknown> = {
          ...last,
          stepIndex: logicalStepIndex,
          type: 'bulk_card_transfer',
          preMicroOps: combinedMicroOps.length > 0 ? combinedMicroOps : undefined,
          info: {
            transferKind: firstKind,
            isWrap: firstWrap,
            ownerNodeId: firstOwnerNodeId || undefined,
            ownerActionId: firstOwnerActionId || undefined,
            items,
          },
        };
        if (!lightweight) updatePrevZones(merged);
        return merged;
      }

      logicalStepIndex += 1;
      let normalizedInfo = (first.info && typeof first.info === 'object' ? first.info : {}) as Record<string, unknown>;
      if (String(first.type) === 'bulk_card_transfer') {
        normalizedInfo = {
          ...normalizedInfo,
          items: normalizeBulkTransferItems(normalizedInfo.items),
        };
      }
      const out: Record<string, unknown> = {
        ...first,
        stepIndex: logicalStepIndex,
        info: normalizedInfo,
      };
      if (!lightweight) updatePrevZones(out);
      return out;
    },
  };
}

function normalizeCastState(raw: unknown): CastStateSnapshot {
  const cs = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const extraRaw =
    cs.extra_entities && typeof cs.extra_entities === 'object'
      ? (cs.extra_entities as Record<string, number>)
      : {};
  const extraListRaw = toJsArray<Record<string, unknown>>(cs.extra_entities_list);
  const extra_entities_list =
    extraListRaw.length > 0
      ? extraListRaw
          .map((item) => ({
            id: String(item.id ?? ''),
            count: Number(item.count ?? 1),
          }))
          .filter((item) => item.id.length > 0 && item.count > 0)
      : Object.entries(extraRaw).map(([id, count]) => ({
          id,
          count: Number(count ?? 1),
        }));
  const last_extra_entity =
    typeof cs.last_extra_entity === 'string' && cs.last_extra_entity.length > 0
      ? cs.last_extra_entity
      : undefined;

  return {
    action_id: String(cs.action_id ?? ''),
    action_type: Number(cs.action_type ?? 0),
    action_mana_drain: Number(cs.action_mana_drain ?? 0),
    action_draw_many_count: Number(cs.action_draw_many_count ?? 0),
    state_shuffled: Boolean(cs.state_shuffled),
    state_cards_drawn: Number(cs.state_cards_drawn ?? 0),
    state_discarded_action: Boolean(cs.state_discarded_action),
    state_destroyed_action: Boolean(cs.state_destroyed_action),
    fire_rate_wait: Number(cs.fire_rate_wait ?? 0),
    reload_time: Number(cs.reload_time ?? 0),
    speed_multiplier: Number(cs.speed_multiplier ?? 1),
    child_speed_multiplier: Number(cs.child_speed_multiplier ?? 1),
    dampening: Number(cs.dampening ?? 1),
    explosion_radius: Number(cs.explosion_radius ?? 0),
    spread_degrees: Number(cs.spread_degrees ?? 0),
    pattern_degrees: Number(cs.pattern_degrees ?? 0),
    screenshake: Number(cs.screenshake ?? 0),
    recoil: Number(cs.recoil ?? 0),
    damage_melee_add: Number(cs.damage_melee_add ?? 0),
    damage_projectile_add: Number(cs.damage_projectile_add ?? 0),
    damage_electricity_add: Number(cs.damage_electricity_add ?? 0),
    damage_fire_add: Number(cs.damage_fire_add ?? 0),
    damage_explosion_add: Number(cs.damage_explosion_add ?? 0),
    damage_ice_add: Number(cs.damage_ice_add ?? 0),
    damage_slice_add: Number(cs.damage_slice_add ?? 0),
    damage_healing_add: Number(cs.damage_healing_add ?? 0),
    damage_curse_add: Number(cs.damage_curse_add ?? 0),
    damage_drill_add: Number(cs.damage_drill_add ?? 0),
    damage_null_all: Number(cs.damage_null_all ?? 0),
    damage_critical_chance: Number(cs.damage_critical_chance ?? 0),
    damage_critical_multiplier: Number(cs.damage_critical_multiplier ?? 0),
    explosion_damage_to_materials: Number(cs.explosion_damage_to_materials ?? 0),
    knockback_force: Number(cs.knockback_force ?? 0),
    lightning_count: Number(cs.lightning_count ?? 0),
    material: String(cs.material ?? ''),
    material_amount: Number(cs.material_amount ?? 0),
    trail_material: String(cs.trail_material ?? ''),
    trail_material_amount: Number(cs.trail_material_amount ?? 0),
    bounces: Number(cs.bounces ?? 0),
    gravity: Number(cs.gravity ?? 0),
    light: Number(cs.light ?? 0),
    blood_count_multiplier: Number(cs.blood_count_multiplier ?? 1),
    gore_particles: Number(cs.gore_particles ?? 0),
    ragdoll_fx: Number(cs.ragdoll_fx ?? 0),
    friendly_fire: Boolean(cs.friendly_fire),
    physics_impulse_coeff: Number(cs.physics_impulse_coeff ?? 0),
    lifetime_add: Number(cs.lifetime_add ?? 0),
    extra_entities: { ...extraRaw },
    extra_entities_list,
    last_extra_entity,
    game_effect_entities: String(cs.game_effect_entities ?? ''),
    projectiles: toJsArray<string>(cs.projectiles),
    shot_type: String(cs.shot_type ?? 'root'),
    timer: Number(cs.timer ?? 0),
  };
}

function normalizeProjectileGroup(raw: unknown): ProjectileGroup {
  const g = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    groupId: String(g.groupId ?? ''),
    blockIndex: typeof g.blockIndex === 'number' ? g.blockIndex : undefined,
    castNumber: Number(g.castNumber ?? 1),
    triggerType: (String(g.triggerType ?? 'root') as ProjectileGroup['triggerType']),
    timerFrames: typeof g.timerFrames === 'number' ? g.timerFrames : undefined,
    parentProjectile: typeof g.parentProjectile === 'string' ? g.parentProjectile : undefined,
    projectiles: toJsArray<string>(g.projectiles),
    children: toJsArray<unknown>(g.children).map(normalizeProjectileGroup),
    castState: normalizeCastState(g.castState),
  };
}

function cloneProjectileGroups(groups: ProjectileGroup[]): ProjectileGroup[] {
  const cloneOne = (g: ProjectileGroup): ProjectileGroup => ({
    ...g,
    projectiles: [...g.projectiles],
    castState: {
      ...g.castState,
      extra_entities: { ...g.castState.extra_entities },
      extra_entities_list: g.castState.extra_entities_list
        ? g.castState.extra_entities_list.map((e) => ({ ...e }))
        : undefined,
      last_extra_entity: g.castState.last_extra_entity,
      projectiles: [...g.castState.projectiles],
    },
    children: g.children.map(cloneOne),
  });
  return groups.map(cloneOne);
}

export async function getSpellCatalog(options?: SimulationOptions): Promise<SpellDefinition[]> {
  const effectiveMods = resolveEffectiveModConfig(options?.mods);
  const customById = new Map((effectiveMods.customSpells ?? []).map((s) => [s.id, s]));
  const runtime = await createNoitaLuaRuntime({
    dataDir: options?.dataDir,
    noitaDir: options?.noitaDir,
    mods: effectiveMods,
  });
  try {
    const paths = resolveAssetPaths({
      dataDir: options?.dataDir,
      noitaDir: options?.noitaDir,
      modDirs: effectiveMods.modDirs,
    });
    const translations = new TranslationStore(paths.noitaDir);
    const getCatalog = runtime.engine.global.get('__mae_get_spell_catalog') as () => unknown;
    const rawList = toJsArray<Record<string, unknown>>(getCatalog());

    const catalog: SpellDefinition[] = rawList.map((item) => {
      const id = String(item.id ?? '');
      const nameKey = String(item.nameKey ?? '');
      const type = Number(item.type ?? 0) as SpellType;
      const modDef = customById.get(id);
      return {
        id,
        modId: modDef?.modId,
        nameKey,
        nameEn: modDef?.name ?? translations.resolveSpellName(id, nameKey, 'en'),
        nameZh: modDef?.nameZh ?? translations.resolveSpellName(id, nameKey, 'zh-cn'),
        descriptionKey: String(item.descriptionKey ?? ''),
        type,
        mana: Number(item.mana ?? 10),
        maxUses: Number(item.maxUses ?? -1),
        recursive: Boolean(item.recursive),
        sprite: String(item.sprite ?? ''),
        bgSprite: getBackgroundSpritePath(type),
        relatedProjectiles: toJsArray<string>(item.relatedProjectiles),
      };
    });

    translations.registerCatalog(catalog);
    return catalog;
  } finally {
    runtime.dispose();
  }
}

export function clampMaxSteps(requested?: number, hardMax?: number): number {
  const ceiling = Math.max(1, hardMax ?? DEFAULT_HARD_MAX_STEPS);
  const target = requested ?? DEFAULT_MAX_STEPS;
  return Math.max(1, Math.min(target, ceiling));
}

function toLuaWandConfig(
  wand: WandConfig,
  maxCasts: number,
  stopOnReload = true,
): Record<string, unknown> {
  return {
    actionsPerRound: wand.actionsPerRound,
    shuffleDeckWhenEmpty: wand.shuffleDeckWhenEmpty,
    reloadTime: wand.reloadTime,
    castDelay: wand.castDelay,
    manaMax: wand.manaMax,
    manaChargeSpeed: wand.manaChargeSpeed,
    capacity: wand.capacity,
    spreadDegrees: wand.spreadDegrees,
    speedMultiplier: wand.speedMultiplier,
    maxCasts,
    stopOnReload,
    spells: wand.spells.map((s) => ({
      id: s.id,
      usesRemaining: s.usesRemaining,
      isAlwaysCast: s.isAlwaysCast,
    })),
    alwaysCasts: (wand.alwaysCasts ?? []).map((s) => ({
      id: s.id,
      usesRemaining: -1,
      isAlwaysCast: true,
    })),
  };
}

/**
 * Mode A (Bounded simulation, default): runs up to effective maxSteps (clamped by hardMaxSteps)
 * and builds the full TraceEvent sequence, online compressed evaluation trees, and projectile groups.
 */
export async function simulateWand(
  wandInput: Partial<WandConfig> & { spells: WandConfig['spells'] },
  env: EnvConfig = {},
  options: SimulationOptions = {},
): Promise<SimulationTrace> {
  const wand = createDefaultWandConfig(wandInput);
  const effectiveMaxSteps = clampMaxSteps(options.maxSteps, options.hardMaxSteps);
  const maxCasts = options.maxCasts ?? DEFAULT_MAX_CASTS;
  const stopOnReload = options.stopOnReload !== false;

  const runtime = await createNoitaLuaRuntime({
    dataDir: options.dataDir,
    noitaDir: options.noitaDir,
    mods: options.mods,
  });

  try {
    const createStepper = runtime.engine.global.get('__mae_create_stepper') as (
      w: unknown,
      e: unknown,
      cp?: unknown,
    ) => Record<string, unknown>;
    const nextStep = runtime.engine.global.get('__mae_next_step') as (
      stepperId: number,
      lightweight?: boolean,
    ) => Record<string, unknown> | null;
    const disposeStepper = runtime.engine.global.get('__mae_dispose_stepper') as (
      stepperId: number,
    ) => void;

    const stepper = createStepper(toLuaWandConfig(wand, maxCasts, stopOnReload), env);
    const stepperId = Number(stepper.stepperId);
    const startDeck = normalizeCardList(stepper.startDeck);
    const alwaysCasts = normalizeCardList(stepper.alwaysCasts);

    const coalescer = createStepperCoalescer((lw) => nextStep(stepperId, lw), {
      coalesceSpellSkips: options.coalesceSpellSkips !== false,
      initialStepIndex: 0,
      initialZones: { deck: startDeck, hand: [], discarded: [] },
    });

    const compressor = new OnlineTreeCompressor();
    const events: TraceEvent[] = [];
    const projectileGroups: ProjectileGroup[] = [];
    let truncated = false;
    let totalCasts = 0;

    try {
      while (true) {
        if (events.length >= effectiveMaxSteps) {
          // Probe one step to verify whether simulation actually still has more steps
          const peek = coalescer.next(true);
          if (peek !== null) {
            truncated = true;
          }
          break;
        }

        const raw = coalescer.next(false);
        if (!raw) break;

        const evType = String(raw.type) as TraceEventType;
        const castNumber = Number(raw.castNumber ?? 1);
        if (castNumber > totalCasts) totalCasts = castNumber;

        const info = (raw.info && typeof raw.info === 'object' ? raw.info : {}) as Record<string, unknown>;

        const event: TraceEvent = {
          stepIndex: Number(raw.stepIndex),
          castNumber,
          type: evType,
          info,
          mana: Number(raw.mana ?? 0),
          currentReloadTime: Number(raw.currentReloadTime ?? 0),
          deck: normalizeCardList(raw.deck),
          hand: normalizeCardList(raw.hand),
          discarded: normalizeCardList(raw.discarded),
          castState: normalizeCastState(raw.castState),
          rootCastState: raw.rootCastState ? normalizeCastState(raw.rootCastState) : undefined,
          currentBlockIndex: typeof raw.currentBlockIndex === 'number' ? raw.currentBlockIndex : 0,
          activeNodeId: typeof info.nodeId === 'string' ? info.nodeId : undefined,
          preMicroOps: normalizeMicroOps(raw.preMicroOps),
        };

        const compressedRowId = compressor.processEvent(event);
        event.compressedRowId = compressedRowId;

        if (evType === 'cast_done' && raw.rootGroups) {
          const groups = toJsArray<unknown>(raw.rootGroups).map(normalizeProjectileGroup);
          projectileGroups.push(...groups);
        }

        events.push(event);
      }

      return {
        wand,
        env,
        startDeck,
        alwaysCasts,
        events,
        compressedTrees: compressor.snapshot(),
        projectileGroups,
        totalSteps: events.length,
        totalCasts,
        truncated,
        maxSteps: effectiveMaxSteps,
      };
    } finally {
      disposeStepper(stepperId);
    }
  } finally {
    runtime.dispose();
  }
}

interface CastBoundaryCheckpoint {
  stepIndex: number;
  luaCheckpoint: Record<string, unknown>;
  compressor: OnlineTreeCompressor;
  projectileGroups: ProjectileGroup[];
}

interface BufferedStepEntry {
  event: TraceEvent;
  treesSnapshot: CompressedTreeNode[];
  groupsSnapshot: ProjectileGroup[];
}

export interface StreamingSessionState {
  viewCursor: number;
  simulatedHead: number;
  windowStartStep: number;
  finished: boolean;
  currentEvent: TraceEvent | null;
  compressedTrees: CompressedTreeNode[];
  projectileGroups: ProjectileGroup[];
}

export interface StreamingSimulationSession {
  readonly wand: WandConfig;
  readonly env: EnvConfig;
  readonly startDeck: CardInstance[];
  readonly alwaysCasts: CardInstance[];
  readonly historyWindowSize: number;
  getState(): StreamingSessionState;
  stepForward(count?: number): Promise<StreamingSessionState>;
  stepBackward(count?: number): Promise<StreamingSessionState>;
  extractRange(startStep: number, endStep: number): Promise<SimulationTrace>;
  dispose(): void;
}

/**
 * Mode B (Infinite Streaming Simulation):
 * Uses a Lua coroutine to yield one step at a time with O(1) memory via a bounded sliding window,
 * while retaining cast-boundary checkpoints so backward stepping past the window silently
 * re-simulates from the nearest checkpoint and refills the window cleanly.
 */
export async function createStreamingSession(
  wandInput: Partial<WandConfig> & { spells: WandConfig['spells'] },
  env: EnvConfig = {},
  options: SimulationOptions = {},
): Promise<StreamingSimulationSession> {
  const wand = createDefaultWandConfig(wandInput);
  const historyWindowSize = Math.max(10, options.historyWindowSize ?? DEFAULT_HISTORY_WINDOW);
  const maxCasts = options.maxCasts ?? Number.MAX_SAFE_INTEGER;
  const stopOnReload = options.stopOnReload !== false;

  const runtime: LuaRuntime = await createNoitaLuaRuntime({
    dataDir: options.dataDir,
    noitaDir: options.noitaDir,
    mods: options.mods,
  });

  const createStepper = runtime.engine.global.get('__mae_create_stepper') as (
    w: unknown,
    e: unknown,
    cp?: unknown,
  ) => Record<string, unknown>;
  const nextStep = runtime.engine.global.get('__mae_next_step') as (
    stepperId: number,
    lightweight?: boolean,
  ) => Record<string, unknown> | null;
  const disposeStepper = runtime.engine.global.get('__mae_dispose_stepper') as (
    stepperId: number,
  ) => void;

  const coalesceSpellSkips = options.coalesceSpellSkips !== false;

  let stepper = createStepper(toLuaWandConfig(wand, maxCasts, stopOnReload), env);
  let stepperId = Number(stepper.stepperId);
  const startDeck = normalizeCardList(stepper.startDeck);
  const alwaysCasts = normalizeCardList(stepper.alwaysCasts);
  const initialLuaCp = stepper.initialCheckpoint as Record<string, unknown>;
  let liveCoalescer = createStepperCoalescer((lw) => nextStep(stepperId, lw), {
    coalesceSpellSkips,
    initialStepIndex: 0,
    initialZones: { deck: startDeck, hand: [], discarded: [] },
  });

  let compressor = new OnlineTreeCompressor();
  let projectileGroups: ProjectileGroup[] = [];
  const castCheckpoints: CastBoundaryCheckpoint[] = [
    {
      stepIndex: 0,
      luaCheckpoint: initialLuaCp,
      compressor: new OnlineTreeCompressor(),
      projectileGroups: [],
    },
  ];

  let windowBuffer: BufferedStepEntry[] = [];
  let simulatedHead = 0;
  let viewCursor = 0;
  let finished = false;

  const pushWindowEntry = (entry: BufferedStepEntry) => {
    windowBuffer.push(entry);
    if (windowBuffer.length > historyWindowSize) {
      windowBuffer.shift();
    }
  };

  const toFullEvent = (raw: Record<string, unknown>, comp: OnlineTreeCompressor, groups: ProjectileGroup[]): BufferedStepEntry => {
    const evType = String(raw.type) as TraceEventType;
    const info = (raw.info && typeof raw.info === 'object' ? raw.info : {}) as Record<string, unknown>;
    const event: TraceEvent = {
      stepIndex: Number(raw.stepIndex),
      castNumber: Number(raw.castNumber ?? 1),
      type: evType,
      info,
      mana: Number(raw.mana ?? 0),
      currentReloadTime: Number(raw.currentReloadTime ?? 0),
      deck: normalizeCardList(raw.deck),
      hand: normalizeCardList(raw.hand),
      discarded: normalizeCardList(raw.discarded),
      castState: normalizeCastState(raw.castState),
      rootCastState: raw.rootCastState ? normalizeCastState(raw.rootCastState) : undefined,
      currentBlockIndex: typeof raw.currentBlockIndex === 'number' ? raw.currentBlockIndex : 0,
      activeNodeId: typeof info.nodeId === 'string' ? info.nodeId : undefined,
      preMicroOps: normalizeMicroOps(raw.preMicroOps),
    };

    event.compressedRowId = comp.processEvent(event);
    if (evType === 'cast_done' && raw.rootGroups) {
      const doneGroups = toJsArray<unknown>(raw.rootGroups).map(normalizeProjectileGroup);
      groups.push(...doneGroups);
    }

    const treesSnapshot = comp.snapshot();
    const groupsSnapshot = cloneProjectileGroups(groups);
    event.compressedTreesSnapshot = treesSnapshot;
    event.projectileGroupsSnapshot = groupsSnapshot;

    return { event, treesSnapshot, groupsSnapshot };
  };

  const advanceLiveOneStep = (): boolean => {
    if (finished) return false;
    const raw = liveCoalescer.next(false);
    if (!raw) {
      finished = true;
      return false;
    }

    const entry = toFullEvent(raw, compressor, projectileGroups);
    simulatedHead = entry.event.stepIndex;
    pushWindowEntry(entry);

    if ((entry.event.type === 'cast_done' || entry.event.type === 'cast_wait') && raw.castCheckpoint) {
      const existingIdx = castCheckpoints.findIndex((c) => c.stepIndex === entry.event.stepIndex);
      if (existingIdx < 0) {
        castCheckpoints.push({
          stepIndex: entry.event.stepIndex,
          luaCheckpoint: raw.castCheckpoint as Record<string, unknown>,
          compressor: compressor.cloneState(),
          projectileGroups: cloneProjectileGroups(projectileGroups),
        });
      }
    }
    return true;
  };

  const getWindowStart = (): number => {
    return windowBuffer.length > 0 ? windowBuffer[0].event.stepIndex : 0;
  };

  const getEntryAt = (stepIndex: number): BufferedStepEntry | null => {
    if (stepIndex <= 0 || windowBuffer.length === 0) return null;
    const offset = stepIndex - windowBuffer[0].event.stepIndex;
    if (offset < 0 || offset >= windowBuffer.length) return null;
    return windowBuffer[offset];
  };

  const getState = (): StreamingSessionState => {
    if (viewCursor === 0) {
      return {
        viewCursor: 0,
        simulatedHead,
        windowStartStep: getWindowStart(),
        finished,
        currentEvent: null,
        compressedTrees: [],
        projectileGroups: [],
      };
    }
    const entry = getEntryAt(viewCursor);
    return {
      viewCursor,
      simulatedHead,
      windowStartStep: getWindowStart(),
      finished,
      currentEvent: entry?.event ?? null,
      compressedTrees: entry?.treesSnapshot ?? compressor.snapshot(),
      projectileGroups: entry?.groupsSnapshot ?? cloneProjectileGroups(projectileGroups),
    };
  };

  const refillWindowUpTo = (targetStep: number): void => {
    disposeStepper(stepperId);
    if (targetStep === 0) {
      stepper = createStepper(toLuaWandConfig(wand, maxCasts, stopOnReload), env);
      stepperId = Number(stepper.stepperId);
      liveCoalescer = createStepperCoalescer((lw) => nextStep(stepperId, lw), {
        coalesceSpellSkips,
        initialStepIndex: 0,
        initialZones: { deck: startDeck, hand: [], discarded: [] },
      });
      compressor = new OnlineTreeCompressor();
      projectileGroups = [];
      windowBuffer = [];
      simulatedHead = 0;
      viewCursor = 0;
      finished = false;
      return;
    }

    // Find nearest cast checkpoint <= targetStep
    let cp = castCheckpoints[0];
    for (const candidate of castCheckpoints) {
      if (candidate.stepIndex <= targetStep && candidate.stepIndex >= cp.stepIndex) {
        cp = candidate;
      }
    }

    stepper = createStepper(
      toLuaWandConfig(wand, maxCasts, stopOnReload),
      env,
      cp.stepIndex === 0 ? undefined : cp.luaCheckpoint,
    );
    stepperId = Number(stepper.stepperId);
    liveCoalescer = createStepperCoalescer((lw) => nextStep(stepperId, lw), {
      coalesceSpellSkips,
      initialStepIndex: cp.stepIndex,
      initialZones:
        cp.stepIndex === 0
          ? { deck: startDeck, hand: [], discarded: [] }
          : {
              deck: normalizeCardList(cp.luaCheckpoint.deck),
              hand: [],
              discarded: normalizeCardList(cp.luaCheckpoint.discarded),
            },
    });
    compressor = cp.compressor.cloneState();
    projectileGroups = cloneProjectileGroups(cp.projectileGroups);
    windowBuffer = [];
    finished = false;

    const recordStart = Math.max(cp.stepIndex + 1, targetStep - historyWindowSize + 1);
    let currentStep = cp.stepIndex;

    while (currentStep < targetStep) {
      const nextNum = currentStep + 1;
      const shouldRecord = nextNum >= recordStart;
      const isLightweight = nextNum < recordStart - 1;
      const raw = liveCoalescer.next(isLightweight);
      if (!raw) {
        finished = true;
        break;
      }
      currentStep = Number(raw.stepIndex);
      if (!shouldRecord) {
        const lightEv: TraceEvent = {
          stepIndex: currentStep,
          castNumber: Number(raw.castNumber ?? 1),
          type: String(raw.type) as TraceEventType,
          info: (raw.info && typeof raw.info === 'object' ? raw.info : {}) as Record<string, unknown>,
          mana: 0,
          currentReloadTime: 0,
          deck: [],
          hand: [],
          discarded: [],
          castState: normalizeCastState(null),
        };
        compressor.processEvent(lightEv);
      } else {
        const entry = toFullEvent(raw, compressor, projectileGroups);
        pushWindowEntry(entry);
      }
    }

    simulatedHead = currentStep;
    viewCursor = currentStep;
  };

  return {
    wand,
    env,
    startDeck,
    alwaysCasts,
    historyWindowSize,

    getState,

    async stepForward(count = 1): Promise<StreamingSessionState> {
      const steps = Math.max(1, Math.floor(count));
      for (let i = 0; i < steps; i++) {
        if (viewCursor < simulatedHead) {
          viewCursor += 1;
        } else {
          const ok = advanceLiveOneStep();
          if (!ok) break;
          viewCursor = simulatedHead;
        }
      }
      return getState();
    },

    async stepBackward(count = 1): Promise<StreamingSessionState> {
      const steps = Math.max(1, Math.floor(count));
      const target = Math.max(0, viewCursor - steps);
      if (target === 0) {
        viewCursor = 0;
        return getState();
      }
      const winStart = getWindowStart();
      if (target >= winStart && target <= simulatedHead && getEntryAt(target) !== null) {
        viewCursor = target;
        return getState();
      }
      // Target fell behind the sliding window: restore nearest checkpoint & refill window
      refillWindowUpTo(target);
      return getState();
    },

    async extractRange(startStep: number, endStep: number): Promise<SimulationTrace> {
      const start = Math.max(1, Math.floor(startStep));
      const end = Math.max(start, Math.floor(endStep));
      const maxDelta = clampMaxSteps(options.maxSteps, options.hardMaxSteps);
      if (end - start + 1 > maxDelta) {
        throw new Error(
          `Requested step range [${start}, ${end}] (${end - start + 1} steps) exceeds maxSteps cap (${maxDelta}).`,
        );
      }

      // Use a fresh isolated stepper so active UI session cursor is untouched
      const exportStepper = createStepper(toLuaWandConfig(wand, maxCasts, stopOnReload), env);
      const exportStepperId = Number(exportStepper.stepperId);
      const exportCoalescer = createStepperCoalescer((lw) => nextStep(exportStepperId, lw), {
        coalesceSpellSkips,
        initialStepIndex: 0,
        initialZones: { deck: startDeck, hand: [], discarded: [] },
      });
      const exportCompressor = new OnlineTreeCompressor();
      const exportEvents: TraceEvent[] = [];
      const exportGroups: ProjectileGroup[] = [];
      let totalCasts = 0;

      try {
        for (let step = 1; step <= end; step++) {
          const shouldRecord = step >= start;
          const isLightweight = step < start - 1;
          const raw = exportCoalescer.next(isLightweight);
          if (!raw) break;

          const castNumber = Number(raw.castNumber ?? 1);
          if (castNumber > totalCasts) totalCasts = castNumber;

          if (!shouldRecord) {
            const lightEv: TraceEvent = {
              stepIndex: Number(raw.stepIndex),
              castNumber,
              type: String(raw.type) as TraceEventType,
              info: (raw.info && typeof raw.info === 'object' ? raw.info : {}) as Record<string, unknown>,
              mana: 0,
              currentReloadTime: 0,
              deck: [],
              hand: [],
              discarded: [],
              castState: normalizeCastState(null),
            };
            exportCompressor.processEvent(lightEv);
          } else {
            const entry = toFullEvent(raw, exportCompressor, exportGroups);
            exportEvents.push(entry.event);
          }
        }

        return {
          wand,
          env,
          startDeck,
          alwaysCasts,
          events: exportEvents,
          compressedTrees: exportCompressor.snapshot(),
          projectileGroups: exportGroups,
          totalSteps: exportEvents.length,
          totalCasts,
          truncated: false,
          maxSteps: maxDelta,
        };
      } finally {
        disposeStepper(exportStepperId);
      }
    },

    dispose(): void {
      disposeStepper(stepperId);
      runtime.dispose();
    },
  };
}
