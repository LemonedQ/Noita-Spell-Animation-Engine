import { getProjectileIconCacheKey } from '../assets/projectileIcons.js';
import type {
  LayoutRect,
  Locale,
  MaeCanvasContext,
  ProjectileGroup,
  RenderConfig,
  SpriteLoader,
  StepFrameSample,
} from '../types/index.js';
import {
  drawCrispPixelIcon,
  drawModulePanel,
  drawSharpRect,
  getFont,
  getMonoFont,
  localizeLabel,
  resolveTheme,
} from './drawUtils.js';

interface ProjectileSummaryItem {
  entityPath: string;
  cacheKey: string;
  name: string;
  count: number;
}

interface FlatProjectileRow {
  group: ProjectileGroup;
  blockIndex: number;
  depth: number;
  isCollapsed: boolean;
  isLastSibling: boolean;
  ancestorHasNext: boolean[];
}

function shortProjName(entityPath: string): string {
  const parts = entityPath.split('/');
  const file = parts[parts.length - 1] ?? entityPath;
  return file.replace(/\.xml$/i, '');
}

function summarizeProjectiles(list: string[]): ProjectileSummaryItem[] {
  const counts = new Map<string, ProjectileSummaryItem>();
  for (const p of list) {
    const existing = counts.get(p);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(p, {
        entityPath: p,
        cacheKey: getProjectileIconCacheKey(p),
        name: shortProjName(p),
        count: 1,
      });
    }
  }
  return Array.from(counts.values());
}

function collectAllProjectilesRecursive(group: ProjectileGroup, out: string[] = []): string[] {
  for (const p of group.projectiles) {
    out.push(p);
  }
  for (const child of group.children) {
    collectAllProjectilesRecursive(child, out);
  }
  return out;
}

function buildProjectileDisplayRows(
  groups: ProjectileGroup[],
  activeRootGroupId: string | null,
): FlatProjectileRow[] {
  const rows: FlatProjectileRow[] = [];

  for (const root of groups) {
    let nextChildIdx = 1;
    const walkChildren = (
      node: ProjectileGroup,
      depth: number,
      isLastSibling: boolean,
      ancestorHasNext: boolean[],
    ) => {
      const assignedIdx = typeof node.blockIndex === 'number' ? node.blockIndex : nextChildIdx++;
      rows.push({
        group: node,
        blockIndex: assignedIdx,
        depth,
        isCollapsed: false,
        isLastSibling,
        ancestorHasNext,
      });
      for (let i = 0; i < node.children.length; i++) {
        walkChildren(
          node.children[i],
          depth + 1,
          i === node.children.length - 1,
          [...ancestorHasNext, !isLastSibling],
        );
      }
    };

    const rootBlockIdx = typeof root.blockIndex === 'number' ? root.blockIndex : 0;
    if (activeRootGroupId && root.groupId === activeRootGroupId) {
      rows.push({
        group: root,
        blockIndex: rootBlockIdx,
        depth: 0,
        isCollapsed: false,
        isLastSibling: true,
        ancestorHasNext: [],
      });
      for (let i = 0; i < root.children.length; i++) {
        walkChildren(root.children[i], 1, i === root.children.length - 1, []);
      }
    } else {
      rows.push({
        group: root,
        blockIndex: rootBlockIdx,
        depth: 0,
        isCollapsed: true,
        isLastSibling: true,
        ancestorHasNext: [],
      });
    }
  }

  return rows;
}

function getGroupAccentColor(
  g: ProjectileGroup,
  config: Pick<RenderConfig, 'theme'>,
): string {
  const theme = resolveTheme(config);
  if (g.triggerType === 'root') return theme.accentDraw;
  if (g.triggerType === 'timer') return theme.accentTimer;
  if (g.triggerType === 'death_trigger') return theme.accentDeathTrigger;
  return theme.accentTrigger;
}

function getGroupBadgeLabel(g: ProjectileGroup, locale: Locale): string {
  if (g.triggerType === 'timer') {
    return locale === 'zh-cn' ? `定时${g.timerFrames ?? 0}f` : `TMR ${g.timerFrames ?? 0}f`;
  }
  if (g.triggerType === 'death_trigger') {
    return locale === 'zh-cn' ? '失效' : 'DTH';
  }
  return locale === 'zh-cn' ? '触发' : 'TRG';
}

function drawProjectileChipsInline(
  ctx: MaeCanvasContext,
  items: ProjectileSummaryItem[],
  startX: number,
  midY: number,
  maxRightX: number,
  iconSize: number,
  accentColor: string,
  sprites: SpriteLoader | undefined,
  config: Pick<RenderConfig, 'locale' | 'fontFamily' | 'monoFontFamily' | 'theme'>,
): void {
  const theme = resolveTheme(config);
  let cursorX = Math.round(startX);

  ctx.font = getMonoFont(11, config);
  const ellipsisW = Math.ceil(ctx.measureText('...').width) + 4;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const hasMore = i < items.length - 1;

    ctx.font = getMonoFont(11, config);
    const nameW = Math.ceil(ctx.measureText(item.name).width);
    const countText = item.count > 1 ? `×${item.count}` : '';
    let countW = 0;
    if (countText) {
      ctx.font = getMonoFont(11, config, 'bold');
      countW = Math.ceil(ctx.measureText(countText).width) + 4;
    }

    const chipW = iconSize + 4 + nameW + countW;
    const neededRight = cursorX + chipW + (hasMore ? ellipsisW + 6 : 0);

    if (neededRight > maxRightX) {
      if (cursorX + ellipsisW <= maxRightX || i > 0) {
        ctx.fillStyle = theme.textMuted;
        ctx.font = getMonoFont(11, config, 'bold');
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('...', cursorX, midY);
      }
      break;
    }

    drawCrispPixelIcon(
      ctx,
      sprites,
      item.cacheKey,
      cursorX,
      Math.round(midY - iconSize / 2),
      iconSize,
      accentColor,
      item.name,
      config,
    );
    cursorX += iconSize + 4;

    ctx.fillStyle = theme.textPrimary;
    ctx.font = getMonoFont(11, config);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.name, cursorX, midY);
    cursorX += nameW;

    if (countText) {
      cursorX += 4;
      ctx.fillStyle = theme.accentDivide;
      ctx.font = getMonoFont(11, config, 'bold');
      ctx.fillText(countText, cursorX, midY);
      cursorX += countW - 4;
    }

    cursorX += 10;
  }
}

export function renderProjectileModule(
  ctx: MaeCanvasContext,
  rect: LayoutRect,
  sample: StepFrameSample,
  config: RenderConfig,
  sprites?: SpriteLoader,
): void {
  const title = localizeLabel(config.locale, '投射物分组预览', 'Projectile Groups');
  const inner = drawModulePanel(ctx, rect, title, config, '#c084fc');
  const theme = resolveTheme(config);
  const state = sample.postState;
  const groups = state.projectileGroups;

  ctx.save();
  ctx.beginPath();
  ctx.rect(inner.x, inner.y, inner.width, inner.height);
  ctx.clip();

  if (groups.length === 0) {
    ctx.restore();
    return;
  }

  const rows = buildProjectileDisplayRows(groups, state.activeRootGroupId);
  const rowH = 26;
  const indentW = 20;
  const iconSize = 16;

  // Scroll to keep active group row centered or latest completed cast visible at bottom
  const maxScroll = Math.max(0, rows.length * rowH - inner.height);
  let scrollY = 0;
  if (maxScroll > 0) {
    let focusIdx = rows.length - 1;
    if (state.activeProjectileGroupId) {
      const idx = rows.findIndex((r) => r.group.groupId === state.activeProjectileGroupId);
      if (idx >= 0) focusIdx = idx;
    } else if (state.activeRootGroupId) {
      const idx = rows.findIndex((r) => r.group.groupId === state.activeRootGroupId);
      if (idx >= 0) focusIdx = idx;
    }
    const centerScroll = focusIdx * rowH + rowH / 2 - inner.height / 2;
    scrollY = Math.max(0, Math.min(centerScroll, maxScroll));
  }

  const maxRightX = inner.x + inner.width - 6;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const y = inner.y + i * rowH - scrollY;
    if (y + rowH < inner.y || y > inner.y + inner.height) continue;

    const midY = y + rowH / 2;
    const isActive =
      !row.isCollapsed &&
      state.activeProjectileGroupId !== null &&
      row.group.groupId === state.activeProjectileGroupId;
    const accentColor = getGroupAccentColor(row.group, config);

    if (row.depth === 0) {
      drawSharpRect(ctx, inner.x + 2, y + 1.5, inner.width - 4, rowH - 3);
      ctx.fillStyle = isActive
        ? 'rgba(56, 189, 248, 0.22)'
        : row.isCollapsed
          ? '#131b2b'
          : '#1e293b';
      ctx.fill();

      let cursorX = inner.x + 10;
      const rootPrefix = config.locale === 'zh-cn' ? '主施法' : 'ROOT';
      ctx.fillStyle = theme.accentDraw;
      ctx.font = getFont(11, config, 'bold');
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(rootPrefix, cursorX, midY);
      cursorX += ctx.measureText(rootPrefix).width + 5;

      const castTag = `@${row.group.castNumber}`;
      ctx.fillStyle = theme.accentAlwaysCast;
      ctx.font = getMonoFont(12, config, 'bold');
      ctx.fillText(castTag, cursorX, midY);
      cursorX += Math.max(20, ctx.measureText(castTag).width);

      if (!row.isCollapsed) {
        cursorX += 6;
        const blockTag = `#${row.blockIndex}`;
        ctx.fillStyle = '#fdba74';
        ctx.font = getMonoFont(12, config, 'bold');
        ctx.fillText(blockTag, cursorX, midY);
        cursorX += Math.max(18, ctx.measureText(blockTag).width);
      }
      cursorX += 12;

      const projList = row.isCollapsed
        ? collectAllProjectilesRecursive(row.group)
        : row.group.projectiles;
      const summary = summarizeProjectiles(projList);

      if (summary.length > 0) {
        drawProjectileChipsInline(
          ctx,
          summary,
          cursorX,
          midY,
          maxRightX,
          iconSize,
          accentColor,
          sprites,
          config,
        );
      }
      continue;
    }

    // Expanded child trigger row matching EvalTree visual hierarchy
    if (isActive) {
      drawSharpRect(ctx, inner.x + 2, y + 1.5, inner.width - 4, rowH - 3);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
      ctx.fill();
    }

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1.25;
    for (let d = 1; d < row.depth; d++) {
      if (row.ancestorHasNext[d - 1]) {
        const gx = inner.x + 10 + (d - 1) * indentW + indentW / 2;
        ctx.beginPath();
        ctx.moveTo(gx, y);
        ctx.lineTo(gx, y + rowH);
        ctx.stroke();
      }
    }

    const elbowX = inner.x + 10 + Math.max(0, row.depth - 1) * indentW + indentW / 2;
    ctx.beginPath();
    ctx.moveTo(elbowX, y);
    ctx.lineTo(elbowX, row.isLastSibling ? midY : y + rowH);
    ctx.moveTo(elbowX, midY);
    ctx.lineTo(elbowX + indentW * 0.55, midY);
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    let cursorX = elbowX + indentW * 0.7;

    const childBlockTag = `#${row.blockIndex}`;
    ctx.fillStyle = '#fdba74';
    ctx.font = getMonoFont(11, config, 'bold');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(childBlockTag, cursorX, midY);
    cursorX += Math.max(18, ctx.measureText(childBlockTag).width) + 6;

    const badge = getGroupBadgeLabel(row.group, config.locale);
    ctx.font = getMonoFont(10, config, 'bold');
    const bw = Math.max(26, ctx.measureText(badge).width + 8);
    drawSharpRect(ctx, cursorX, y + 4, bw, rowH - 8);
    ctx.fillStyle = '#162033';
    ctx.fill();
    ctx.fillStyle = accentColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badge, cursorX + bw / 2, midY);
    cursorX += bw + 6;

    // Trigger ownership icon showing which parent projectile owns this payload
    if (row.group.parentProjectile) {
      drawCrispPixelIcon(
        ctx,
        sprites,
        getProjectileIconCacheKey(row.group.parentProjectile),
        Math.round(cursorX),
        Math.round(midY - iconSize / 2),
        iconSize,
        accentColor,
        shortProjName(row.group.parentProjectile),
        config,
      );
      cursorX += iconSize + 4;

      ctx.fillStyle = '#94a3b8';
      ctx.font = getMonoFont(11, config, 'bold');
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('→', cursorX, midY);
      cursorX += ctx.measureText('→').width + 6;
    }

    const summary = summarizeProjectiles(row.group.projectiles);
    if (summary.length > 0) {
      drawProjectileChipsInline(
        ctx,
        summary,
        cursorX,
        midY,
        maxRightX,
        iconSize,
        accentColor,
        sprites,
        config,
      );
    }
  }

  ctx.restore();
}
