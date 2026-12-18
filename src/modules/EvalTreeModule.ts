import { applyEasing, lerp } from '../engine/easing.js';
import type { TranslationStore } from '../assets/translations.js';
import type {
  CompressedTreeNode,
  EdgeType,
  EvalTreeScrollAnchor,
  LayoutRect,
  Locale,
  MaeCanvasContext,
  RenderConfig,
  SpellDefinition,
  SpriteLoader,
  StepFrameSample,
} from '../types/index.js';
import {
  DEFAULT_THEME,
  drawCrispPixelIcon,
  drawModulePanel,
  drawSharpRect,
  drawSpotlightTargetIcon,
  getFont,
  getMonoFont,
  localizeLabel,
  resolveTheme,
} from './drawUtils.js';

export interface FlatTreeRow {
  rowId: string;
  node: CompressedTreeNode;
  depth: number;
  isCastHeader: boolean;
  isLastSibling: boolean;
  ancestorHasNext: boolean[];
}

export function flattenCompressedTreeRows(roots: CompressedTreeNode[]): FlatTreeRow[] {
  const rows: FlatTreeRow[] = [];

  const walk = (
    node: CompressedTreeNode,
    depth: number,
    isLastSibling: boolean,
    ancestorHasNext: boolean[],
  ) => {
    rows.push({
      rowId: node.rowId,
      node,
      depth,
      isCastHeader: false,
      isLastSibling,
      ancestorHasNext,
    });
    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i];
      walk(child, depth + 1, i === node.children.length - 1, [...ancestorHasNext, !isLastSibling]);
    }
  };

  for (const root of roots) {
    rows.push({
      rowId: root.rowId,
      node: root,
      depth: 0,
      isCastHeader: true,
      isLastSibling: true,
      ancestorHasNext: [],
    });
    for (let i = 0; i < root.children.length; i++) {
      walk(root.children[i], 1, i === root.children.length - 1, []);
    }
  }

  return rows;
}

export interface EvalTreeFoldTransition {
  removedStart: number;
  removedEnd: number;
  removedCount: number;
  targetRowId: string | null;
}

/**
 * Detects a contiguous subtree fold from preRows into postRows and identifies the preceding
 * sibling row whose repeatCount increased.
 */
export function detectEvalTreeFoldTransition(
  preRows: FlatTreeRow[],
  postRows: FlatTreeRow[],
): EvalTreeFoldTransition | null {
  if (preRows.length === 0 || postRows.length >= preRows.length) return null;

  const postById = new Map<string, FlatTreeRow>();
  for (const r of postRows) {
    postById.set(r.rowId, r);
  }

  const removedIndices: number[] = [];
  for (let i = 0; i < preRows.length; i++) {
    if (!postById.has(preRows[i].rowId)) {
      removedIndices.push(i);
    }
  }
  if (removedIndices.length === 0) return null;

  const removedStart = removedIndices[0];
  const removedEnd = removedIndices[removedIndices.length - 1];
  if (removedEnd - removedStart + 1 !== removedIndices.length) {
    return null;
  }

  let targetRowId: string | null = null;
  for (let i = removedStart - 1; i >= 0; i--) {
    const preRow = preRows[i];
    const postRow = postById.get(preRow.rowId);
    if (postRow && postRow.node.repeatCount > preRow.node.repeatCount) {
      targetRowId = preRow.rowId;
      break;
    }
  }

  return {
    removedStart,
    removedEnd,
    removedCount: removedEnd - removedStart + 1,
    targetRowId,
  };
}

/**
 * Computes scrollY for either centering a manually focused node ('center')
 * or minimally revealing a newly added node without shrinking upward on subtree folds ('reveal').
 */
export function computeEvalTreeAnchorScrollY(
  rows: FlatTreeRow[],
  anchor: EvalTreeScrollAnchor | null,
  viewportHeight: number,
  rowHeight: number,
): number {
  if (rows.length === 0 || !anchor) return 0;

  const chain: EvalTreeScrollAnchor[] = [];
  let cur: EvalTreeScrollAnchor | null | undefined = anchor;
  while (cur) {
    chain.push(cur);
    cur = cur.prev;
  }
  chain.reverse();

  let scrollY = 0;
  for (const a of chain) {
    const idx =
      a.rowIndex !== undefined ? a.rowIndex : rows.findIndex((r) => r.rowId === a.rowId);
    if (idx < 0) continue;

    if (a.mode === 'center') {
      const effectiveRows = a.lockedRowCount ?? rows.length;
      const maxScroll = Math.max(0, effectiveRows * rowHeight - viewportHeight);
      if (maxScroll === 0) {
        scrollY = 0;
      } else {
        const rowCenterY = idx * rowHeight + rowHeight / 2;
        const targetScroll = rowCenterY - viewportHeight / 2;
        scrollY = Math.max(0, Math.min(targetScroll, maxScroll));
      }
      continue;
    }

    const rowTop = idx * rowHeight;
    const rowBottom = (idx + 1) * rowHeight;
    if (rowBottom > scrollY + viewportHeight) {
      scrollY = Math.max(0, rowBottom - viewportHeight);
    } else if (rowTop < scrollY) {
      scrollY = Math.max(0, rowTop);
    }
  }

  return scrollY;
}

/**
 * Computes scrollY so that activeRowId stays vertically centered in the EvalTree viewport.
 */
export function computeEvalTreeScrollY(
  rows: FlatTreeRow[],
  activeRowId: string | null,
  viewportHeight: number,
  rowHeight: number,
): number {
  if (rows.length === 0) return 0;
  const totalHeight = rows.length * rowHeight;
  const maxScroll = Math.max(0, totalHeight - viewportHeight);
  if (maxScroll === 0 || !activeRowId) return 0;

  const idx = rows.findIndex((r) => r.rowId === activeRowId);
  if (idx < 0) return 0;

  const rowCenterY = idx * rowHeight + rowHeight / 2;
  const targetScroll = rowCenterY - viewportHeight / 2;
  return Math.max(0, Math.min(targetScroll, maxScroll));
}

function getEdgeColor(edgeType: EdgeType, config: Pick<RenderConfig, 'theme'>): string {
  const theme = resolveTheme(config);
  switch (edgeType) {
    case 'trigger':
      return theme.accentTrigger;
    case 'timer':
      return theme.accentTimer;
    case 'death_trigger':
      return theme.accentDeathTrigger;
    case 'copy':
      return theme.accentCopy;
    case 'divide':
      return theme.accentDivide;
    case 'always_cast':
      return theme.accentAlwaysCast;
    default:
      return theme.accentDraw;
  }
}

function getEdgeBadgeLabel(node: CompressedTreeNode, locale: Locale): string | null {
  if (node.edgeType === 'always_cast') return locale === 'zh-cn' ? '始终' : 'AC';
  if (node.edgeType === 'trigger') return locale === 'zh-cn' ? '触发' : 'TRG';
  if (node.edgeType === 'timer') return locale === 'zh-cn' ? `定时${node.timerFrames ?? 0}f` : `TMR ${node.timerFrames ?? 0}f`;
  if (node.edgeType === 'death_trigger') return locale === 'zh-cn' ? '失效' : 'DTH';
  if (node.edgeType === 'divide') return locale === 'zh-cn' ? '分裂' : 'DIV';
  if (node.edgeType === 'copy') return locale === 'zh-cn' ? '复制' : 'ACT';
  return null;
}

function resolveRowSpellInfo(
  actionId: string,
  locale: Locale,
  catalogMap?: Map<string, SpellDefinition>,
  translations?: TranslationStore,
  fallbackSprites?: ReadonlyMap<string, string>,
): { label: string; sprite: string } {
  const def = catalogMap?.get(actionId);
  if (def) {
    return {
      label: locale === 'zh-cn' ? def.nameZh : def.nameEn,
      sprite: def.sprite,
    };
  }
  const label = translations ? translations.resolveSpellName(actionId, '', locale) : actionId;
  return {
    label,
    sprite:
      fallbackSprites?.get(actionId) ||
      `data/ui_gfx/gun_actions/${actionId.toLowerCase()}.png`,
  };
}

function buildStateSpriteMap(sample: StepFrameSample): Map<string, string> {
  const map = new Map<string, string>();
  for (const st of [sample.postState, sample.preState]) {
    for (const card of [...st.deck, ...st.hand, ...st.discarded, ...st.alwaysCasts]) {
      if (card.actionId && card.sprite && !map.has(card.actionId)) {
        map.set(card.actionId, card.sprite);
      }
    }
  }
  return map;
}

function drawTreeRowsList(
  ctx: MaeCanvasContext,
  rows: FlatTreeRow[],
  startX: number,
  startY: number,
  viewportW: number,
  rowHeight: number,
  scrollY: number,
  visibleH: number,
  activeRowId: string | null,
  config: Pick<RenderConfig, 'locale' | 'fontFamily' | 'monoFontFamily' | 'theme'>,
  sprites?: SpriteLoader,
  catalogMap?: Map<string, SpellDefinition>,
  translations?: TranslationStore,
  transparentBackdrop = false,
  detailed = false,
  rowOptions?: {
    rowIndexOffset?: number;
    yOffset?: number;
    clipMinY?: number;
    clipMaxY?: number;
    spotlightRowIds?: ReadonlySet<string>;
    fallbackSprites?: ReadonlyMap<string, string>;
  },
): void {
  const theme = resolveTheme(config);
  const indentW = 20;
  // Strict integer multiple of Noita's 16x16 spell icon
  const iconScale = rowHeight >= 38 ? 2 : 1;
  const iconSize = 16 * iconScale;
  const rowIndexOffset = rowOptions?.rowIndexOffset ?? 0;
  const yOffset = rowOptions?.yOffset ?? 0;
  const clipMinY = rowOptions?.clipMinY ?? startY;
  const clipMaxY = rowOptions?.clipMaxY ?? startY + visibleH;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const y = startY + (rowIndexOffset + i) * rowHeight - scrollY + yOffset;
    if (y + rowHeight < clipMinY || y > clipMaxY) continue;

    const isActive = row.rowId === activeRowId;

    if (row.isCastHeader) {
      drawSharpRect(ctx, startX + 2, y + 2, viewportW - 4, rowHeight - 4);
      ctx.fillStyle = isActive ? 'rgba(45, 212, 191, 0.25)' : '#1e293b';
      ctx.fill();

      ctx.fillStyle = theme.textPrimary;
      ctx.font = getFont(12, config, 'bold');
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const castPrefix = config.locale === 'zh-cn' ? '施法轮次' : 'CAST';
      ctx.fillText(castPrefix, startX + 10, y + rowHeight / 2);
      const pw = ctx.measureText(castPrefix).width;

      ctx.font = getMonoFont(12, config, 'bold');
      ctx.fillStyle = theme.accentAlwaysCast;
      ctx.fillText(`@${row.node.castNumber}`, startX + 16 + pw, y + rowHeight / 2);
      continue;
    }

    const edgeColor = getEdgeColor(row.node.edgeType, config);

    if (isActive) {
      drawSharpRect(ctx, startX + 2, y + 1.5, viewportW - 4, rowHeight - 3);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.24)';
      ctx.fill();
    }

    // Vertical guide lines for ancestors
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1.25;
    for (let d = 1; d < row.depth; d++) {
      if (row.ancestorHasNext[d - 1]) {
        const gx = startX + 10 + (d - 1) * indentW + indentW / 2;
        ctx.beginPath();
        ctx.moveTo(gx, y);
        ctx.lineTo(gx, y + rowHeight);
        ctx.stroke();
      }
    }

    // Connector elbow
    const elbowX = startX + 10 + Math.max(0, row.depth - 1) * indentW + indentW / 2;
    const midY = y + rowHeight / 2;
    ctx.beginPath();
    ctx.moveTo(elbowX, y);
    ctx.lineTo(elbowX, row.isLastSibling ? midY : y + rowHeight);
    ctx.moveTo(elbowX, midY);
    ctx.lineTo(elbowX + indentW * 0.55, midY);
    ctx.strokeStyle = edgeColor;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    let cursorX = elbowX + indentW * 0.7;

    const badgeH = Math.max(12, rowHeight - 12);
    const badgeY = Math.round(y + (rowHeight - badgeH) / 2);

    // Sharp edge badge in Ubuntu Mono
    const badge = getEdgeBadgeLabel(row.node, config.locale);
    if (badge) {
      ctx.font = getMonoFont(10, config, 'bold');
      const bw = Math.max(26, ctx.measureText(badge).width + 8);
      drawSharpRect(ctx, cursorX, badgeY, bw, badgeH);
      ctx.fillStyle = '#162033';
      ctx.fill();
      ctx.fillStyle = edgeColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badge, cursorX + bw / 2, midY);
      cursorX += bw + 6;
    }

    // Sharp white-background, black-symbol ⊙ badge for Spotlight-configured nodes (animation only)
    if (rowOptions?.spotlightRowIds?.has(row.rowId)) {
      const sw = badgeH;
      drawSharpRect(ctx, cursorX, badgeY, sw, badgeH);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      drawSpotlightTargetIcon(ctx, cursorX + sw / 2, midY, 3.5, '#080a0f');
      cursorX += sw + 6;
    }

    // Dim row starting from spell icon when recursion limit is exceeded
    ctx.save();
    if (row.node.recursionLimited) {
      ctx.globalAlpha *= 0.5;
    }

    // Crisp integer-scaled pixel spell icon
    const info = resolveRowSpellInfo(
      row.node.actionId,
      config.locale,
      catalogMap,
      translations,
      rowOptions?.fallbackSprites,
    );
    const iconX = Math.round(cursorX);
    const iconY = Math.round(y + (rowHeight - iconSize) / 2);
    drawCrispPixelIcon(
      ctx,
      sprites,
      info.sprite,
      iconX,
      iconY,
      iconSize,
      edgeColor,
      row.node.actionId,
      config,
    );
    cursorX = iconX + iconSize + 7;

    // Spell name in HarmonyOS Sans Medium (or Bold when active)
    ctx.font = getFont(12, config, isActive ? 'bold' : 'medium');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    if (transparentBackdrop) {
      ctx.fillStyle = 'rgba(8, 10, 15, 0.95)';
      ctx.fillText(info.label, cursorX + 1, midY + 1);
    }
    ctx.fillStyle = theme.textPrimary;
    ctx.fillText(info.label, cursorX, midY);
    cursorX += ctx.measureText(info.label).width + 8;

    const drawPill = (text: string, bg: string, fg: string) => {
      ctx.font = getMonoFont(12, config, 'bold');
      const pw = ctx.measureText(text).width + 12;
      drawSharpRect(ctx, cursorX, y + 3.5, pw, rowHeight - 7);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.fillStyle = fg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, cursorX + pw / 2, midY);
      cursorX += pw + 6;
    };

    // Recursion depth badge (r: N): hidden unless detailed, exceeded, or focused
    const recLevel = row.node.recursionLevel ?? (row.node.recursionLimited ? 3 : undefined);
    if (recLevel !== undefined && (detailed || row.node.recursionLimited === true || isActive)) {
      if (row.node.recursionLimited) {
        drawPill(`r: ${recLevel}`, '#351418', theme.accentDanger);
      } else {
        drawPill(`r: ${recLevel}`, '#0f291e', theme.accentDraw);
      }
    }

    // Divide iteration depth badge (i: M): hidden unless detailed, exceeded, or focused
    if (row.node.iteration !== undefined && (detailed || row.node.iterationLimited === true || isActive)) {
      if (row.node.iterationLimited) {
        drawPill(`i: ${row.node.iteration}`, '#351418', theme.accentDanger);
      } else {
        drawPill(`i: ${row.node.iteration}`, '#102536', '#7dd3fc');
      }
    }

    // Compressed repeat count badge (× N) in sharp rect + Ubuntu Mono
    if (row.node.repeatCount > 1) {
      drawPill(`× ${row.node.repeatCount}`, '#2a2410', theme.accentDivide);
    }

    ctx.restore();
  }
}

export function renderEvalTreeModule(
  ctx: MaeCanvasContext,
  rect: LayoutRect,
  sample: StepFrameSample,
  config: RenderConfig,
  sprites?: SpriteLoader,
  catalogMap?: Map<string, SpellDefinition>,
  translations?: TranslationStore,
): void {
  const title = localizeLabel(config.locale, '法术评估树 (压缩)', 'Evaluation Tree (Compressed)');
  const inner = drawModulePanel(ctx, rect, title, config, '#38bdf8');
  const rowHeight = 26;

  const preRows = flattenCompressedTreeRows(sample.preState.compressedTrees);
  const postRows = flattenCompressedTreeRows(sample.postState.compressedTrees);

  const preAnchor: EvalTreeScrollAnchor | null =
    sample.preState.evalTreeScrollAnchor ??
    (sample.preState.activeTreeRowId
      ? { rowId: sample.preState.activeTreeRowId, mode: 'reveal' }
      : null);
  const postAnchor: EvalTreeScrollAnchor | null =
    sample.postState.evalTreeScrollAnchor ??
    (sample.postState.activeTreeRowId
      ? { rowId: sample.postState.activeTreeRowId, mode: 'reveal' }
      : null);

  const preScrollY = computeEvalTreeAnchorScrollY(preRows, preAnchor, inner.height, rowHeight);
  const postScrollY = computeEvalTreeAnchorScrollY(postRows, postAnchor, inner.height, rowHeight);
  const t = sample.completed ? 1 : applyEasing(sample.progress, sample.easing);
  const renderScrollY = lerp(preScrollY, postScrollY, t);

  const activeRows = postRows.length > 0 ? postRows : preRows;
  const activeRowId = sample.postState.activeTreeRowId;
  const spotlightRowSet = new Set<string>([
    ...(sample.preState.spotlightRowIds ?? []),
    ...(sample.postState.spotlightRowIds ?? []),
  ]);
  const fallbackSprites = buildStateSpriteMap(sample);
  const fold =
    !sample.completed && sample.progress < 1
      ? detectEvalTreeFoldTransition(preRows, postRows)
      : null;

  ctx.save();
  ctx.beginPath();
  ctx.rect(inner.x, inner.y, inner.width, inner.height);
  ctx.clip();

  if (fold !== null) {
    const foldT = applyEasing(sample.progress, 'easeInOutCubic');
    const collapseH = fold.removedCount * rowHeight;
    const anchorY = inner.y + fold.removedStart * rowHeight - renderScrollY;
    const remainingH = collapseH * (1 - foldT);

    // Band 1: Prefix rows before the folded subtree (update target repeatCount at midpoint)
    const prefixRows = preRows.slice(0, fold.removedStart);
    if (fold.targetRowId && foldT >= 0.5) {
      const updatedTarget = postRows.find((r) => r.rowId === fold.targetRowId);
      if (updatedTarget) {
        const targetIdx = prefixRows.findIndex((r) => r.rowId === fold.targetRowId);
        if (targetIdx >= 0) {
          prefixRows[targetIdx] = { ...prefixRows[targetIdx], node: updatedTarget.node };
        }
      }
    }
    if (prefixRows.length > 0) {
      drawTreeRowsList(
        ctx,
        prefixRows,
        inner.x,
        inner.y,
        inner.width,
        rowHeight,
        renderScrollY,
        inner.height,
        activeRowId,
        config,
        sprites,
        catalogMap,
        translations,
        false,
        false,
        { rowIndexOffset: 0, yOffset: 0, spotlightRowIds: spotlightRowSet, fallbackSprites },
      );
    }

    // Band 2: Collapsing duplicate rows tucking upward and fading inside shrinking clip rect
    if (remainingH > 0.5) {
      const clipTop = Math.max(inner.y, anchorY);
      const clipBottom = Math.min(inner.y + inner.height, anchorY + remainingH);
      if (clipBottom > clipTop) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(inner.x, clipTop, inner.width, clipBottom - clipTop);
        ctx.clip();
        ctx.globalAlpha = Math.max(0, 1 - foldT);
        drawTreeRowsList(
          ctx,
          preRows.slice(fold.removedStart, fold.removedEnd + 1),
          inner.x,
          inner.y,
          inner.width,
          rowHeight,
          renderScrollY,
          inner.height,
          activeRowId,
          config,
          sprites,
          catalogMap,
          translations,
          false,
          false,
          {
            rowIndexOffset: fold.removedStart,
            yOffset: -collapseH * foldT,
            clipMinY: clipTop,
            clipMaxY: clipBottom,
            spotlightRowIds: spotlightRowSet,
            fallbackSprites,
          },
        );
        ctx.restore();
      }
    }

    // Band 3: Any suffix rows below the folded slice smoothly close the vertical gap
    const suffixRows = postRows.slice(fold.removedStart);
    if (suffixRows.length > 0) {
      drawTreeRowsList(
        ctx,
        suffixRows,
        inner.x,
        inner.y,
        inner.width,
        rowHeight,
        renderScrollY,
        inner.height,
        activeRowId,
        config,
        sprites,
        catalogMap,
        translations,
        false,
        false,
        {
          rowIndexOffset: fold.removedStart,
          yOffset: collapseH * (1 - foldT),
          spotlightRowIds: spotlightRowSet,
          fallbackSprites,
        },
      );
    }
  } else if (activeRows.length > 0) {
    drawTreeRowsList(
      ctx,
      activeRows,
      inner.x,
      inner.y,
      inner.width,
      rowHeight,
      renderScrollY,
      inner.height,
      activeRowId,
      config,
      sprites,
      catalogMap,
      translations,
      false,
      false,
      { spotlightRowIds: spotlightRowSet, fallbackSprites },
    );
  }

  // Sticky Scroll overlay: keep only the active focused node pinned at top if scrolled above viewport
  if (activeRowId) {
    const focusIdx = activeRows.findIndex((r) => r.rowId === activeRowId);
    if (focusIdx >= 0) {
      const naturalY = inner.y + focusIdx * rowHeight - renderScrollY;
      if (naturalY < inner.y) {
        ctx.fillStyle = '#0e131f';
        ctx.fillRect(Math.round(inner.x), Math.round(inner.y), Math.round(inner.width), rowHeight);
        drawTreeRowsList(
          ctx,
          [activeRows[focusIdx]],
          inner.x,
          inner.y,
          inner.width,
          rowHeight,
          0,
          rowHeight,
          activeRowId,
          config,
          sprites,
          catalogMap,
          translations,
          false,
          false,
          {
            rowIndexOffset: 0,
            yOffset: 0,
            clipMinY: inner.y,
            clipMaxY: inner.y + rowHeight,
            spotlightRowIds: spotlightRowSet,
            fallbackSprites,
          },
        );
        ctx.fillStyle = 'rgba(148, 163, 184, 0.38)';
        ctx.fillRect(Math.round(inner.x), Math.round(inner.y + rowHeight - 1), Math.round(inner.width), 1);
      }
    }
  }

  ctx.restore();
}

export interface FullTreeRenderOptions {
  locale?: Locale;
  background?: string;
  fontFamily?: string;
  monoFontFamily?: string;
  theme?: Partial<RenderConfig['theme']>;
  truncated?: boolean;
  detailed?: boolean;
  activeRowId?: string | null;
  sprites?: SpriteLoader;
  catalogMap?: Map<string, SpellDefinition>;
  translations?: TranslationStore;
}

export function measureCompressedTreeCanvas(
  trees: CompressedTreeNode[],
  options: FullTreeRenderOptions = {},
): { width: number; height: number; rowHeight: number; rows: FlatTreeRow[] } {
  const rows = flattenCompressedTreeRows(trees);
  const rowHeight = 28;
  const pad = 20;
  let maxDepth = 1;
  for (const r of rows) {
    if (r.depth > maxDepth) maxDepth = r.depth;
  }
  const width = Math.max(480, pad * 2 + maxDepth * 22 + 400);
  const footerH = options.truncated ? 34 : 0;
  const height = Math.max(120, pad * 2 + Math.max(1, rows.length) * rowHeight + footerH);
  return { width, height, rowHeight, rows };
}

/**
 * Renders the full compressed evaluation tree without truncation/clipping
 * for PNG export (transparent or custom background color).
 */
export function renderFullCompressedTree(
  ctx: MaeCanvasContext,
  trees: CompressedTreeNode[],
  options: FullTreeRenderOptions = {},
): { width: number; height: number } {
  const locale = options.locale ?? 'en';
  const background = options.background ?? 'transparent';
  const metrics = measureCompressedTreeCanvas(trees, options);
  const renderCfg: Pick<RenderConfig, 'locale' | 'fontFamily' | 'monoFontFamily' | 'theme'> = {
    locale,
    fontFamily: options.fontFamily,
    monoFontFamily: options.monoFontFamily,
    theme: { ...DEFAULT_THEME, ...(options.theme ?? {}) },
  };

  ctx.save();
  if (background === 'transparent') {
    ctx.clearRect(0, 0, metrics.width, metrics.height);
  } else {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, metrics.width, metrics.height);
  }

  drawTreeRowsList(
    ctx,
    metrics.rows,
    16,
    16,
    metrics.width - 32,
    metrics.rowHeight,
    0,
    metrics.height,
    options.activeRowId ?? null,
    renderCfg,
    options.sprites,
    options.catalogMap,
    options.translations,
    background === 'transparent',
    Boolean(options.detailed),
  );

  if (options.truncated) {
    ctx.fillStyle = DEFAULT_THEME.accentWarning;
    ctx.font = getFont(12, renderCfg, 'bold');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const note =
      locale === 'zh-cn'
        ? '... 已达到最大步数上限，评估树已截断'
        : '... Max step limit reached, evaluation tree truncated';
    ctx.fillText(note, 20, metrics.height - 22);
  }
  ctx.restore();

  return { width: metrics.width, height: metrics.height };
}
