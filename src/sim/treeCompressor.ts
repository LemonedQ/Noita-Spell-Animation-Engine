import type {
  CompressedTreeNode,
  EdgeType,
  Locale,
  SpellDefinition,
  SpotlightMode,
  SpotlightNodeSpec,
  TraceEvent,
  TreeNodeTarget,
} from '../types/index.js';
import type { TranslationStore } from '../assets/translations.js';

interface OpenFrame {
  nodeId: string;
  node: CompressedTreeNode;
  parentNode: CompressedTreeNode | null;
  wasMergedIntoPrev: boolean;
}

const VANILLA_DIVIDE_LIMITS: Record<string, number> = {
  DIVIDE_2: 5,
  DIVIDE_3: 4,
  DIVIDE_4: 4,
  DIVIDE_10: 3,
};

function computeSignature(node: CompressedTreeNode): string {
  const flavor = (node.flavorProjectiles ?? []).join(',');
  const childSig = node.children.map((c) => `${c.signature}x${c.repeatCount}`).join(';');
  return [
    node.actionId,
    node.edgeType,
    node.timerFrames ?? '',
    node.recursionLevel ?? '',
    node.recursionLimited ? '1' : '0',
    node.iteration ?? '',
    node.iterationLimited ? '1' : '0',
    flavor,
    `[${childSig}]`,
  ].join('|');
}

function mergeSubtreeStepIndices(target: CompressedTreeNode, source: CompressedTreeNode): void {
  target.stepIndices.push(...source.stepIndices);
  const count = Math.min(target.children.length, source.children.length);
  for (let i = 0; i < count; i++) {
    mergeSubtreeStepIndices(target.children[i], source.children[i]);
  }
}
export function cloneCompressedTrees(roots: CompressedTreeNode[]): CompressedTreeNode[] {
  const cloneNode = (n: CompressedTreeNode): CompressedTreeNode => ({
    ...n,
    flavorProjectiles: n.flavorProjectiles ? [...n.flavorProjectiles] : undefined,
    stepIndices: [...n.stepIndices],
    children: n.children.map(cloneNode),
  });
  return roots.map(cloneNode);
}

/**
 * Incrementally folds consecutive identical leaves (live ×2 -> ×3 -> ...) and
 * identical completed subtrees into compressed evaluation trees.
 */
export class OnlineTreeCompressor {
  private roots: CompressedTreeNode[] = [];
  private stack: OpenFrame[] = [];
  private rowCounter = 0;

  public getRoots(): CompressedTreeNode[] {
    return this.roots;
  }

  public snapshot(): CompressedTreeNode[] {
    return cloneCompressedTrees(this.roots);
  }

  public cloneState(): OnlineTreeCompressor {
    const copy = new OnlineTreeCompressor();
    copy.rowCounter = this.rowCounter;
    const nodeMap = new Map<string, CompressedTreeNode>();
    const cloneRec = (n: CompressedTreeNode): CompressedTreeNode => {
      const cloned: CompressedTreeNode = {
        ...n,
        flavorProjectiles: n.flavorProjectiles ? [...n.flavorProjectiles] : undefined,
        stepIndices: [...n.stepIndices],
        children: [],
      };
      nodeMap.set(cloned.rowId, cloned);
      cloned.children = n.children.map(cloneRec);
      return cloned;
    };
    copy.roots = this.roots.map(cloneRec);
    copy.stack = this.stack.map((f) => ({
      nodeId: f.nodeId,
      node: nodeMap.get(f.node.rowId) ?? f.node,
      parentNode: f.parentNode ? nodeMap.get(f.parentNode.rowId) ?? f.parentNode : null,
      wasMergedIntoPrev: f.wasMergedIntoPrev,
    }));
    return copy;
  }

  private nextRowId(): string {
    this.rowCounter += 1;
    return `r${this.rowCounter}`;
  }

  /**
   * If a live-merged leaf node unexpectedly spawns children, split one instance out
   * before attaching the child so earlier iterations stay intact.
   */
  private ensureUnmergedForChild(frame: OpenFrame): CompressedTreeNode {
    if (!frame.wasMergedIntoPrev || frame.node.repeatCount <= 1 || !frame.parentNode) {
      return frame.node;
    }
    const mergedNode = frame.node;
    mergedNode.repeatCount -= 1;
    const lastStep = mergedNode.stepIndices.pop() ?? 0;
    mergedNode.signature = computeSignature(mergedNode);

    const splitNode: CompressedTreeNode = {
      rowId: this.nextRowId(),
      parentRowId: frame.parentNode.rowId,
      actionId: mergedNode.actionId,
      castNumber: mergedNode.castNumber,
      edgeType: mergedNode.edgeType,
      timerFrames: mergedNode.timerFrames,
      recursionLevel: mergedNode.recursionLevel,
      recursionLimited: mergedNode.recursionLimited,
      iteration: mergedNode.iteration,
      iterationLimited: mergedNode.iterationLimited,
      flavorProjectiles: mergedNode.flavorProjectiles ? [...mergedNode.flavorProjectiles] : undefined,
      repeatCount: 1,
      stepIndices: [lastStep],
      signature: '',
      children: [],
    };
    splitNode.signature = computeSignature(splitNode);
    frame.parentNode.children.push(splitNode);
    frame.node = splitNode;
    frame.wasMergedIntoPrev = false;
    return splitNode;
  }

  public processEvent(ev: TraceEvent): string | undefined {
    const info = ev.info ?? {};

    if (ev.type === 'cast_start') {
      const castRoot: CompressedTreeNode = {
        rowId: `cast_${ev.castNumber}`,
        parentRowId: null,
        actionId: 'CAST_ROOT',
        castNumber: ev.castNumber,
        edgeType: 'root',
        repeatCount: 1,
        stepIndices: [ev.stepIndex],
        signature: `CAST_ROOT|${ev.castNumber}`,
        children: [],
      };
      this.roots.push(castRoot);
      this.stack = [
        {
          nodeId: castRoot.rowId,
          node: castRoot,
          parentNode: null,
          wasMergedIntoPrev: false,
        },
      ];
      return castRoot.rowId;
    }

    if (ev.type === 'action_start') {
      const parentFrame = this.stack[this.stack.length - 1];
      if (!parentFrame) return undefined;

      const parentNode = this.ensureUnmergedForChild(parentFrame);
      const actionId = String(info.actionId ?? '');
      const edgeType = String(info.edgeType ?? 'draw') as EdgeType;
      const timerFrames = typeof info.timerFrames === 'number' ? info.timerFrames : undefined;
      const nodeId = String(info.nodeId ?? '');
      const recursionLevel =
        info.isRecursive === true && typeof info.recursionLevel === 'number'
          ? info.recursionLevel
          : undefined;
      const isDivide =
        info.isDivide === true ||
        Object.prototype.hasOwnProperty.call(VANILLA_DIVIDE_LIMITS, actionId);
      const iteration =
        isDivide && typeof info.iteration === 'number' ? info.iteration : undefined;
      const iterationLimited =
        isDivide &&
        iteration !== undefined &&
        (info.iterationLimited === true ||
          (VANILLA_DIVIDE_LIMITS[actionId] !== undefined &&
            iteration >= VANILLA_DIVIDE_LIMITS[actionId]))
          ? true
          : undefined;

      const prevSibling = parentNode.children[parentNode.children.length - 1];
      const canLiveMergeLeaf =
        prevSibling !== undefined &&
        prevSibling.children.length === 0 &&
        prevSibling.actionId === actionId &&
        prevSibling.edgeType === edgeType &&
        prevSibling.timerFrames === timerFrames &&
        prevSibling.recursionLevel === recursionLevel &&
        !prevSibling.recursionLimited &&
        prevSibling.iteration === iteration &&
        Boolean(prevSibling.iterationLimited) === Boolean(iterationLimited);

      if (canLiveMergeLeaf) {
        prevSibling.repeatCount += 1;
        prevSibling.stepIndices.push(ev.stepIndex);
        this.stack.push({
          nodeId,
          node: prevSibling,
          parentNode,
          wasMergedIntoPrev: true,
        });
        return prevSibling.rowId;
      }

      const newNode: CompressedTreeNode = {
        rowId: this.nextRowId(),
        parentRowId: parentNode.rowId,
        actionId,
        castNumber: ev.castNumber,
        edgeType,
        timerFrames,
        recursionLevel,
        iteration,
        iterationLimited,
        repeatCount: 1,
        stepIndices: [ev.stepIndex],
        signature: '',
        children: [],
      };
      newNode.signature = computeSignature(newNode);
      parentNode.children.push(newNode);
      this.stack.push({
        nodeId,
        node: newNode,
        parentNode,
        wasMergedIntoPrev: false,
      });
      return newNode.rowId;
    }

    if (ev.type === 'recursion_limit') {
      const parentFrame = this.stack[this.stack.length - 1];
      if (!parentFrame) return undefined;
      const parentNode = this.ensureUnmergedForChild(parentFrame);
      const actionId = String(info.actionId ?? '');
      const edgeType = String(info.edgeType ?? 'copy') as EdgeType;
      const recursionLevel = typeof info.recursionLevel === 'number' ? info.recursionLevel : 3;

      const prevSibling = parentNode.children[parentNode.children.length - 1];
      if (
        prevSibling &&
        prevSibling.recursionLimited &&
        prevSibling.actionId === actionId &&
        prevSibling.edgeType === edgeType &&
        prevSibling.recursionLevel === recursionLevel &&
        prevSibling.children.length === 0
      ) {
        prevSibling.repeatCount += 1;
        prevSibling.stepIndices.push(ev.stepIndex);
        return prevSibling.rowId;
      }

      const limitNode: CompressedTreeNode = {
        rowId: this.nextRowId(),
        parentRowId: parentNode.rowId,
        actionId,
        castNumber: ev.castNumber,
        edgeType,
        recursionLevel,
        recursionLimited: true,
        repeatCount: 1,
        stepIndices: [ev.stepIndex],
        signature: '',
        children: [],
      };
      limitNode.signature = computeSignature(limitNode);
      parentNode.children.push(limitNode);
      return limitNode.rowId;
    }

    if (ev.type === 'action_end') {
      const frame = this.stack.pop();
      if (!frame) return undefined;

      const finished = frame.node;
      finished.signature = computeSignature(finished);

      // Fold completed non-leaf subtrees into immediately preceding sibling if identical
      if (!frame.wasMergedIntoPrev && frame.parentNode && frame.parentNode.children.length >= 2) {
        const siblings = frame.parentNode.children;
        const idx = siblings.indexOf(finished);
        if (idx > 0) {
          const prev = siblings[idx - 1];
          if (prev.signature === finished.signature) {
            prev.repeatCount += finished.repeatCount;
            mergeSubtreeStepIndices(prev, finished);
            siblings.splice(idx, 1);
            return prev.rowId;
          }
        }
      }
      return finished.rowId;
    }

    if (ev.type === 'cast_done') {
      const castRoot = this.roots[this.roots.length - 1];
      this.stack = [];
      return castRoot?.rowId;
    }

    const top = this.stack[this.stack.length - 1];
    return top?.node.rowId;
  }
}

export interface TreeTextFormatOptions {
  locale?: Locale;
  translations?: TranslationStore;
  catalogMap?: Map<string, SpellDefinition>;
  truncated?: boolean;
  showIds?: boolean;
  detailed?: boolean;
}

export function formatCompressedTreeText(
  roots: CompressedTreeNode[],
  options: TreeTextFormatOptions = {},
): string {
  const locale = options.locale ?? 'en';
  const lines: string[] = [];

  const getLabel = (actionId: string): string => {
    const def = options.catalogMap?.get(actionId);
    if (def) {
      return locale === 'zh-cn' ? def.nameZh : def.nameEn;
    }
    if (options.translations) {
      return options.translations.resolveSpellName(actionId, '', locale);
    }
    return actionId;
  };

  const formatBadge = (node: CompressedTreeNode): string => {
    const parts: string[] = [];
    if (node.edgeType === 'always_cast') {
      parts.push(locale === 'zh-cn' ? '[始终施放]' : '[Always Cast]');
    } else if (node.edgeType === 'trigger') {
      parts.push(locale === 'zh-cn' ? '[触发]' : '[Trigger]');
    } else if (node.edgeType === 'timer') {
      parts.push(
        locale === 'zh-cn'
          ? `[定时 ${node.timerFrames ?? 0}f]`
          : `[Timer ${node.timerFrames ?? 0}f]`,
      );
    } else if (node.edgeType === 'death_trigger') {
      parts.push(locale === 'zh-cn' ? '[失效触发]' : '[Death Trigger]');
    } else if (node.edgeType === 'divide') {
      parts.push(locale === 'zh-cn' ? '[分裂]' : '[Divide]');
    } else if (node.edgeType === 'copy') {
      parts.push(locale === 'zh-cn' ? '[复制]' : '[ACT]');
    }
    return parts.length > 0 ? `${parts.join(' ')} ` : '';
  };

  const walk = (node: CompressedTreeNode, prefix: string, isLast: boolean) => {
    const branch = isLast ? '└── ' : '├── ';
    const recLevel = node.recursionLevel ?? (node.recursionLimited ? 3 : undefined);
    const recSuffix =
      recLevel !== undefined && (options.detailed || node.recursionLimited)
        ? ` [r: ${recLevel}]`
        : '';
    const iterSuffix =
      node.iteration !== undefined && (options.detailed || node.iterationLimited)
        ? ` [i: ${node.iteration}]`
        : '';
    const repeatSuffix = node.repeatCount > 1 ? ` × ${node.repeatCount}` : '';
    const idSuffix = options.showIds ? ` [${node.rowId}]` : '';
    const label = `${formatBadge(node)}${getLabel(node.actionId)}${recSuffix}${iterSuffix}${repeatSuffix}${idSuffix}`;
    lines.push(`${prefix}${branch}${label}`);

    const childPrefix = prefix + (isLast ? '    ' : '│   ');
    for (let i = 0; i < node.children.length; i++) {
      walk(node.children[i], childPrefix, i === node.children.length - 1);
    }
  };

  for (const root of roots) {
    const baseHeader =
      locale === 'zh-cn' ? `施法轮次 @${root.castNumber}` : `Cast @${root.castNumber}`;
    const castHeader = options.showIds ? `${baseHeader} [${root.rowId}]` : baseHeader;
    lines.push(castHeader);
    for (let i = 0; i < root.children.length; i++) {
      walk(root.children[i], '', i === root.children.length - 1);
    }
  }

  if (options.truncated) {
    lines.push(
      locale === 'zh-cn'
        ? '... (已达到最大步数上限，评估树已截断)'
        : '... (Max step limit reached, evaluation tree truncated)',
    );
  }

  return lines.join('\n');
}

const EDGE_ALIAS_MAP: Record<string, EdgeType> = {
  DRAW: 'draw',
  TRG: 'trigger',
  TRIGGER: 'trigger',
  TMR: 'timer',
  TIMER: 'timer',
  DTH: 'death_trigger',
  DEATH: 'death_trigger',
  DEATH_TRIGGER: 'death_trigger',
  DIV: 'divide',
  DIVIDE: 'divide',
  ACT: 'copy',
  ACTION: 'copy',
  CPY: 'copy',
  COPY: 'copy',
  AC: 'always_cast',
  ALWAYS_CAST: 'always_cast',
  ROOT: 'root',
};

type ParsedPathSegment =
  | { kind: 'globstar' }
  | { kind: 'cast'; castNumber: number | null }
  | { kind: 'node'; edgeType?: EdgeType; actionUpper: string; nth?: number };

interface PathStepEntry {
  node: CompressedTreeNode;
  siblings: CompressedTreeNode[];
}

function findExactRowIdPreorder(roots: CompressedTreeNode[], rowId: string): string | null {
  for (const root of roots) {
    if (root.rowId === rowId) return root.rowId;
    const found = findExactRowIdPreorder(root.children, rowId);
    if (found !== null) return found;
  }
  return null;
}

function parsePathSegment(rawSeg: string): ParsedPathSegment | null {
  if (rawSeg === '**') {
    return { kind: 'globstar' };
  }
  if (rawSeg.startsWith('@')) {
    const rest = rawSeg.slice(1).trim();
    if (rest === '*') {
      return { kind: 'cast', castNumber: null };
    }
    const castNum = Number(rest);
    if (Number.isInteger(castNum) && castNum > 0) {
      return { kind: 'cast', castNumber: castNum };
    }
    return null;
  }

  let body = rawSeg;
  let nth: number | undefined;
  const idxMatch = body.match(/^(.*)\[(\d+)\]$/);
  if (idxMatch) {
    body = idxMatch[1];
    nth = Number(idxMatch[2]);
    if (!Number.isInteger(nth) || nth < 1) return null;
  }

  let edgeType: EdgeType | undefined;
  const colonIdx = body.indexOf(':');
  if (colonIdx >= 0) {
    const edgeKey = body.slice(0, colonIdx).trim().toUpperCase();
    const mapped = EDGE_ALIAS_MAP[edgeKey];
    if (!mapped) return null;
    edgeType = mapped;
    body = body.slice(colonIdx + 1);
  }

  const actionUpper = body.trim().toUpperCase();
  if (!actionUpper) return null;

  return { kind: 'node', edgeType, actionUpper, nth };
}

function matchesBasicNodeSegment(
  node: CompressedTreeNode,
  seg: Extract<ParsedPathSegment, { kind: 'node' }>,
): boolean {
  if (seg.edgeType !== undefined && node.edgeType !== seg.edgeType) {
    return false;
  }
  if (seg.actionUpper !== '*' && node.actionId.toUpperCase() !== seg.actionUpper) {
    return false;
  }
  return true;
}

function matchesSegmentAtEntry(entry: PathStepEntry, seg: ParsedPathSegment): boolean {
  if (seg.kind === 'globstar') return false;
  if (seg.kind === 'cast') {
    if (entry.node.edgeType !== 'root') return false;
    return seg.castNumber === null || entry.node.castNumber === seg.castNumber;
  }
  if (!matchesBasicNodeSegment(entry.node, seg)) {
    return false;
  }
  if (seg.nth !== undefined) {
    let ordinal = 0;
    for (const sib of entry.siblings) {
      if (matchesBasicNodeSegment(sib, seg)) {
        ordinal += 1;
        if (sib === entry.node) {
          return ordinal === seg.nth;
        }
      }
    }
    return false;
  }
  return true;
}

function matchPathToSegments(path: PathStepEntry[], segments: ParsedPathSegment[]): boolean {
  const m = path.length;
  const n = segments.length;
  const memo = new Map<number, boolean>();

  const dp = (pi: number, si: number): boolean => {
    const key = pi * (n + 1) + si;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;

    let res = false;
    if (pi === m && si === n) {
      res = true;
    } else if (si < n && segments[si].kind === 'globstar') {
      res = dp(pi, si + 1) || (pi < m && dp(pi + 1, si));
    } else if (pi < m && si < n) {
      res = matchesSegmentAtEntry(path[pi], segments[si]) && dp(pi + 1, si + 1);
    }

    memo.set(key, res);
    return res;
  };

  return dp(0, 0);
}

/**
 * Resolves a manual EvalTree node target via exact rowId (Option A) or semantic path selector (Option B).
 * Returns null for null/empty targets or if no node matches.
 */
export function resolveTreeNodeTarget(
  roots: CompressedTreeNode[],
  target: TreeNodeTarget,
): string | null {
  if (target === null) return null;
  const raw = target.trim();
  if (!raw) return null;

  // Option A: Exact rowId match (e.g. 'r12', 'cast_1')
  const exactMatch = findExactRowIdPreorder(roots, raw);
  if (exactMatch !== null) {
    return exactMatch;
  }

  // Option B: Semantic path selector with optional trailing '#N' (1-based overall DFS ordinal)
  let pathExpr = raw;
  let globalNth = 1;
  const globalMatch = pathExpr.match(/^(.*)#(\d+)$/);
  if (globalMatch) {
    pathExpr = globalMatch[1].trim();
    globalNth = Number(globalMatch[2]);
    if (!Number.isInteger(globalNth) || globalNth < 1 || !pathExpr) {
      return null;
    }
  }

  const rawSegments = pathExpr
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (rawSegments.length === 0) return null;

  const parsedSegments: ParsedPathSegment[] = [];
  for (const s of rawSegments) {
    const parsed = parsePathSegment(s);
    if (!parsed) return null;
    parsedSegments.push(parsed);
  }

  const firstSeg = parsedSegments[0];
  if (firstSeg.kind !== 'globstar' && firstSeg.kind !== 'cast') {
    if (parsedSegments.length === 1) {
      parsedSegments.unshift({ kind: 'globstar' });
    } else {
      parsedSegments.unshift({ kind: 'cast', castNumber: null });
    }
  }

  const matches: string[] = [];
  const visit = (nodes: CompressedTreeNode[], prefix: PathStepEntry[]) => {
    for (const node of nodes) {
      const nextPath: PathStepEntry[] = [...prefix, { node, siblings: nodes }];
      if (matchPathToSegments(nextPath, parsedSegments)) {
        matches.push(node.rowId);
      }
      if (node.children.length > 0) {
        visit(node.children, nextPath);
      }
    }
  };
  visit(roots, []);

  return matches[globalNth - 1] ?? null;
}

export function findTreeNodeByRowId(
  roots: CompressedTreeNode[],
  rowId: string,
): CompressedTreeNode | null {
  for (const root of roots) {
    if (root.rowId === rowId) return root;
    const found = findTreeNodeByRowId(root.children, rowId);
    if (found) return found;
  }
  return null;
}

export interface ResolvedSpotlightTarget {
  resolvedRowId: string;
  mode: SpotlightMode;
}

/**
 * Resolves user-configured EvalTree spotlight targets onto the action_start step indices
 * that should trigger Spotlight mode during compilation.
 */
export function resolveSpotlightActionSteps(
  roots: CompressedTreeNode[],
  specs?: SpotlightNodeSpec[],
): Map<number, ResolvedSpotlightTarget> {
  const stepMap = new Map<number, ResolvedSpotlightTarget>();
  if (!specs || specs.length === 0 || roots.length === 0) {
    return stepMap;
  }

  for (const spec of specs) {
    const target = typeof spec === 'string' ? spec : spec.target;
    const mode: SpotlightMode = typeof spec === 'string' ? 'once' : (spec.mode ?? 'once');
    const resolvedRowId = resolveTreeNodeTarget(roots, target);
    if (!resolvedRowId) continue;

    const node = findTreeNodeByRowId(roots, resolvedRowId);
    if (!node || node.edgeType === 'root' || node.stepIndices.length === 0) continue;

    if (mode === 'all') {
      for (const stepIdx of node.stepIndices) {
        stepMap.set(stepIdx, { resolvedRowId, mode });
      }
    } else {
      const existing = stepMap.get(node.stepIndices[0]);
      if (!existing) {
        stepMap.set(node.stepIndices[0], { resolvedRowId, mode });
      }
    }
  }

  return stepMap;
}
