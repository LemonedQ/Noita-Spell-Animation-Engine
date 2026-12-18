import {
  formatActMicroOp,
  formatDrawMicroOp,
  formatExitSpotlightLog,
  formatExtraMicroOp,
  formatProjectileLog,
  formatStatMicroOp,
  opAddAlwaysCast,
  opBulkCardTransfer,
  opEnterSpotlight,
  opExitSpotlight,
  opFocusTreeNode,
  opMoveCard,
  opRejectCard,
  opRemoveAlwaysCast,
  opRemoveDepletedCard,
  opSetMana,
  opShuffleDeck,
  opSpotlightIlluminateChild,
  opSpotlightLog,
  opTriggerReload,
  opUpdateCastState,
  opWait,
} from '../primitives/index.js';
import { OnlineTreeCompressor, resolveSpotlightActionSteps } from '../sim/treeCompressor.js';
import { getPacingStepDuration } from '../engine/stepTimeline.js';
import type {
  BulkTransferItem,
  BulkTransferKind,
  CardInstance,
  CastStateSnapshot,
  CompileOptions,
  CompressedTreeNode,
  ProjectileGroup,
  SceneContext,
  SimulationTrace,
  SpellMicroOp,
  StageState,
  StepAnimationOp,
  TraceEvent,
  TreeFocusCue,
} from '../types/index.js';
import { applyStepOpsToState } from '../engine/stage.js';

function countTreeRows(roots: CompressedTreeNode[]): number {
  let count = 0;
  const walk = (nodes: CompressedTreeNode[]) => {
    for (const n of nodes) {
      count += 1;
      if (n.children.length > 0) walk(n.children);
    }
  };
  walk(roots);
  return count;
}

function mapCardMoveOp(ev: TraceEvent): StepAnimationOp {
  const info = ev.info;
  const source = String(info.source ?? 'deck') as 'deck' | 'hand' | 'discarded' | 'alwaysCast';
  const dest = String(info.dest ?? 'hand') as 'deck' | 'hand' | 'discarded' | 'alwaysCast';
  const fromIndex = Math.max(0, Number(info.fromIndex ?? 1) - 1);
  const isWrap = Boolean(info.isWrap);
  const isDraw = typeof info.isDraw === 'boolean' ? info.isDraw : source === 'deck' && dest === 'hand';
  return {
    ...opMoveCard({
      fromZone: source,
      toZone: dest,
      fromIndex,
      isWrap,
      isDraw,
    }),
  };
}

/**
 * Compiles a single TraceEvent into a batch of atomic StepAnimationOps + label.
 * Shared between Mode A (compileWandTrace) and Mode B (streaming session step rendering).
 */
export function compileTraceEventToOps(
  ev: TraceEvent,
  compressor: OnlineTreeCompressor,
  accumulatedGroups: ProjectileGroup[],
  alwaysCastLookup?: Map<number, CardInstance>,
  prevTreeRowCount?: number,
): { label: string; ops: StepAnimationOp[]; durationFactor: number; fixedDurationSec?: number } {
  const ops: StepAnimationOp[] = [];
  let label: string = ev.type;
  let durationFactor = 1.0;
  let fixedDurationSec: number | undefined;

  const computedRowId = ev.compressedTreesSnapshot ? undefined : compressor.processEvent(ev);
  const rowId = ev.compressedRowId ?? computedRowId;
  const treesSnapshot = ev.compressedTreesSnapshot ?? compressor.snapshot();

  const updateStateOp = (deltas?: undefined) => ({
    ...opUpdateCastState(ev.castState, deltas),
    payload: {
      snapshot: ev.castState,
      rootSnapshot: ev.rootCastState,
      blockIndex: ev.currentBlockIndex ?? 0,
      deltas,
      reloadTime: ev.currentReloadTime,
    },
  });

  switch (ev.type) {
    case 'cast_start': {
      label = `Cast @${ev.castNumber} Start`;
      const rootGroupId = String(ev.info.rootGroupId ?? `cast_${ev.castNumber}_root`);
      ops.push({
        type: 'set_status_banner',
        payload: {
          banner: `Cast @${ev.castNumber}`,
          castNumber: ev.castNumber,
          reloading: false,
          resetActionStack: true,
        },
      });
      ops.push({
        type: 'spawn_projectile_group',
        payload: {
          group: {
            groupId: rootGroupId,
            blockIndex: typeof ev.info.blockIndex === 'number' ? ev.info.blockIndex : 0,
            castNumber: ev.castNumber,
            triggerType: 'root',
            projectiles: [],
            children: [],
            castState: ev.castState,
          },
          setActiveRoot: true,
        },
      });
      ops.push(opSetMana(ev.mana));
      ops.push(updateStateOp());
      ops.push({
        type: 'set_compressed_trees',
        payload: { trees: treesSnapshot, fallbackAnchorRowId: rowId ?? null },
      });
      durationFactor = 0.7;
      break;
    }

    case 'order_deck': {
      const shuffled = Boolean(ev.info.shuffled);
      label = shuffled ? 'Shuffle Deck' : 'Sort Deck';
      const order = Array.isArray(ev.info.order) ? (ev.info.order as number[]) : undefined;
      ops.push(opShuffleDeck(order));
      ops.push({
        type: 'set_status_banner',
        payload: { banner: shuffled ? 'Shuffle Deck' : 'Order Deck' },
      });
      durationFactor = 0.85;
      break;
    }

    case 'always_cast_add': {
      const actionId = String(ev.info.actionId ?? '');
      const instanceId = typeof ev.info.instanceId === 'number' ? ev.info.instanceId : undefined;
      const acCard =
        (instanceId !== undefined ? ev.hand.find((c) => c.instanceId === instanceId) : undefined) ??
        (instanceId !== undefined ? alwaysCastLookup?.get(instanceId) : undefined) ??
        ev.hand.find((c) => c.isAlwaysCast && c.actionId === actionId);
      label = `Always Cast: ${actionId}`;
      ops.push(opAddAlwaysCast(actionId, instanceId, acCard));
      ops.push(opSetMana(ev.mana));
      break;
    }

    case 'always_cast_remove': {
      const actionId = typeof ev.info.actionId === 'string' ? ev.info.actionId : undefined;
      const instanceId = typeof ev.info.instanceId === 'number' ? ev.info.instanceId : undefined;
      label = actionId ? `Destroy Always Cast: ${actionId}` : 'Destroy Always Cast';
      ops.push(opRemoveAlwaysCast(0, instanceId, actionId));
      durationFactor = 0.9;
      break;
    }

    case 'depleted_card_remove': {
      const actionId = typeof ev.info.actionId === 'string' ? ev.info.actionId : undefined;
      const instanceId = typeof ev.info.instanceId === 'number' ? ev.info.instanceId : undefined;
      label = actionId ? `Depleted Card Removed: ${actionId}` : 'Depleted Card Removed';
      ops.push(opRemoveDepletedCard(0, instanceId, actionId));
      durationFactor = 0.9;
      break;
    }

    case 'card_move': {
      const actionId = String(ev.info.actionId ?? '');
      const isWrap = Boolean(ev.info.isWrap);
      label = isWrap
        ? `Wrap ${actionId} (${ev.info.source} -> ${ev.info.dest})`
        : `Move ${actionId} (${ev.info.source} -> ${ev.info.dest})`;
      ops.push(mapCardMoveOp(ev));
      ops.push(opSetMana(ev.mana));
      break;
    }

    case 'bulk_card_transfer': {
      const items = Array.isArray(ev.info.items) ? (ev.info.items as BulkTransferItem[]) : [];
      const transferKind = String(ev.info.transferKind ?? 'hand_to_discarded') as BulkTransferKind;
      const isWrap = Boolean(ev.info.isWrap);
      const count = items.length;
      if (transferKind === 'hand_to_discarded') {
        label = `Discard Hand (×${count})`;
      } else if (transferKind === 'discarded_to_deck') {
        label = `${isWrap ? 'Wrap' : 'Reload'} Deck (×${count})`;
      } else if (transferKind === 'reset_discard') {
        label = `Reset Discard (×${count})`;
      } else {
        label = `Skip Spells (×${count})`;
      }
      ops.push(opBulkCardTransfer({ transferKind, items, isWrap }));
      ops.push(opSetMana(ev.mana));
      durationFactor = Math.min(1.55, 1.0 + Math.max(0, count - 1) * 0.08);
      break;
    }

    case 'not_enough_mana': {
      const actionId = String(ev.info.actionId ?? '');
      const fromIndex = Math.max(0, Number(ev.info.fromIndex ?? 1) - 1);
      label = `Not Enough Mana: ${actionId}`;
      ops.push(opRejectCard(fromIndex, 'mana', actionId));
      ops.push({
        type: 'set_status_banner',
        payload: { banner: `Not enough mana: ${actionId}` },
      });
      durationFactor = 1.85;
      break;
    }

    case 'no_uses_left': {
      const actionId = String(ev.info.actionId ?? '');
      const fromIndex = Math.max(0, Number(ev.info.fromIndex ?? 1) - 1);
      label = `No Uses Left: ${actionId}`;
      ops.push(opRejectCard(fromIndex, 'uses', actionId));
      ops.push({
        type: 'set_status_banner',
        payload: { banner: `No uses left: ${actionId}` },
      });
      durationFactor = 1.0;
      break;
    }

    case 'action_start': {
      const actionId = String(ev.info.actionId ?? '');
      const instanceId = typeof ev.info.instanceId === 'number' ? ev.info.instanceId : undefined;
      const nodeId = String(ev.info.nodeId ?? '');
      const edgeType = typeof ev.info.edgeType === 'string' ? ev.info.edgeType : undefined;
      label = `Eval: ${actionId}`;
      ops.push({
        type: 'push_active_action',
        payload: { nodeId, instanceId, actionId, edgeType },
      });
      ops.push({
        type: 'set_compressed_trees',
        payload: { trees: treesSnapshot, fallbackAnchorRowId: rowId ?? null },
      });
      ops.push(updateStateOp());
      ops.push(opSetMana(ev.mana));
      ops.push({
        type: 'set_status_banner',
        payload: { banner: `Eval ${actionId}` },
      });
      break;
    }

    case 'action_end': {
      const actionId = String(ev.info.actionId ?? '');
      const instanceId = typeof ev.info.instanceId === 'number' ? ev.info.instanceId : undefined;
      const nodeId = String(ev.info.nodeId ?? '');
      const nextTreeRowCount = countTreeRows(treesSnapshot);
      label = `End: ${actionId}`;
      ops.push({
        type: 'pop_active_action',
        payload: { nodeId, instanceId, actionId },
      });
      ops.push({
        type: 'set_compressed_trees',
        payload: { trees: treesSnapshot, fallbackAnchorRowId: rowId ?? null },
      });
      ops.push(updateStateOp());
      durationFactor =
        prevTreeRowCount !== undefined && nextTreeRowCount < prevTreeRowCount
          ? Math.min(1.45, 0.95 + (prevTreeRowCount - nextTreeRowCount) * 0.04)
          : 0.65;
      break;
    }

    case 'recursion_limit': {
      const actionId = String(ev.info.actionId ?? '');
      label = `Recursion Limit: ${actionId}`;
      ops.push({
        type: 'set_compressed_trees',
        payload: { trees: treesSnapshot, fallbackAnchorRowId: rowId ?? null },
      });
      ops.push({
        type: 'set_status_banner',
        payload: { banner: `Recursion Limit: ${actionId}` },
      });
      break;
    }

    case 'new_cast_state': {
      const triggerType =
        (ev.info.triggerType as ProjectileGroup['triggerType']) ?? 'trigger';
      label = `New Shot (${triggerType})`;
      ops.push({
        type: 'attach_trigger_payload',
        payload: {
          parentGroupId: String(ev.info.parentGroupId ?? ''),
          childGroup: {
            groupId: String(ev.info.groupId ?? ''),
            blockIndex: typeof ev.info.blockIndex === 'number' ? ev.info.blockIndex : undefined,
            castNumber: ev.castNumber,
            triggerType,
            timerFrames:
              typeof ev.info.timerFrames === 'number' ? ev.info.timerFrames : undefined,
            parentProjectile:
              typeof ev.info.parentProjectile === 'string' && ev.info.parentProjectile
                ? ev.info.parentProjectile
                : undefined,
            projectiles: [],
            children: [],
            castState: ev.castState,
          },
        },
      });
      ops.push(updateStateOp());
      durationFactor = 0.7;
      break;
    }

    case 'projectile_add': {
      const entityFilename = String(ev.info.entityFilename ?? '');
      label = `Projectile: ${entityFilename}`;
      ops.push({
        type: 'add_projectile_to_group',
        payload: {
          groupId: String(ev.info.groupId ?? ''),
          projectile: entityFilename,
        },
      });
      ops.push(updateStateOp());
      durationFactor = 0.65;
      break;
    }

    case 'trigger_begin': {
      label = `Trigger Begin (${String(ev.info.triggerType ?? 'trigger')})`;
      ops.push({
        type: 'set_status_banner',
        payload: { banner: `Trigger: ${String(ev.info.triggerType ?? 'trigger')}` },
      });
      durationFactor = 0.7;
      break;
    }

    case 'trigger_end': {
      label = `Trigger End`;
      durationFactor = 0.5;
      break;
    }

    case 'register_action': {
      label = `Register Shot`;
      if (typeof ev.info.parentGroupId === 'string' && ev.info.parentGroupId) {
        ops.push({
          type: 'set_active_projectile_group',
          payload: { groupId: ev.info.parentGroupId },
        });
      }
      ops.push(updateStateOp());
      durationFactor = 0.75;
      break;
    }

    case 'uses_changed': {
      label = `Uses Changed`;
      ops.push({
        type: 'consume_spell_use',
        payload: {
          instanceId: ev.info.inventoryitemId,
          usesRemaining: ev.info.usesRemaining,
        },
        easing: 'easeOutQuad',
        highlightColor: '#f6ad55',
      });
      durationFactor = 0.65;
      break;
    }

    case 'reload_start': {
      const reloadTime = Number(ev.info.reloadTime ?? ev.currentReloadTime);
      label = `Reload (${reloadTime}f)`;
      ops.push(opTriggerReload(reloadTime));
      ops.push({
        type: 'set_status_banner',
        payload: { banner: `Reload (${(reloadTime / 60).toFixed(2)}s)`, reloading: true },
      });
      break;
    }

    case 'cast_done': {
      label = `Cast @${ev.castNumber} Done`;
      if (ev.projectileGroupsSnapshot) {
        ops.push({
          type: 'set_projectile_groups',
          payload: { groups: ev.projectileGroupsSnapshot, clearActiveRoot: true },
        });
      } else {
        const castGroups = accumulatedGroups.filter((g) => g.castNumber <= ev.castNumber);
        if (castGroups.length > 0) {
          ops.push({
            type: 'set_projectile_groups',
            payload: { groups: castGroups, clearActiveRoot: true },
          });
        } else {
          ops.push({
            type: 'set_active_projectile_group',
            payload: { groupId: null, clearActiveRoot: true },
          });
        }
      }
      ops.push(opSetMana(ev.mana));
      ops.push(updateStateOp());
      break;
    }

    case 'cast_wait': {
      const waitKind = ev.info.waitKind === 'recharge' ? 'recharge' : 'cast_delay';
      const castDelayFrames = Number(ev.info.castDelayFrames ?? 0);
      const reloadFrames = Number(ev.info.reloadFrames ?? 0);
      const extraDelayFrames = Number(ev.info.extraDelayFrames ?? 0);
      const totalWaitFrames = Number(ev.info.totalWaitFrames ?? 0);
      const reloaded = Boolean(ev.info.reloaded);
      const manaGain = Number(ev.info.manaGain ?? 0);

      const baseFrames = waitKind === 'recharge' ? reloadFrames : castDelayFrames;
      const waitLabel = waitKind === 'recharge' ? 'Recharge' : 'Cast Delay';
      const detail =
        extraDelayFrames > 0
          ? `${baseFrames}f +${extraDelayFrames}f (${(totalWaitFrames / 60).toFixed(2)}s)`
          : `${totalWaitFrames}f (${(totalWaitFrames / 60).toFixed(2)}s)`;

      label = `Wait ${waitLabel} (${detail})`;
      fixedDurationSec = 0.5;

      ops.push({
        type: 'cast_wait',
        easing: 'linear',
        payload: {
          waitKind,
          castDelayFrames,
          reloadFrames,
          extraDelayFrames,
          totalWaitFrames,
          reloaded,
          manaGain,
        },
      });
      ops.push(opSetMana(ev.mana));
      if (typeof ev.info.frameNumber === 'number') {
        ops.push({
          type: 'update_env_param',
          payload: { key: 'frameNumber', value: ev.info.frameNumber },
        });
      }
      ops.push({
        type: 'set_status_banner',
        payload: {
          banner: `Wait ${waitLabel} ${detail}`,
        },
      });
      break;
    }
  }

  return { label, ops, durationFactor, fixedDurationSec };
}

/**
 * Compiles a Mode A SimulationTrace into a SceneContext's StepTimeline using atomic primitives,
 * allowing optional user hooks before/after casts and events.
 */
export async function compileWandTrace(
  ctx: SceneContext,
  trace: SimulationTrace,
  options: CompileOptions = {},
): Promise<void> {
  if (options.modules) {
    ctx.stage.setVisibleModules(options.modules);
  }
  if (options.layoutOverrides) {
    for (const [modId, ov] of Object.entries(options.layoutOverrides)) {
      if (ov) ctx.stage.setLayoutOverride(modId as keyof typeof options.layoutOverrides, ov);
    }
  }

  ctx.stage.setWandMeta(trace.wand);
  ctx.stage.setEnvParams(trace.env);
  ctx.stage.initDeck(trace.startDeck, trace.alwaysCasts);

  const baseDur = getPacingStepDuration(options.pacing ?? 'normal', options.speed ?? 1.0);
  const subStepDur = Math.max(0.05, baseDur * 0.72);
  const compressor = new OnlineTreeCompressor();
  const alwaysCastLookup = new Map(trace.alwaysCasts.map((c) => [c.instanceId, c]));
  const cuesByStep = new Map<number, TreeFocusCue[]>();
  if (options.treeFocusCues) {
    for (const cue of options.treeFocusCues) {
      const list = cuesByStep.get(cue.step) ?? [];
      list.push(cue);
      cuesByStep.set(cue.step, list);
    }
  }
  const spotlightTriggers = resolveSpotlightActionSteps(
    trace.compressedTrees,
    options.spotlightNodes,
  );
  const spotlightRowIdSet = new Set<string>();
  for (const trigger of spotlightTriggers.values()) {
    spotlightRowIdSet.add(trigger.resolvedRowId);
  }
  for (const ev of trace.events) {
    if (spotlightTriggers.has(ev.stepIndex) && ev.compressedRowId) {
      spotlightRowIdSet.add(ev.compressedRowId);
    }
  }
  ctx.stage.setSpotlightRowIds([...spotlightRowIdSet]);

  interface CompilerLitChild {
    nodeId?: string;
    instanceId?: number;
    transient?: boolean;
  }
  interface CompilerSpotlightFrame {
    nodeId: string;
    rowId: string | null;
    instanceId?: number;
    actionId: string;
    stackDepth: number;
    litChildren: CompilerLitChild[];
    pendingActChild?: { instanceId?: number; actionId: string };
  }
  const evalStack: Array<{ nodeId: string; instanceId?: number; actionId: string }> = [];
  const activeSpotlights: CompilerSpotlightFrame[] = [];

  const makeSnapshotUpdateOp = (
    snapshot: CastStateSnapshot,
    ev: TraceEvent,
    reloadTime?: number,
  ): StepAnimationOp => ({
    ...opUpdateCastState(snapshot),
    payload: {
      snapshot,
      rootSnapshot: ev.rootCastState,
      blockIndex: ev.currentBlockIndex ?? 0,
      reloadTime: reloadTime ?? ev.currentReloadTime,
    },
  });

  const consumeTransientClearOps = (spot: CompilerSpotlightFrame | undefined): StepAnimationOp[] => {
    if (!spot) return [];
    const clearOps: StepAnimationOp[] = [];
    const remaining: CompilerLitChild[] = [];
    for (const child of spot.litChildren) {
      if (child.transient) {
        clearOps.push(
          opSpotlightIlluminateChild({
            removeInstanceId: child.instanceId,
            removeNodeId: child.nodeId,
          }),
        );
      } else {
        remaining.push(child);
      }
    }
    spot.litChildren = remaining;
    return clearOps;
  };

  let prevTreeRowCount = 0;
  for (const ev of trace.events) {
    if (ev.type === 'cast_start' && options.hooks?.onCastStart) {
      await options.hooks.onCastStart(ev.castNumber, ev);
    }
    if (options.hooks?.beforeEvent) {
      await options.hooks.beforeEvent(ev);
    }

    if (ev.type === 'cast_start') {
      evalStack.length = 0;
      activeSpotlights.length = 0;
    }

    const topSpot = activeSpotlights[activeSpotlights.length - 1];
    let pendingClearOps = consumeTransientClearOps(topSpot);

    const flushMicroOps = async (microOps: SpellMicroOp[] | undefined) => {
      if (!microOps || microOps.length === 0 || !topSpot) return;
      for (const mop of microOps) {
        if (mop.ownerNodeId !== topSpot.nodeId) continue;

        if (mop.kind === 'stat') {
          const entry = formatStatMicroOp(mop);
          const subOps: StepAnimationOp[] = [
            ...pendingClearOps,
            opSpotlightLog(entry),
            ...(mop.castState ? [makeSnapshotUpdateOp(mop.castState, ev, mop.reloadTime)] : []),
          ];
          pendingClearOps = [];
          await ctx.emitRawStep(`Spotlight: ${entry.textEn}`, subOps, subStepDur);
        } else if (mop.kind === 'extra') {
          for (const entId of mop.entities) {
            const entry = formatExtraMicroOp(entId);
            const subOps: StepAnimationOp[] = [
              ...pendingClearOps,
              opSpotlightLog(entry),
              ...(mop.castState ? [makeSnapshotUpdateOp(mop.castState, ev, mop.reloadTime)] : []),
            ];
            pendingClearOps = [];
            await ctx.emitRawStep(`Spotlight: ${entry.textEn}`, subOps, subStepDur);
          }
        } else if (mop.kind === 'draw') {
          const entry = formatDrawMicroOp(mop.count, mop.skipped);
          const subOps: StepAnimationOp[] = [
            ...pendingClearOps,
            opSpotlightLog(entry),
          ];
          pendingClearOps = [];
          await ctx.emitRawStep(`Spotlight: ${entry.textEn}`, subOps, subStepDur);
        } else if (mop.kind === 'act') {
          const entry = formatActMicroOp(mop.targetActionId);
          const subOps: StepAnimationOp[] = [
            ...pendingClearOps,
            opSpotlightLog(entry),
          ];
          if (mop.targetInstanceId !== undefined) {
            subOps.push(
              opSpotlightIlluminateChild({
                addInstanceId: mop.targetInstanceId,
                setActiveChild: { instanceId: mop.targetInstanceId },
              }),
            );
            topSpot.litChildren.push({ instanceId: mop.targetInstanceId });
            topSpot.pendingActChild = {
              instanceId: mop.targetInstanceId,
              actionId: mop.targetActionId,
            };
          }
          pendingClearOps = [];
          await ctx.emitRawStep(`Spotlight: ${entry.textEn}`, subOps, subStepDur);
        }
      }
    };

    await flushMicroOps(ev.preMicroOps);

    // Uncompress bulk card transfers performed directly by a spotlighted spell (except RESET, which always stays compressed)
    const shouldUncompressBulk =
      ev.type === 'bulk_card_transfer' &&
      topSpot !== undefined &&
      String(ev.info.ownerNodeId ?? '') === topSpot.nodeId &&
      topSpot.actionId !== 'RESET' &&
      String(ev.info.ownerActionId ?? '') !== 'RESET' &&
      String(ev.info.transferKind ?? '') !== 'reset_discard';

    if (shouldUncompressBulk) {
      if (!ev.compressedTreesSnapshot) {
        compressor.processEvent(ev);
      }
      const items = Array.isArray(ev.info.items) ? (ev.info.items as BulkTransferItem[]) : [];
      const isBulkWrap = Boolean(ev.info.isWrap);
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const stepOps: StepAnimationOp[] = [...pendingClearOps];
        pendingClearOps = [];
        let itemLabel = `Move ${item.actionId}`;

        if (item.kind === 'move') {
          itemLabel = `Move ${item.actionId} (${item.source} -> ${item.dest})`;
          stepOps.push(
            opMoveCard({
              fromZone: item.source,
              toZone: item.dest,
              fromIndex: item.fromIndex,
              instanceId: item.instanceId,
              isWrap: Boolean(item.isWrap || isBulkWrap),
              isDraw: false,
              spotlightTransfer: true,
            }),
          );
        } else if (item.kind === 'remove_always_cast') {
          itemLabel = `Destroy Always Cast: ${item.actionId}`;
          stepOps.push(opRemoveAlwaysCast(0, item.instanceId, item.actionId));
        } else {
          itemLabel = `Depleted Card Removed: ${item.actionId}`;
          stepOps.push(opRemoveDepletedCard(0, item.instanceId, item.actionId));
        }

        if (i === items.length - 1) {
          stepOps.push(opSetMana(ev.mana));
        }
        await ctx.emitRawStep(itemLabel, stepOps, subStepDur, i === items.length - 1 ? ev : undefined);
      }

      if (options.hooks?.afterEvent) {
        await options.hooks.afterEvent(ev);
      }
      continue;
    }

    if (
      ev.type === 'action_end' &&
      topSpot &&
      String(ev.info.nodeId ?? '') === topSpot.nodeId
    ) {
      const exitEntry = formatExitSpotlightLog();
      const exitLogOps: StepAnimationOp[] = [...pendingClearOps, opSpotlightLog(exitEntry)];
      pendingClearOps = [];
      await ctx.emitRawStep(
        'Spotlight: ■ Exit',
        exitLogOps,
        Math.max(baseDur, subStepDur * 1.25),
      );
    }

    const { label, ops, durationFactor, fixedDurationSec } = compileTraceEventToOps(
      ev,
      compressor,
      trace.projectileGroups,
      alwaysCastLookup,
      prevTreeRowCount,
    );
    prevTreeRowCount = countTreeRows(ev.compressedTreesSnapshot ?? compressor.getRoots());
    if (pendingClearOps.length > 0) {
      ops.unshift(...pendingClearOps);
      pendingClearOps = [];
    }

    if (ev.type === 'projectile_add' && topSpot && String(ev.info.nodeId ?? '') === topSpot.nodeId) {
      const entityFilename = String(ev.info.entityFilename ?? '');
      const trigType = typeof ev.info.triggerType === 'string' ? ev.info.triggerType : undefined;
      const trigFrames = typeof ev.info.timerFrames === 'number' ? ev.info.timerFrames : undefined;
      ops.push(opSpotlightLog(formatProjectileLog(entityFilename, trigType, trigFrames)));
    }

    if (ev.type === 'card_move' && topSpot && evalStack.length === topSpot.stackDepth) {
      if (ev.info.isDraw === true) {
        for (const op of ops) {
          if (op.type === 'move_card') {
            op.payload.spotlightDraw = true;
          }
        }
        const drawnId = typeof ev.info.instanceId === 'number' ? ev.info.instanceId : undefined;
        if (drawnId !== undefined) {
          ops.push(opSpotlightIlluminateChild({ addInstanceId: drawnId }));
          topSpot.litChildren.push({ instanceId: drawnId });
        }
      } else {
        for (const op of ops) {
          if (op.type === 'move_card') {
            op.payload.spotlightTransfer = true;
          }
        }
      }
    }

    if (ev.type === 'bulk_card_transfer' && topSpot && evalStack.length === topSpot.stackDepth) {
      for (const op of ops) {
        if (op.type === 'bulk_card_transfer') {
          op.payload.spotlightTransfer = true;
        }
      }
    }

    if (
      ev.type === 'recursion_limit' &&
      topSpot &&
      evalStack.length === topSpot.stackDepth &&
      topSpot.pendingActChild
    ) {
      const pending = topSpot.pendingActChild;
      topSpot.pendingActChild = undefined;
      if (pending.instanceId !== undefined) {
        topSpot.litChildren = topSpot.litChildren.filter(
          (c) => !(c.instanceId === pending.instanceId && !c.nodeId),
        );
      }
      ops.push(
        opSpotlightIlluminateChild({
          removeInstanceId: pending.instanceId,
          setActiveChild: null,
        }),
      );
    }

    if (
      (ev.type === 'not_enough_mana' || ev.type === 'no_uses_left') &&
      topSpot &&
      evalStack.length === topSpot.stackDepth
    ) {
      const rejId = typeof ev.info.instanceId === 'number' ? ev.info.instanceId : undefined;
      if (rejId !== undefined) {
        ops.push(opSpotlightIlluminateChild({ addInstanceId: rejId }));
        topSpot.litChildren.push({ instanceId: rejId, transient: true });
      }
    }

    let enteredSpotlightThisEvent = false;
    if (ev.type === 'action_start') {
      const nodeId = String(ev.info.nodeId ?? '');
      const instanceId = typeof ev.info.instanceId === 'number' ? ev.info.instanceId : undefined;
      const actionId = String(ev.info.actionId ?? '');
      const parentId = typeof ev.info.parentId === 'string' ? ev.info.parentId : undefined;
      evalStack.push({ nodeId, instanceId, actionId });

      if (topSpot && parentId === topSpot.nodeId) {
        topSpot.pendingActChild = undefined;
        const existingPending = topSpot.litChildren.find(
          (c) => !c.nodeId && instanceId !== undefined && c.instanceId === instanceId,
        );
        if (existingPending) {
          existingPending.nodeId = nodeId;
          ops.push(
            opSpotlightIlluminateChild({
              addNodeId: nodeId,
              addInstanceId: instanceId,
              setActiveChild: { nodeId, instanceId },
            }),
          );
        } else {
          topSpot.litChildren.push({ nodeId, instanceId });
          ops.push(
            opSpotlightIlluminateChild({
              addNodeId: nodeId,
              addInstanceId: instanceId,
              setActiveChild: { nodeId, instanceId },
            }),
          );
        }
      }

      const spotTrigger = spotlightTriggers.get(ev.stepIndex);
      if (spotTrigger) {
        enteredSpotlightThisEvent = true;
        const liveRowId = ev.compressedRowId ?? spotTrigger.resolvedRowId;
        ops.push(
          opEnterSpotlight({
            nodeId,
            rowId: liveRowId,
            instanceId,
            actionId,
          }),
        );
        activeSpotlights.push({
          nodeId,
          rowId: liveRowId,
          instanceId,
          actionId,
          stackDepth: evalStack.length,
          litChildren: [],
        });
      }
    } else if (ev.type === 'action_end') {
      const nodeId = String(ev.info.nodeId ?? '');
      const instanceId = typeof ev.info.instanceId === 'number' ? ev.info.instanceId : undefined;
      let stackIdx = -1;
      for (let i = evalStack.length - 1; i >= 0; i--) {
        if (evalStack[i].nodeId === nodeId) {
          stackIdx = i;
          break;
        }
      }
      if (stackIdx >= 0) {
        evalStack.splice(stackIdx, 1);
      } else {
        evalStack.pop();
      }

      if (topSpot && nodeId === topSpot.nodeId) {
        ops.push(opExitSpotlight({ nodeId }));
        activeSpotlights.pop();

        // If resuming an outer spotlight whose lit child just ended, turn off that child's illumination
        const resumedSpot = activeSpotlights[activeSpotlights.length - 1];
        if (resumedSpot) {
          const litIdx = resumedSpot.litChildren.findIndex((c) => c.nodeId === nodeId);
          if (litIdx >= 0) {
            const [removed] = resumedSpot.litChildren.splice(litIdx, 1);
            ops.push(
              opSpotlightIlluminateChild({
                removeNodeId: nodeId,
                removeInstanceId: removed.instanceId ?? instanceId,
                setActiveChild: null,
              }),
            );
          }
        }
      } else if (topSpot) {
        const litIdx = topSpot.litChildren.findIndex((c) => c.nodeId === nodeId);
        if (litIdx >= 0) {
          const [removed] = topSpot.litChildren.splice(litIdx, 1);
          ops.push(
            opSpotlightIlluminateChild({
              removeNodeId: nodeId,
              removeInstanceId: removed.instanceId ?? instanceId,
              setActiveChild: null,
            }),
          );
        }
      }
    }

    const matchingCues = cuesByStep.get(ev.stepIndex);
    if (matchingCues) {
      for (const cue of matchingCues) {
        ops.push(opFocusTreeNode(cue.target));
      }
    }
    const stepDur =
      fixedDurationSec !== undefined
        ? fixedDurationSec / Math.max(0.1, options.speed ?? 1.0)
        : Math.max(0.05, baseDur * durationFactor);
    await ctx.emitRawStep(label, ops, stepDur, ev);

    if (enteredSpotlightThisEvent) {
      await ctx.emitRawStep('Spotlight: Hold', [opWait()], subStepDur);
    }

    if (options.hooks?.afterEvent) {
      await options.hooks.afterEvent(ev);
    }
    if (ev.type === 'cast_done' && options.hooks?.onCastEnd) {
      await options.hooks.onCastEnd(ev.castNumber, ev);
    }
  }
}

/**
 * Applies a Mode B streaming TraceEvent directly onto a StageState to produce the next step state
 * and frame sample without requiring pre-building the entire timeline.
 */
export function applyStreamingEventToStage(
  prevState: StageState,
  ev: TraceEvent,
  nextStepIndex: number,
): { nextState: StageState; label: string; ops: StepAnimationOp[] } {
  const dummyComp = new OnlineTreeCompressor();
  const { label, ops } = compileTraceEventToOps(
    ev,
    dummyComp,
    ev.projectileGroupsSnapshot ?? [],
  );
  const nextState = applyStepOpsToState(prevState, ops, nextStepIndex);
  // Ensure deck zones mirror exact Lua state
  nextState.deck = ev.deck.map((c) => ({ ...c }));
  nextState.hand = ev.hand.map((c) => ({ ...c }));
  nextState.discarded = ev.discarded.map((c) => ({ ...c }));
  return { nextState, label, ops };
}
