import { applyEasing, lerp } from '../engine/easing.js';
import type { TranslationStore } from '../assets/translations.js';
import type {
  CompressedTreeNode,
  EdgeType,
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

export interface EvalTreeStickyLayout {
  ancestorRows: FlatTreeRow[];
  stickyHeight: number;
  pinnedScrollY: number;
  bodyTop: number;
  bodyHeight: number;
  bodyScrollY: number;
}

/**
 * Computes VS Code-style sticky ancestor scroll layout:
 * pins the active node's ancestor chain at the top while always reserving
 * at least 3 rows of viewport height for the active node and its siblings.
 */
export function computeEvalTreeStickyLayout(
  rows: FlatTreeRow[],
  activeRowId: string | null,
  viewportHeight: number,
  rowHeight: number,
): EvalTreeStickyLayout {
  if (rows.length === 0 || !activeRowId) {
    return {
      ancestorRows: [],
      stickyHeight: 0,
      pinnedScrollY: 0,
      bodyTop: 0,
      bodyHeight: Math.max(rowHeight, viewportHeight),
      bodyScrollY: 0,
    };
  }

  const rowById = new Map<string, FlatTreeRow>();
  const indexById = new Map<string, number>();
  for (let i = 0; i < rows.length; i++) {
    rowById.set(rows[i].rowId, rows[i]);
    indexById.set(rows[i].rowId, i);
  }

  const activeIdx = indexById.get(activeRowId) ?? -1;
  if (activeIdx < 0) {
    return {
      ancestorRows: [],
      stickyHeight: 0,
      pinnedScrollY: 0,
      bodyTop: 0,
      bodyHeight: Math.max(rowHeight, viewportHeight),
      bodyScrollY: 0,
    };
  }

  const ancestorsRev: FlatTreeRow[] = [];
  const visited = new Set<string>();
  let curParentId = rows[activeIdx].node.parentRowId;
  while (curParentId && !visited.has(curParentId)) {
    visited.add(curParentId);
    const parentRow = rowById.get(curParentId);
    if (!parentRow) break;
    ancestorsRev.push(parentRow);
    curParentId = parentRow.node.parentRowId;
  }
  const ancestorRows = ancestorsRev.reverse();

  const minBodyHeight = Math.min(viewportHeight, 3 * rowHeight);
  const maxPinnedRows = Math.floor(Math.max(0, viewportHeight - minBodyHeight) / rowHeight);
  const rawAncestorH = ancestorRows.length * rowHeight;
  const stickyHeight = Math.min(ancestorRows.length, maxPinnedRows) * rowHeight;
  const pinnedScrollY = Math.max(0, rawAncestorH - stickyHeight);

  const bodyTop = stickyHeight;
  const bodyHeight = Math.max(rowHeight, viewportHeight - stickyHeight);

  const immediateParent =
    ancestorRows.length > 0 ? ancestorRows[ancestorRows.length - 1] : null;
  const parentFlatIdx = immediateParent ? (indexById.get(immediateParent.rowId) ?? -1) : -1;
  const minBodyScroll =
    parentFlatIdx >= 0 ? Math.max(0, (parentFlatIdx + 1) * rowHeight - stickyHeight) : 0;
  const maxBodyScroll = Math.max(
    minBodyScroll,
    Math.max(0, rows.length * rowHeight - viewportHeight),
  );

  const activeCenterY = activeIdx * rowHeight + rowHeight / 2;
  const idealScroll = activeCenterY - (bodyTop + bodyHeight / 2);
  const bodyScrollY = Math.max(minBodyScroll, Math.min(idealScroll, maxBodyScroll));

  return {
    ancestorRows,
    stickyHeight,
    pinnedScrollY,
    bodyTop,
    bodyHeight,
    bodyScrollY,
  };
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
  if (node.edgeType === 'copy') return locale === 'zh-cn' ? '复制' : 'CPY';
  return null;
}

function resolveRowSpellInfo(
  actionId: string,
  locale: Locale,
  catalogMap?: Map<string, SpellDefinition>,
  translations?: TranslationStore,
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
    sprite: `data/ui_gfx/gun_actions/${actionId.toLowerCase()}.png`,
  };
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
): void {
  const theme = resolveTheme(config);
  const indentW = 20;
  // Strict integer multiple of Noita's 16x16 spell icon
  const iconScale = rowHeight >= 38 ? 2 : 1;
  const iconSize = 16 * iconScale;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const y = startY + i * rowHeight - scrollY;
    if (y + rowHeight < startY || y > startY + visibleH) continue;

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

    // Sharp edge badge in Ubuntu Mono
    const badge = getEdgeBadgeLabel(row.node, config.locale);
    if (badge) {
      ctx.font = getMonoFont(10, config, 'bold');
      const bw = Math.max(26, ctx.measureText(badge).width + 8);
      drawSharpRect(ctx, cursorX, y + 4, bw, rowHeight - 8);
      ctx.fillStyle = '#162033';
      ctx.fill();
      ctx.fillStyle = edgeColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badge, cursorX + bw / 2, midY);
      cursorX += bw + 6;
    }

    // Crisp integer-scaled pixel spell icon
    const info = resolveRowSpellInfo(row.node.actionId, config.locale, catalogMap, translations);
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
    ctx.fillStyle = row.node.recursionLimited ? theme.accentDanger : theme.textPrimary;
    ctx.fillText(info.label, cursorX, midY);
    cursorX += ctx.measureText(info.label).width + 8;

    // Compressed repeat count badge (× N) in sharp rect + Ubuntu Mono
    if (row.node.repeatCount > 1) {
      const repText = `× ${row.node.repeatCount}`;
      ctx.font = getMonoFont(12, config, 'bold');
      const pw = ctx.measureText(repText).width + 12;
      drawSharpRect(ctx, cursorX, y + 3.5, pw, rowHeight - 7);
      ctx.fillStyle = '#2a2410';
      ctx.fill();
      ctx.fillStyle = theme.accentDivide;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(repText, cursorX + pw / 2, midY);
      cursorX += pw + 6;
    }

    if (row.node.recursionLimited) {
      const recText = config.locale === 'zh-cn' ? '[REC LIMIT]' : '[REC LIMIT]';
      ctx.fillStyle = theme.accentDanger;
      ctx.font = getMonoFont(11, config, 'bold');
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(recText, cursorX, midY);
    }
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

  const preLayout = computeEvalTreeStickyLayout(
    preRows,
    sample.preState.activeTreeRowId,
    inner.height,
    rowHeight,
  );
  const postLayout = computeEvalTreeStickyLayout(
    postRows,
    sample.postState.activeTreeRowId,
    inner.height,
    rowHeight,
  );
  const t = sample.completed ? 1 : applyEasing(sample.progress, sample.easing);
  const renderStickyH = lerp(preLayout.stickyHeight, postLayout.stickyHeight, t);
  const renderPinnedScrollY = lerp(preLayout.pinnedScrollY, postLayout.pinnedScrollY, t);
  const renderBodyScrollY = lerp(preLayout.bodyScrollY, postLayout.bodyScrollY, t);

  const activeRows = postRows.length > 0 ? postRows : preRows;
  const activeRowId = sample.postState.activeTreeRowId;
  const displayAncestors =
    sample.completed || postLayout.ancestorRows.length >= preLayout.ancestorRows.length
      ? postLayout.ancestorRows
      : preLayout.ancestorRows;

  ctx.save();
  ctx.beginPath();
  ctx.rect(inner.x, inner.y, inner.width, inner.height);
  ctx.clip();

  if (activeRows.length > 0) {
    // 1. Unpinned scrollable full-tree body below the sticky zone
    const bodyClipY = inner.y + renderStickyH;
    const bodyClipH = Math.max(0, inner.height - renderStickyH);
    if (bodyClipH > 0.5) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(inner.x, bodyClipY, inner.width, bodyClipH);
      ctx.clip();
      drawTreeRowsList(
        ctx,
        activeRows,
        inner.x,
        inner.y,
        inner.width,
        rowHeight,
        renderBodyScrollY,
        inner.height,
        activeRowId,
        config,
        sprites,
        catalogMap,
        translations,
      );
      ctx.restore();
    }

    // 2. Sticky ancestor header zone + soft downward fade shadow (zero hard border lines)
    if (renderStickyH > 0.5 && displayAncestors.length > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(inner.x, inner.y, inner.width, renderStickyH);
      ctx.clip();

      ctx.fillStyle = '#111827';
      ctx.fillRect(
        Math.round(inner.x),
        Math.round(inner.y),
        Math.round(inner.width),
        Math.ceil(renderStickyH),
      );

      drawTreeRowsList(
        ctx,
        displayAncestors,
        inner.x,
        inner.y,
        inner.width,
        rowHeight,
        renderPinnedScrollY,
        renderStickyH,
        null,
        config,
        sprites,
        catalogMap,
        translations,
      );
      ctx.restore();

      const shadowY = Math.round(inner.y + renderStickyH);
      const shadowAlphas = [0.42, 0.28, 0.17, 0.09, 0.03];
      for (let s = 0; s < shadowAlphas.length; s++) {
        if (shadowY + s >= inner.y + inner.height) break;
        ctx.fillStyle = `rgba(4, 7, 14, ${shadowAlphas[s]})`;
        ctx.fillRect(Math.round(inner.x), shadowY + s, Math.round(inner.width), 1);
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
  const width = Math.max(480, pad * 2 + maxDepth * 22 + 360);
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
    null,
    renderCfg,
    options.sprites,
    options.catalogMap,
    options.translations,
    background === 'transparent',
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
