import { cloneCompressedTrees, resolveTreeNodeTarget } from '../sim/treeCompressor.js';
import type {
  ActiveActionFrame,
  BulkTransferItem,
  CardInstance,
  CastStateDelta,
  CastStateSnapshot,
  CompressedTreeNode,
  EdgeType,
  EnvConfig,
  EvalTreeScrollAnchor,
  ModuleId,
  ModuleLayoutOverride,
  ProjectileGroup,
  SpotlightFrame,
  SpotlightLogEntry,
  StageState,
  StepAnimationOp,
  TreeNodeTarget,
  WandConfig,
} from '../types/index.js';

function cloneSpotlightFrames(frames: SpotlightFrame[]): SpotlightFrame[] {
  return frames.map((f) => ({
    ...f,
    entries: f.entries.map((e) => ({
      ...e,
      badge: e.badge ? { ...e.badge } : undefined,
    })),
    litChildInstanceIds: [...f.litChildInstanceIds],
    litChildNodeIds: [...f.litChildNodeIds],
  }));
}

function cloneCards(cards: CardInstance[]): CardInstance[] {
  return cards.map((c) => ({ ...c }));
}

function cloneCastState(cs: CastStateSnapshot | null): CastStateSnapshot | null {
  if (!cs) return null;
  return {
    ...cs,
    extra_entities: { ...cs.extra_entities },
    extra_entities_list: cs.extra_entities_list
      ? cs.extra_entities_list.map((e) => ({ ...e }))
      : undefined,
    last_extra_entity: cs.last_extra_entity,
    projectiles: [...cs.projectiles],
  };
}

function cloneGroups(groups: ProjectileGroup[]): ProjectileGroup[] {
  const cloneOne = (g: ProjectileGroup): ProjectileGroup => ({
    ...g,
    projectiles: [...g.projectiles],
    castState: cloneCastState(g.castState)!,
    children: g.children.map(cloneOne),
  });
  return groups.map(cloneOne);
}

export function createInitialStageState(overrides?: Partial<StageState>): StageState {
  return {
    stepIndex: overrides?.stepIndex ?? 0,
    castNumber: overrides?.castNumber ?? 1,
    visibleModules: overrides?.visibleModules
      ? [...overrides.visibleModules]
      : ['deckFlow', 'evalTree', 'evalStack', 'castState', 'projectiles'],
    layoutOverrides: overrides?.layoutOverrides ? { ...overrides.layoutOverrides } : {},
    wandMeta: overrides?.wandMeta ? { ...overrides.wandMeta } : {},
    envParams: overrides?.envParams ? { ...overrides.envParams } : {},
    mana: overrides?.mana ?? 200,
    manaMax: overrides?.manaMax ?? 200,
    reloadTime: overrides?.reloadTime ?? 0,
    deck: overrides?.deck ? cloneCards(overrides.deck) : [],
    hand: overrides?.hand ? cloneCards(overrides.hand) : [],
    discarded: overrides?.discarded ? cloneCards(overrides.discarded) : [],
    alwaysCasts: overrides?.alwaysCasts ? cloneCards(overrides.alwaysCasts) : [],
    compressedTrees: overrides?.compressedTrees ? cloneCompressedTrees(overrides.compressedTrees) : [],
    activeTreeRowId: overrides?.activeTreeRowId ?? null,
    evalTreeScrollAnchor: overrides?.evalTreeScrollAnchor
      ? { ...overrides.evalTreeScrollAnchor }
      : null,
    evalTreeScrollY: overrides?.evalTreeScrollY ?? 0,
    castState: cloneCastState(overrides?.castState ?? null),
    rootCastState: cloneCastState(overrides?.rootCastState ?? null),
    currentBlockIndex: overrides?.currentBlockIndex ?? 0,
    lastDeltas: overrides?.lastDeltas ? overrides.lastDeltas.map((d) => ({ ...d })) : [],
    projectileGroups: overrides?.projectileGroups ? cloneGroups(overrides.projectileGroups) : [],
    reloading: overrides?.reloading ?? false,
    statusBanner: overrides?.statusBanner ?? null,
    camera: overrides?.camera ? { ...overrides.camera } : { scale: 1, focusModule: null },
    activeFlight: null,
    activeActionStack: overrides?.activeActionStack
      ? overrides.activeActionStack.map((f) => ({ ...f }))
      : [],
    landingHighlight: overrides?.landingHighlight ? { ...overrides.landingHighlight } : null,
    activeRootGroupId: overrides?.activeRootGroupId ?? null,
    activeProjectileGroupId: overrides?.activeProjectileGroupId ?? null,
    activeCastWait: overrides?.activeCastWait ? { ...overrides.activeCastWait } : null,
    spotlightStack: overrides?.spotlightStack ? cloneSpotlightFrames(overrides.spotlightStack) : [],
    spotlightRowIds: overrides?.spotlightRowIds ? [...overrides.spotlightRowIds] : [],
  };
}

export function cloneStageState(state: StageState): StageState {
  return createInitialStageState({
    ...state,
    visibleModules: [...state.visibleModules],
    layoutOverrides: { ...state.layoutOverrides },
    wandMeta: { ...state.wandMeta },
    envParams: { ...state.envParams },
    deck: state.deck,
    hand: state.hand,
    discarded: state.discarded,
    alwaysCasts: state.alwaysCasts,
    compressedTrees: state.compressedTrees,
    castState: state.castState,
    rootCastState: state.rootCastState,
    currentBlockIndex: state.currentBlockIndex,
    lastDeltas: state.lastDeltas,
    projectileGroups: state.projectileGroups,
    camera: { ...state.camera },
    activeActionStack: state.activeActionStack,
    landingHighlight: state.landingHighlight,
    activeRootGroupId: state.activeRootGroupId,
    activeProjectileGroupId: state.activeProjectileGroupId,
    activeCastWait: state.activeCastWait,
    spotlightStack: state.spotlightStack,
    spotlightRowIds: state.spotlightRowIds,
  });
}

function collectTreeRowIdsPreorder(roots: CompressedTreeNode[]): string[] {
  const ids: string[] = [];
  const walk = (nodes: CompressedTreeNode[]) => {
    for (const n of nodes) {
      ids.push(n.rowId);
      if (n.children.length > 0) walk(n.children);
    }
  };
  walk(roots);
  return ids;
}

function maxAnchorRowIndex(anchor: EvalTreeScrollAnchor | null): number {
  let cur: EvalTreeScrollAnchor | null | undefined = anchor;
  let maxIdx = -1;
  while (cur) {
    if (cur.mode === 'center') return Infinity;
    if (typeof cur.rowIndex === 'number' && cur.rowIndex > maxIdx) {
      maxIdx = cur.rowIndex;
    }
    cur = cur.prev;
  }
  return maxIdx;
}

function pushRevealScrollAnchor(
  prevAnchor: EvalTreeScrollAnchor | null,
  rowId: string,
  rowIndex: number,
): EvalTreeScrollAnchor {
  if (rowIndex < 0) {
    return prevAnchor ?? { rowId, mode: 'reveal', rowIndex: 0, prev: null };
  }
  if (!prevAnchor || rowIndex >= maxAnchorRowIndex(prevAnchor)) {
    return { rowId, mode: 'reveal', rowIndex, prev: null };
  }
  if (prevAnchor.mode === 'reveal' && prevAnchor.rowIndex === rowIndex) {
    return prevAnchor;
  }
  return { rowId, mode: 'reveal', rowIndex, prev: prevAnchor };
}

function freezeAnchorIndex(
  anchor: EvalTreeScrollAnchor | null,
  rowOrder: string[],
): EvalTreeScrollAnchor | null {
  if (!anchor || anchor.rowIndex !== undefined) {
    return anchor;
  }
  const idx = rowOrder.indexOf(anchor.rowId);
  return {
    ...anchor,
    rowIndex: idx >= 0 ? idx : undefined,
    lockedRowCount:
      anchor.mode === 'center' ? (anchor.lockedRowCount ?? rowOrder.length) : anchor.lockedRowCount,
  };
}

function findTreeNode(roots: CompressedTreeNode[], rowId: string): CompressedTreeNode | null {
  for (const r of roots) {
    if (r.rowId === rowId) return r;
    const child = findTreeNode(r.children, rowId);
    if (child) return child;
  }
  return null;
}

function removeTreeNode(roots: CompressedTreeNode[], rowId: string): boolean {
  const idx = roots.findIndex((n) => n.rowId === rowId);
  if (idx >= 0) {
    roots.splice(idx, 1);
    return true;
  }
  for (const r of roots) {
    if (removeTreeNode(r.children, rowId)) return true;
  }
  return false;
}

function findGroup(groups: ProjectileGroup[], groupId: string): ProjectileGroup | null {
  for (const g of groups) {
    if (g.groupId === groupId) return g;
    const child = findGroup(g.children, groupId);
    if (child) return child;
  }
  return null;
}

function nextBlockIndexForGroup(groups: ProjectileGroup[], parentGroup: ProjectileGroup): number {
  const ownerRoot =
    (parentGroup.castNumber !== undefined
      ? groups.find((r) => r.castNumber === parentGroup.castNumber && findGroup([r], parentGroup.groupId) !== null)
      : null) ?? groups.find((r) => findGroup([r], parentGroup.groupId) !== null);
  if (!ownerRoot) return 1;
  let maxIdx = ownerRoot.blockIndex ?? 0;
  const walk = (g: ProjectileGroup) => {
    if (typeof g.blockIndex === 'number' && g.blockIndex > maxIdx) {
      maxIdx = g.blockIndex;
    }
    for (const c of g.children) walk(c);
  };
  walk(ownerRoot);
  return maxIdx + 1;
}

function getZoneList(state: StageState, zone: 'deck' | 'hand' | 'discarded' | 'alwaysCast'): CardInstance[] {
  switch (zone) {
    case 'deck':
      return state.deck;
    case 'hand':
      return state.hand;
    case 'discarded':
      return state.discarded;
    case 'alwaysCast':
      return state.alwaysCasts;
  }
}

export function computeCastStateDeltas(prev: CastStateSnapshot | null, next: CastStateSnapshot): CastStateDelta[] {
  if (!prev) return [];
  const deltas: CastStateDelta[] = [];
  const numericChecks: Array<{ key: keyof CastStateSnapshot; label: string; invertGood?: boolean; divisor?: number; suffix?: string }> = [
    { key: 'fire_rate_wait', label: 'Cast Delay', invertGood: true, divisor: 60, suffix: 's' },
    { key: 'reload_time', label: 'Recharge', invertGood: true, divisor: 60, suffix: 's' },
    { key: 'spread_degrees', label: 'Spread', invertGood: true, suffix: '°' },
    { key: 'damage_projectile_add', label: 'Proj Dmg' },
    { key: 'damage_explosion_add', label: 'Expl Dmg' },
    { key: 'damage_fire_add', label: 'Fire Dmg' },
    { key: 'damage_electricity_add', label: 'Elec Dmg' },
    { key: 'damage_ice_add', label: 'Ice Dmg' },
    { key: 'damage_slice_add', label: 'Slice Dmg' },
    { key: 'damage_critical_chance', label: 'Crit %', suffix: '%' },
    { key: 'bounces', label: 'Bounces' },
    { key: 'lifetime_add', label: 'Lifetime', suffix: 'f' },
  ];

  for (const check of numericChecks) {
    const a = Number(prev[check.key] ?? 0);
    const b = Number(next[check.key] ?? 0);
    const diff = b - a;
    if (Math.abs(diff) > 1e-4) {
      const scaled = check.divisor ? diff / check.divisor : diff;
      const sign = scaled > 0 ? '+' : '';
      const formatted = Number.isInteger(scaled) ? String(scaled) : scaled.toFixed(2);
      deltas.push({
        field: String(check.key),
        label: check.label,
        deltaText: `${sign}${formatted}${check.suffix ?? ''}`,
        positive: check.invertGood ? diff < 0 : diff > 0,
      });
    }
  }
  return deltas;
}

/**
 * Deterministically applies a batch of StepAnimationOps to produce the next completed StageState.
 */
export function applyStepOpsToState(
  prevState: StageState,
  ops: StepAnimationOp[],
  nextStepIndex: number,
): StageState {
  const next = cloneStageState(prevState);
  next.stepIndex = nextStepIndex;
  next.activeFlight = null;
  next.landingHighlight = null;
  next.activeCastWait = null;

  for (const op of ops) {
    const p = op.payload;
    switch (op.type) {
      case 'init_deck': {
        if (p.deck !== undefined) next.deck = cloneCards(p.deck as CardInstance[]);
        if (p.hand !== undefined) next.hand = cloneCards(p.hand as CardInstance[]);
        if (p.discarded !== undefined) next.discarded = cloneCards(p.discarded as CardInstance[]);
        if (p.alwaysCasts !== undefined) next.alwaysCasts = cloneCards(p.alwaysCasts as CardInstance[]);
        break;
      }
      case 'consume_spell_use': {
        const instanceId = typeof p.instanceId === 'number' ? p.instanceId : undefined;
        const usesRemaining = Number(p.usesRemaining ?? 0);
        if (instanceId !== undefined) {
          for (const list of [next.deck, next.hand, next.discarded]) {
            const found = list.find((c) => c.instanceId === instanceId);
            if (found) found.usesRemaining = usesRemaining;
          }
        } else {
          const zone = p.zone as 'deck' | 'hand' | 'discarded';
          const index = Number(p.index ?? 0);
          const list = getZoneList(next, zone);
          if (list[index]) {
            list[index].usesRemaining = usesRemaining;
          }
        }
        break;
      }
      case 'draw_spell': {
        const fromIndex = Number(p.fromIndex ?? 0);
        const toZone = (p.toZone as 'hand' | 'discarded') ?? 'hand';
        if (next.deck.length > 0 && fromIndex >= 0 && fromIndex < next.deck.length) {
          const [card] = next.deck.splice(fromIndex, 1);
          getZoneList(next, toZone).push(card);
        }
        break;
      }
      case 'move_card': {
        const fromZone = p.fromZone as 'deck' | 'hand' | 'discarded' | 'alwaysCast';
        const toZone = p.toZone as 'deck' | 'hand' | 'discarded' | 'alwaysCast';
        const instanceId = typeof p.instanceId === 'number' ? p.instanceId : undefined;
        const src = getZoneList(next, fromZone);
        const dst = getZoneList(next, toZone);
        let fromIndex = instanceId !== undefined ? src.findIndex((c) => c.instanceId === instanceId) : -1;
        if (fromIndex < 0) {
          fromIndex = Number(p.fromIndex ?? 0);
        }
        if (fromIndex >= 0 && fromIndex < src.length) {
          const [card] = src.splice(fromIndex, 1);
          const toIndex = typeof p.toIndex === 'number' ? p.toIndex : dst.length;
          dst.splice(Math.max(0, Math.min(toIndex, dst.length)), 0, card);
        }
        break;
      }
      case 'bulk_card_transfer': {
        const items = Array.isArray(p.items) ? (p.items as BulkTransferItem[]) : [];
        const removedIds: Record<'deck' | 'hand' | 'discarded' | 'alwaysCast', Set<number>> = {
          deck: new Set<number>(),
          hand: new Set<number>(),
          discarded: new Set<number>(),
          alwaysCast: new Set<number>(),
        };
        const movedByDest: Record<'deck' | 'hand' | 'discarded' | 'alwaysCast', Array<{ card: CardInstance; toIndex: number }>> = {
          deck: [],
          hand: [],
          discarded: [],
          alwaysCast: [],
        };

        for (const item of items) {
          const srcList = getZoneList(next, item.source);
          let found = srcList.find((c) => c.instanceId === item.instanceId);
          if (!found && item.fromIndex >= 0 && item.fromIndex < srcList.length) {
            found = srcList[item.fromIndex];
          }
          if (!found) continue;
          removedIds[item.source].add(found.instanceId);
          if (item.kind === 'move') {
            movedByDest[item.dest].push({ card: found, toIndex: item.toIndex });
          }
        }

        if (removedIds.deck.size > 0) {
          next.deck = next.deck.filter((c) => !removedIds.deck.has(c.instanceId));
        }
        if (removedIds.hand.size > 0) {
          next.hand = next.hand.filter((c) => !removedIds.hand.has(c.instanceId));
        }
        if (removedIds.discarded.size > 0) {
          next.discarded = next.discarded.filter((c) => !removedIds.discarded.has(c.instanceId));
        }

        for (const destZone of ['deck', 'hand', 'discarded', 'alwaysCast'] as const) {
          const entries = movedByDest[destZone];
          if (entries.length === 0) continue;
          entries.sort((a, b) => a.toIndex - b.toIndex);
          const dstList = getZoneList(next, destZone);
          for (const entry of entries) {
            const insertAt = Math.max(0, Math.min(entry.toIndex, dstList.length));
            dstList.splice(insertAt, 0, entry.card);
          }
        }
        break;
      }
      case 'discard_hand': {
        while (next.hand.length > 0) {
          const c = next.hand.shift()!;
          if (!c.isAlwaysCast) {
            next.discarded.push(c);
          }
        }
        break;
      }
      case 'wrap_discard_to_deck': {
        while (next.discarded.length > 0) {
          const c = next.discarded.shift()!;
          next.deck.push(c);
        }
        break;
      }
      case 'shuffle_deck': {
        const order = p.order as number[] | undefined;
        if (Array.isArray(order) && order.length === next.deck.length) {
          const reordered: CardInstance[] = [];
          for (const oneBasedIdx of order) {
            const c = next.deck[oneBasedIdx - 1];
            if (c) reordered.push(c);
          }
          if (reordered.length === next.deck.length) {
            next.deck = reordered;
          }
        }
        break;
      }
      case 'add_always_cast': {
        const card = p.card as CardInstance | undefined;
        if (card) {
          next.hand.push({ ...card, isAlwaysCast: true });
        }
        break;
      }
      case 'remove_always_cast': {
        const targetId = typeof p.instanceId === 'number' ? p.instanceId : undefined;
        let idx = targetId !== undefined ? next.hand.findIndex((c) => c.instanceId === targetId) : -1;
        if (idx < 0) {
          idx = next.hand.findIndex((c) => c.isAlwaysCast);
        }
        if (idx >= 0) next.hand.splice(idx, 1);
        break;
      }
      case 'remove_depleted_card': {
        const targetId = typeof p.instanceId === 'number' ? p.instanceId : undefined;
        let idx = targetId !== undefined ? next.hand.findIndex((c) => c.instanceId === targetId) : -1;
        if (idx < 0) {
          idx = next.hand.findIndex((c) => c.usesRemaining === 0 && !c.isAlwaysCast);
        }
        if (idx >= 0) next.hand.splice(idx, 1);
        break;
      }
      case 'reject_card': {
        const fromIndex = Number(p.fromIndex ?? 0);
        if (next.deck[fromIndex]) {
          const [card] = next.deck.splice(fromIndex, 1);
          next.discarded.push(card);
        }
        break;
      }
      case 'grow_tree_node': {
        const node: CompressedTreeNode = {
          rowId: String(p.rowId),
          parentRowId: p.parentRowId ? String(p.parentRowId) : null,
          actionId: String(p.actionId),
          castNumber: Number(p.castNumber ?? next.castNumber),
          edgeType: (p.edgeType as CompressedTreeNode['edgeType']) ?? 'draw',
          timerFrames: typeof p.timerFrames === 'number' ? p.timerFrames : undefined,
          recursionLevel: typeof p.recursionLevel === 'number' ? p.recursionLevel : undefined,
          recursionLimited: p.recursionLimited === true ? true : undefined,
          iteration: typeof p.iteration === 'number' ? p.iteration : undefined,
          iterationLimited: p.iterationLimited === true ? true : undefined,
          repeatCount: 1,
          stepIndices: [nextStepIndex],
          signature: String(p.rowId),
          children: [],
        };
        if (node.parentRowId) {
          const parent = findTreeNode(next.compressedTrees, node.parentRowId);
          if (parent) {
            parent.children.push(node);
          } else {
            next.compressedTrees.push(node);
          }
        } else {
          next.compressedTrees.push(node);
        }
        const order = collectTreeRowIdsPreorder(next.compressedTrees);
        next.evalTreeScrollAnchor = pushRevealScrollAnchor(
          next.evalTreeScrollAnchor,
          node.rowId,
          order.indexOf(node.rowId),
        );
        break;
      }
      case 'increment_tree_repeat': {
        const rowId = String(p.rowId);
        const target = findTreeNode(next.compressedTrees, rowId);
        if (target) {
          target.repeatCount = Number(p.repeatCount ?? target.repeatCount + 1);
          target.stepIndices.push(nextStepIndex);
        }
        break;
      }
      case 'fold_tree_subtree': {
        const targetRowId = String(p.targetRowId);
        const removedRowId = String(p.removedRowId);
        const beforeOrder = collectTreeRowIdsPreorder(next.compressedTrees);
        next.evalTreeScrollAnchor = freezeAnchorIndex(next.evalTreeScrollAnchor, beforeOrder);
        const target = findTreeNode(next.compressedTrees, targetRowId);
        if (target) {
          target.repeatCount = Number(p.repeatCount ?? target.repeatCount + 1);
        }
        removeTreeNode(next.compressedTrees, removedRowId);
        if (next.activeTreeRowId === removedRowId) {
          next.activeTreeRowId = targetRowId;
        }
        break;
      }
      case 'focus_tree_node':
      case 'activate_tree_node': {
        const rawTarget =
          op.type === 'focus_tree_node'
            ? ((p.target as TreeNodeTarget) ?? null)
            : ((p.rowId as TreeNodeTarget) ?? null);
        if (rawTarget === null) {
          next.activeTreeRowId = null;
        } else {
          const resolved = resolveTreeNodeTarget(next.compressedTrees, rawTarget);
          if (resolved !== null) {
            const order = collectTreeRowIdsPreorder(next.compressedTrees);
            const idx = order.indexOf(resolved);
            next.activeTreeRowId = resolved;
            if (idx > maxAnchorRowIndex(next.evalTreeScrollAnchor)) {
              next.evalTreeScrollAnchor = pushRevealScrollAnchor(
                next.evalTreeScrollAnchor,
                resolved,
                idx,
              );
            }
          }
        }
        break;
      }
      case 'mark_recursion_limit': {
        const rowId = String(p.rowId);
        const target = findTreeNode(next.compressedTrees, rowId);
        if (target) {
          target.recursionLimited = true;
          target.recursionLevel =
            typeof p.recursionLevel === 'number'
              ? p.recursionLevel
              : (target.recursionLevel ?? 3);
        }
        break;
      }
      case 'set_compressed_trees': {
        const beforeOrder = collectTreeRowIdsPreorder(next.compressedTrees);
        const beforeIds = new Set(beforeOrder);
        next.evalTreeScrollAnchor = freezeAnchorIndex(next.evalTreeScrollAnchor, beforeOrder);

        next.compressedTrees = cloneCompressedTrees((p.trees as CompressedTreeNode[]) ?? []);
        const afterOrder = collectTreeRowIdsPreorder(next.compressedTrees);
        const afterSet = new Set(afterOrder);
        const addedRowIds = afterOrder.filter((id) => !beforeIds.has(id));
        const rawFallback =
          typeof p.fallbackAnchorRowId === 'string' && p.fallbackAnchorRowId
            ? p.fallbackAnchorRowId
            : null;
        const fallbackId = rawFallback && afterSet.has(rawFallback) ? rawFallback : null;

        if (afterOrder.length === 0) {
          next.activeTreeRowId = null;
          next.evalTreeScrollAnchor = null;
        } else {
          if (next.activeTreeRowId && !afterSet.has(next.activeTreeRowId)) {
            next.activeTreeRowId = fallbackId;
          }
          if (addedRowIds.length > 0) {
            const lastAddedId = addedRowIds[addedRowIds.length - 1];
            next.evalTreeScrollAnchor = pushRevealScrollAnchor(
              next.evalTreeScrollAnchor,
              lastAddedId,
              afterOrder.indexOf(lastAddedId),
            );
          }
        }
        break;
      }
      case 'enter_spotlight': {
        const rawRowId = typeof p.rowId === 'string' && p.rowId.length > 0 ? p.rowId : null;
        const resolvedRowId = rawRowId ? resolveTreeNodeTarget(next.compressedTrees, rawRowId) : null;
        const frame: SpotlightFrame = {
          nodeId: String(p.nodeId ?? ''),
          rowId: resolvedRowId ?? rawRowId,
          instanceId: typeof p.instanceId === 'number' ? p.instanceId : undefined,
          actionId: String(p.actionId ?? ''),
          entries: [],
          litChildInstanceIds: [],
          litChildNodeIds: [],
        };
        next.spotlightStack.push(frame);
        if (frame.rowId) {
          const order = collectTreeRowIdsPreorder(next.compressedTrees);
          const idx = order.indexOf(frame.rowId);
          next.activeTreeRowId = frame.rowId;
          if (idx > maxAnchorRowIndex(next.evalTreeScrollAnchor)) {
            next.evalTreeScrollAnchor = pushRevealScrollAnchor(
              next.evalTreeScrollAnchor,
              frame.rowId,
              idx,
            );
          }
        }
        break;
      }
      case 'spotlight_log': {
        const top = next.spotlightStack[next.spotlightStack.length - 1];
        const rawEntry = p.entry as Omit<SpotlightLogEntry, 'id'> | undefined;
        if (top && rawEntry) {
          const nextId = (top.entries[top.entries.length - 1]?.id ?? 0) + 1;
          top.entries.push({
            id: nextId,
            category: rawEntry.category,
            textEn: rawEntry.textEn,
            textZh: rawEntry.textZh,
            badge: rawEntry.badge ? { ...rawEntry.badge } : undefined,
            accentColor: rawEntry.accentColor,
          });
        }
        break;
      }
      case 'spotlight_illuminate_child': {
        const top = next.spotlightStack[next.spotlightStack.length - 1];
        if (!top) break;
        if (typeof p.addInstanceId === 'number' && !top.litChildInstanceIds.includes(p.addInstanceId)) {
          top.litChildInstanceIds.push(p.addInstanceId);
        }
        if (typeof p.addNodeId === 'string' && p.addNodeId && !top.litChildNodeIds.includes(p.addNodeId)) {
          top.litChildNodeIds.push(p.addNodeId);
        }
        if (typeof p.removeInstanceId === 'number') {
          top.litChildInstanceIds = top.litChildInstanceIds.filter((id) => id !== p.removeInstanceId);
        }
        if (typeof p.removeNodeId === 'string' && p.removeNodeId) {
          top.litChildNodeIds = top.litChildNodeIds.filter((id) => id !== p.removeNodeId);
        }
        if (p.setActiveChild === null) {
          top.activeChildNodeId = undefined;
          top.activeChildInstanceId = undefined;
        } else if (p.setActiveChild && typeof p.setActiveChild === 'object') {
          const child = p.setActiveChild as { nodeId?: unknown; instanceId?: unknown };
          if (typeof child.nodeId === 'string' && child.nodeId) {
            top.activeChildNodeId = child.nodeId;
          }
          if (typeof child.instanceId === 'number') {
            top.activeChildInstanceId = child.instanceId;
          }
        }
        break;
      }
      case 'exit_spotlight': {
        if (next.spotlightStack.length === 0) break;
        const targetNodeId = typeof p.nodeId === 'string' && p.nodeId.length > 0 ? p.nodeId : undefined;
        if (targetNodeId) {
          let matchIdx = -1;
          for (let i = next.spotlightStack.length - 1; i >= 0; i--) {
            if (next.spotlightStack[i].nodeId === targetNodeId) {
              matchIdx = i;
              break;
            }
          }
          if (matchIdx >= 0) {
            next.spotlightStack.splice(matchIdx, 1);
          } else {
            next.spotlightStack.pop();
          }
        } else {
          next.spotlightStack.pop();
        }
        const resumed = next.spotlightStack[next.spotlightStack.length - 1];
        if (resumed && resumed.rowId) {
          const resolved = resolveTreeNodeTarget(next.compressedTrees, resumed.rowId) ?? resumed.rowId;
          resumed.rowId = resolved;
          next.activeTreeRowId = resolved;
        } else {
          next.activeTreeRowId = null;
        }
        break;
      }
      case 'update_cast_state': {
        const snapshot = p.snapshot as CastStateSnapshot;
        const explicitDeltas = p.deltas as CastStateDelta[] | undefined;
        next.lastDeltas = explicitDeltas ?? computeCastStateDeltas(prevState.castState, snapshot);
        next.castState = cloneCastState(snapshot);
        if (typeof p.blockIndex === 'number') {
          next.currentBlockIndex = p.blockIndex;
        }
        if (p.rootSnapshot) {
          next.rootCastState = cloneCastState(p.rootSnapshot as CastStateSnapshot);
        } else if (next.currentBlockIndex === 0 || !next.rootCastState) {
          next.rootCastState = cloneCastState(snapshot);
        }
        if (typeof p.reloadTime === 'number') {
          next.reloadTime = p.reloadTime;
        }
        break;
      }
      case 'set_mana': {
        next.mana = Number(p.mana ?? next.mana);
        if (typeof p.manaMax === 'number') {
          next.manaMax = p.manaMax;
        }
        break;
      }
      case 'trigger_reload': {
        next.reloading = true;
        next.reloadTime = Number(p.reloadTime ?? next.reloadTime);
        break;
      }
      case 'update_env_param': {
        const key = String(p.key) as keyof EnvConfig;
        next.envParams = { ...next.envParams, [key]: p.value };
        break;
      }
      case 'spawn_projectile_group': {
        const group = p.group as ProjectileGroup;
        if (group) {
          const cloned = cloneGroups([group])[0];
          if (typeof cloned.blockIndex !== 'number') {
            cloned.blockIndex = 0;
          }
          next.projectileGroups.push(cloned);
          if (p.setActiveRoot === true) {
            next.activeRootGroupId = cloned.groupId;
            next.activeProjectileGroupId = cloned.groupId;
          }
        }
        break;
      }
      case 'add_projectile_to_group': {
        const groupId = String(p.groupId ?? '');
        const proj = String(p.projectile ?? '');
        const target =
          (groupId ? findGroup(next.projectileGroups, groupId) : null) ??
          (next.activeProjectileGroupId
            ? findGroup(next.projectileGroups, next.activeProjectileGroupId)
            : null) ??
          (next.activeRootGroupId ? findGroup(next.projectileGroups, next.activeRootGroupId) : null) ??
          next.projectileGroups[next.projectileGroups.length - 1] ??
          null;
        if (target && proj) {
          target.projectiles.push(proj);
          next.activeProjectileGroupId = target.groupId;
        }
        break;
      }
      case 'attach_trigger_payload': {
        const parentGroupId = String(p.parentGroupId ?? '');
        const child = p.childGroup as ProjectileGroup;
        const parent =
          (parentGroupId ? findGroup(next.projectileGroups, parentGroupId) : null) ??
          (next.activeProjectileGroupId
            ? findGroup(next.projectileGroups, next.activeProjectileGroupId)
            : null) ??
          (next.activeRootGroupId ? findGroup(next.projectileGroups, next.activeRootGroupId) : null) ??
          next.projectileGroups[next.projectileGroups.length - 1] ??
          null;
        if (parent && child) {
          const cloned = cloneGroups([child])[0];
          if (typeof cloned.blockIndex !== 'number') {
            cloned.blockIndex = nextBlockIndexForGroup(next.projectileGroups, parent);
          }
          parent.children.push(cloned);
          next.activeProjectileGroupId = cloned.groupId;
        }
        break;
      }
      case 'set_active_projectile_group': {
        next.activeProjectileGroupId = p.groupId ? String(p.groupId) : null;
        if (p.clearActiveRoot === true) {
          next.activeRootGroupId = null;
        }
        break;
      }
      case 'set_projectile_groups': {
        next.projectileGroups = cloneGroups((p.groups as ProjectileGroup[]) ?? []);
        if (p.clearActiveRoot === true) {
          next.activeRootGroupId = null;
          next.activeProjectileGroupId = null;
        }
        break;
      }
      case 'show_module': {
        const mod = p.moduleId as ModuleId;
        if (mod && !next.visibleModules.includes(mod)) {
          next.visibleModules.push(mod);
        }
        break;
      }
      case 'hide_module': {
        const mod = p.moduleId as ModuleId;
        next.visibleModules = next.visibleModules.filter((m) => m !== mod);
        break;
      }
      case 'move_module': {
        const mod = p.moduleId as ModuleId;
        const override = p.override as ModuleLayoutOverride;
        if (mod && override) {
          next.layoutOverrides = { ...next.layoutOverrides, [mod]: override };
        }
        break;
      }
      case 'focus_region': {
        next.camera = {
          focusModule: (p.moduleId as ModuleId) ?? null,
          scale: Number(p.scale ?? 1.15),
        };
        break;
      }
      case 'reset_camera': {
        next.camera = { focusModule: null, scale: 1 };
        break;
      }
      case 'push_active_action': {
        const frame: ActiveActionFrame = {
          nodeId: String(p.nodeId ?? ''),
          instanceId: typeof p.instanceId === 'number' ? p.instanceId : undefined,
          actionId: String(p.actionId ?? ''),
          edgeType: typeof p.edgeType === 'string' ? (p.edgeType as EdgeType) : undefined,
        };
        next.activeActionStack.push(frame);
        break;
      }
      case 'pop_active_action': {
        if (next.activeActionStack.length === 0) break;
        const nodeId = typeof p.nodeId === 'string' && p.nodeId.length > 0 ? p.nodeId : undefined;
        const instanceId = typeof p.instanceId === 'number' ? p.instanceId : undefined;
        let matchIdx = -1;
        if (nodeId) {
          for (let i = next.activeActionStack.length - 1; i >= 0; i--) {
            if (next.activeActionStack[i].nodeId === nodeId) {
              matchIdx = i;
              break;
            }
          }
        }
        if (matchIdx < 0 && instanceId !== undefined) {
          for (let i = next.activeActionStack.length - 1; i >= 0; i--) {
            if (next.activeActionStack[i].instanceId === instanceId) {
              matchIdx = i;
              break;
            }
          }
        }
        if (matchIdx >= 0) {
          next.activeActionStack.splice(matchIdx, 1);
        } else {
          next.activeActionStack.pop();
        }
        break;
      }
      case 'set_status_banner': {
        next.statusBanner = p.banner ? String(p.banner) : null;
        if (typeof p.castNumber === 'number') {
          next.castNumber = p.castNumber;
        }
        if (typeof p.reloading === 'boolean') {
          next.reloading = p.reloading;
        }
        if (p.resetActionStack === true) {
          next.activeActionStack = [];
          next.spotlightStack = [];
        }
        break;
      }
      case 'cast_wait': {
        next.activeCastWait = {
          waitKind: p.waitKind === 'recharge' ? 'recharge' : 'cast_delay',
          castDelayFrames: Number(p.castDelayFrames ?? 0),
          reloadFrames: Number(p.reloadFrames ?? 0),
          extraDelayFrames: Number(p.extraDelayFrames ?? 0),
          totalWaitFrames: Number(p.totalWaitFrames ?? 0),
          reloaded: Boolean(p.reloaded),
          manaGain: Number(p.manaGain ?? 0),
        };
        break;
      }
      case 'wait':
        break;
    }
  }

  return next;
}
