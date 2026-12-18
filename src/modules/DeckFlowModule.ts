import { applyEasing, lerp } from '../engine/easing.js';
import type {
  BulkTransferItem,
  CardHighlightStyle,
  CardInstance,
  LayoutRect,
  MaeCanvasContext,
  RenderConfig,
  SpotlightFrame,
  SpotlightLogEntry,
  SpriteLoader,
  StageState,
  StepFrameSample,
} from '../types/index.js';
import {
  drawModulePanel,
  drawSharpRect,
  drawSpellCard,
  drawSpotlightTargetIcon,
  getFont,
  getMonoFont,
  localizeLabel,
  resolveTheme,
} from './drawUtils.js';

interface ZoneRects {
  alwaysCast?: LayoutRect;
  deck: LayoutRect;
  hand: LayoutRect;
  discarded: LayoutRect;
}

function computeZoneRects(inner: LayoutRect, hasAlwaysCast: boolean): ZoneRects {
  const gap = 8;
  const acW = hasAlwaysCast ? Math.min(130, Math.round(inner.width * 0.18)) : 0;
  const remainW = inner.width - (hasAlwaysCast ? acW + gap : 0);
  const colW = Math.floor((remainW - gap * 2) / 3);
  const acX = inner.x + (colW + gap) * 2;
  const deckX = hasAlwaysCast ? acX + acW + gap : acX;

  return {
    discarded: { x: inner.x, y: inner.y, width: colW, height: inner.height },
    hand: { x: inner.x + colW + gap, y: inner.y, width: colW, height: inner.height },
    alwaysCast: hasAlwaysCast
      ? { x: acX, y: inner.y, width: acW, height: inner.height }
      : undefined,
    deck: { x: deckX, y: inner.y, width: colW, height: inner.height },
  };
}

function getCardPositionInZone(
  zoneRect: LayoutRect,
  index: number,
  cardSize: number,
): { x: number; y: number } {
  const padX = 8;
  const topOffset = 26;
  const stepX = cardSize + 6;
  const cols = Math.max(1, Math.floor((zoneRect.width - padX * 2 + 6) / stepX));
  const row = Math.floor(index / cols);
  const col = index % cols;
  return {
    x: Math.round(zoneRect.x + padX + col * stepX),
    y: Math.round(zoneRect.y + topOffset + row * (cardSize + 6)),
  };
}

function drawZoneLane(
  ctx: MaeCanvasContext,
  rect: LayoutRect,
  label: string,
  cards: CardInstance[],
  cardSize: number,
  sprites: SpriteLoader | undefined,
  config: RenderConfig,
  accentColor: string,
  options?: {
    skipInstanceIds?: Set<number>;
    postCards?: CardInstance[];
    shiftT?: number;
    showAlwaysCastBadge?: boolean;
    showUsesBadge?: boolean;
    onCardDrawn?: (instanceId: number, x: number, y: number) => void;
    getCardDim?: (instanceId: number) => number;
  },
): void {
  const theme = resolveTheme(config);
  ctx.save();
  drawSharpRect(ctx, rect.x, rect.y, rect.width, rect.height);
  ctx.fillStyle = 'rgba(8, 11, 18, 0.85)';
  ctx.fill();

  // Sharp top indicator border
  ctx.fillStyle = accentColor;
  ctx.fillRect(Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), 2);

  ctx.fillStyle = accentColor;
  ctx.font = getFont(11, config, 'bold');
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(label, rect.x + 8, rect.y + 6);
  const labelW = ctx.measureText(label).width;

  const countToShow = options?.postCards ? options.postCards.length : cards.length;
  ctx.fillStyle = theme.textPrimary;
  ctx.font = getMonoFont(12, config, 'bold');
  ctx.fillText(`(${countToShow})`, rect.x + 12 + labelW, rect.y + 6);

  ctx.beginPath();
  ctx.rect(rect.x + 2, rect.y + 22, rect.width - 4, rect.height - 24);
  ctx.clip();

  const postIndexById = new Map<number, number>();
  if (options?.postCards) {
    for (let j = 0; j < options.postCards.length; j++) {
      postIndexById.set(options.postCards[j].instanceId, j);
    }
  }

  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    if (options?.skipInstanceIds?.has(card.instanceId)) continue;
    const fromPos = getCardPositionInZone(rect, i, cardSize);
    let drawX = fromPos.x;
    let drawY = fromPos.y;
    if (options?.shiftT !== undefined && options.postCards) {
      const targetIdx = postIndexById.get(card.instanceId);
      if (targetIdx !== undefined && targetIdx !== i) {
        const toPos = getCardPositionInZone(rect, targetIdx, cardSize);
        drawX = Math.round(lerp(fromPos.x, toPos.x, options.shiftT));
        drawY = Math.round(lerp(fromPos.y, toPos.y, options.shiftT));
      }
    }
    if (drawY + cardSize > rect.y + rect.height + 4) continue;
    options?.onCardDrawn?.(card.instanceId, drawX, drawY);
    drawSpellCard(ctx, card, drawX, drawY, cardSize, sprites, config, {
      showAlwaysCastBadge: options?.showAlwaysCastBadge,
      showUsesBadge: options?.showUsesBadge,
      dimAmount: options?.getCardDim ? options.getCardDim(card.instanceId) : 0,
    });
  }
  ctx.restore();
}

function computeEphemeralTagAlpha(progress: number): number {
  if (progress <= 0 || progress >= 0.96) return 0;
  if (progress < 0.08) return progress / 0.08;
  if (progress <= 0.80) return 1;
  return Math.max(0, 1 - (progress - 0.80) / 0.16);
}

function drawFloatingCardTag(
  ctx: MaeCanvasContext,
  centerX: number,
  topY: number,
  text: string,
  alpha: number,
  config: RenderConfig,
): void {
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.font = getFont(11, config, 'bold');
  const tw = ctx.measureText(text).width;
  const padX = 8;
  const tagW = Math.ceil(tw + padX * 2);
  const tagH = 20;
  const tagX = Math.round(centerX - tagW / 2);
  const tagY = Math.round(topY);

  drawSharpRect(ctx, tagX, tagY, tagW, tagH);
  ctx.fillStyle = '#dc2626';
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, tagX + tagW / 2, tagY + tagH / 2);
  ctx.restore();
}

function zoneHasIndexShift(pre: CardInstance[], post: CardInstance[], skipIds: Set<number>): boolean {
  const postIdx = new Map<number, number>();
  for (let i = 0; i < post.length; i++) {
    postIdx.set(post[i].instanceId, i);
  }
  for (let i = 0; i < pre.length; i++) {
    const c = pre[i];
    if (skipIds.has(c.instanceId)) continue;
    const nextIdx = postIdx.get(c.instanceId);
    if (nextIdx !== undefined && nextIdx !== i) {
      return true;
    }
  }
  return false;
}

function drawCardHighlightFrame(
  ctx: MaeCanvasContext,
  x: number,
  y: number,
  cardSize: number,
  style: CardHighlightStyle,
): void {
  if (style.alpha <= 0.005) return;
  const ox = Math.round(x);
  const oy = Math.round(y);
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, style.alpha));
  if (style.dashed) {
    ctx.setLineDash([5, 3]);
  }
  drawSharpRect(ctx, ox - 2, oy - 2, cardSize + 4, cardSize + 4);
  ctx.lineWidth = style.lineWidth;
  ctx.strokeStyle = style.color;
  ctx.stroke();
  ctx.restore();
}

function computeDrawHighlightAlpha(localP: number): number {
  if (localP <= 0 || localP >= 1) return 0;
  if (localP < 0.22) return applyEasing(localP / 0.22, 'easeOutQuad');
  if (localP <= 0.72) return 1;
  return Math.max(0, 1 - applyEasing((localP - 0.72) / 0.28, 'easeOutQuad'));
}

function findCardZonePos(
  state: StageState,
  zones: ZoneRects,
  cardSize: number,
  instanceId: number,
): LiveCardRenderPos | null {
  const checks: Array<{ cards: CardInstance[]; rect: LayoutRect }> = [
    { cards: state.hand, rect: zones.hand },
    { cards: state.deck, rect: zones.deck },
    { cards: state.discarded, rect: zones.discarded },
  ];
  if (zones.alwaysCast) {
    checks.push({ cards: state.alwaysCasts, rect: zones.alwaysCast });
  }
  for (const { cards, rect } of checks) {
    const idx = cards.findIndex((c) => c.instanceId === instanceId);
    if (idx >= 0) {
      const pos = getCardPositionInZone(rect, idx, cardSize);
      if (pos.y + cardSize <= rect.y + rect.height + 4) {
        return { ...pos, alpha: 1 };
      }
      return null;
    }
  }
  return null;
}

const MAX_SPOTLIGHT_DIM = 0.72;

function getSpotlightDimForState(state: StageState, instanceId: number): number {
  if (!state.spotlightStack || state.spotlightStack.length === 0) return 0;
  const top = state.spotlightStack[state.spotlightStack.length - 1];
  if (top.instanceId === instanceId || top.litChildInstanceIds.includes(instanceId)) {
    return 0;
  }
  return MAX_SPOTLIGHT_DIM;
}

function getCardDimAmount(sample: StepFrameSample, instanceId: number, t: number): number {
  const preDim = getSpotlightDimForState(sample.preState, instanceId);
  const postDim = getSpotlightDimForState(sample.postState, instanceId);
  return sample.completed ? postDim : lerp(preDim, postDim, t);
}

function getSpotlightGlobalDim(sample: StepFrameSample, t: number): number {
  const preVal = sample.preState.spotlightStack && sample.preState.spotlightStack.length > 0 ? MAX_SPOTLIGHT_DIM : 0;
  const postVal = sample.postState.spotlightStack && sample.postState.spotlightStack.length > 0 ? MAX_SPOTLIGHT_DIM : 0;
  return sample.completed ? postVal : lerp(preVal, postVal, t);
}

function getTopSpotlight(state: StageState): SpotlightFrame | null {
  if (!state.spotlightStack || state.spotlightStack.length === 0) return null;
  return state.spotlightStack[state.spotlightStack.length - 1];
}

function getSpotlightEntryFont(entry: SpotlightLogEntry, config: RenderConfig): string {
  if (config.locale === 'zh-cn' && entry.category === 'stat') {
    return getFont(11, config, 'bold');
  }
  return getMonoFont(11, config, 'bold');
}

function getSpotlightBadgeFont(label: string, config: RenderConfig): string {
  if (config.locale === 'zh-cn' && /[^\x00-\x7f]/.test(label)) {
    return getFont(9, config, 'bold');
  }
  return getMonoFont(9, config, 'bold');
}

function drawSpotlightLogRow(
  ctx: MaeCanvasContext,
  entry: SpotlightLogEntry,
  x: number,
  midY: number,
  alpha: number,
  config: RenderConfig,
): void {
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  if (entry.category === 'exit') {
    const sqSize = 6;
    ctx.fillStyle = entry.accentColor;
    ctx.fillRect(Math.round(x), Math.round(midY - sqSize / 2), sqSize, sqSize);
    ctx.font = getMonoFont(11, config, 'bold');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('Exit', x + sqSize + 5, midY);
    ctx.restore();
    return;
  }

  const text = config.locale === 'zh-cn' ? entry.textZh : entry.textEn;
  ctx.font = getSpotlightEntryFont(entry, config);
  ctx.fillStyle = entry.accentColor;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, midY);

  if (entry.badge) {
    const textW = ctx.measureText(text).width;
    const badgeLabel = config.locale === 'zh-cn' ? entry.badge.labelZh : entry.badge.labelEn;
    ctx.font = getSpotlightBadgeFont(badgeLabel, config);
    const bw = Math.max(24, Math.ceil(ctx.measureText(badgeLabel).width + 8));
    const bx = Math.round(x + textW + 6);
    const bh = 13;
    const by = Math.round(midY - bh / 2);
    drawSharpRect(ctx, bx, by, bw, bh);
    ctx.fillStyle = '#162033';
    ctx.fill();
    ctx.fillStyle = entry.badge.color;
    ctx.textAlign = 'center';
    ctx.fillText(badgeLabel, bx + bw / 2, midY + 0.5);
  }
  ctx.restore();
}

function measureSpotlightEntryWidth(
  ctx: MaeCanvasContext,
  entry: SpotlightLogEntry,
  config: RenderConfig,
): number {
  if (entry.category === 'exit') {
    ctx.font = getMonoFont(11, config, 'bold');
    return 11 + Math.ceil(ctx.measureText('Exit').width);
  }
  const text = config.locale === 'zh-cn' ? entry.textZh : entry.textEn;
  ctx.font = getSpotlightEntryFont(entry, config);
  let w = Math.ceil(ctx.measureText(text).width);
  if (entry.badge) {
    const badgeLabel = config.locale === 'zh-cn' ? entry.badge.labelZh : entry.badge.labelEn;
    ctx.font = getSpotlightBadgeFont(badgeLabel, config);
    w += 6 + Math.max(24, Math.ceil(ctx.measureText(badgeLabel).width + 8));
  }
  return w;
}

interface SpotlightBoxGeometry {
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
  headerH: number;
  padX: number;
  padY: number;
  rowH: number;
  bodyH: number;
  notchX: number;
  flippedAbove: boolean;
  visibleEntries: SpotlightLogEntry[];
}

function computeSpotlightBoxGeometry(
  ctx: MaeCanvasContext,
  anchorPos: LiveCardRenderPos,
  cardSize: number,
  frame: SpotlightFrame,
  prevEntries: SpotlightLogEntry[] | null,
  scrollT: number,
  ySlide: number,
  config: RenderConfig,
): SpotlightBoxGeometry {
  const entries = frame.entries;
  const headerH = 18;
  const rowH = 18;
  const padX = 9;
  const padY = 4;

  const isAddingLine = prevEntries !== null && entries.length > prevEntries.length;
  const visibleEntries = entries.slice(-3);

  let bodyH = 0;
  if (entries.length > 0) {
    if (isAddingLine && entries.length <= 3) {
      const preH = prevEntries.length === 0 ? 0 : prevEntries.length * rowH + padY * 2;
      const postH = entries.length * rowH + padY * 2;
      bodyH = lerp(preH, postH, scrollT);
    } else {
      bodyH = visibleEntries.length * rowH + padY * 2;
    }
  }

  ctx.font = getMonoFont(10, config, 'bold');
  const idW = ctx.measureText(frame.actionId).width;
  const iconSlotW = 14;
  const headerMinW = Math.ceil(idW + iconSlotW + padX * 2 + 12);
  const measuredEntries = isAddingLine && entries.length > 3 ? entries.slice(-4) : visibleEntries;
  let maxRowW = headerMinW;
  for (const e of measuredEntries) {
    const ew = measureSpotlightEntryWidth(ctx, e, config) + padX * 2;
    if (ew > maxRowW) maxRowW = ew;
  }

  const boxW = Math.max(150, Math.min(340, maxRowW));
  const boxH = Math.round(headerH + bodyH);
  const cardCenterX = anchorPos.x + cardSize / 2;
  const boxX = Math.round(Math.max(8, Math.min(cardCenterX - boxW / 2, config.width - boxW - 8)));

  let boxY = Math.round(anchorPos.y + cardSize + 7 + ySlide);
  let flippedAbove = false;
  if (boxY + boxH > config.height - 8) {
    boxY = Math.round(anchorPos.y - boxH - 7 - ySlide);
    flippedAbove = true;
  }
  const notchX = Math.round(Math.max(boxX + 4, Math.min(cardCenterX - 3, boxX + boxW - 10)));

  return {
    boxX,
    boxY,
    boxW,
    boxH,
    headerH,
    padX,
    padY,
    rowH,
    bodyH,
    notchX,
    flippedAbove,
    visibleEntries,
  };
}

function drawSpotlightBoxChrome(
  ctx: MaeCanvasContext,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  headerH: number,
  padX: number,
  notchX: number,
  flippedAbove: boolean,
  alpha: number,
): void {
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));

  // Crisp top/bottom white connector tab pointing to the spotlighted card
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(Math.round(notchX), flippedAbove ? Math.round(boxY + boxH) : Math.round(boxY - 4), 6, 4);

  // Sharp 0px panel background & header strip
  drawSharpRect(ctx, boxX, boxY, boxW, boxH);
  ctx.fillStyle = 'rgba(8, 12, 22, 0.96)';
  ctx.fill();

  ctx.fillStyle = 'rgba(30, 41, 59, 0.95)';
  ctx.fillRect(Math.round(boxX), Math.round(boxY), Math.round(boxW), headerH);

  // Top-right crisp vector ⊙ icon
  drawSpotlightTargetIcon(ctx, Math.round(boxX + boxW - padX - 4), boxY + headerH / 2, 3.8, '#ffffff');
  ctx.restore();
}

function drawSpotlightBoxBorder(
  ctx: MaeCanvasContext,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  alpha: number,
): void {
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  drawSharpRect(ctx, boxX, boxY, boxW, boxH);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.restore();
}

function drawSingleSpotlightInfoBox(
  ctx: MaeCanvasContext,
  anchorPos: LiveCardRenderPos,
  cardSize: number,
  frame: SpotlightFrame,
  prevEntries: SpotlightLogEntry[] | null,
  scrollT: number,
  boxAlpha: number,
  ySlide: number,
  config: RenderConfig,
): void {
  if (boxAlpha <= 0.01) return;

  const entries = frame.entries;
  const isAddingLine = prevEntries !== null && entries.length > prevEntries.length;
  const geom = computeSpotlightBoxGeometry(
    ctx,
    anchorPos,
    cardSize,
    frame,
    prevEntries,
    scrollT,
    ySlide,
    config,
  );
  const { boxX, boxY, boxW, boxH, headerH, padX, padY, rowH, bodyH, notchX, flippedAbove, visibleEntries } = geom;

  drawSpotlightBoxChrome(ctx, boxX, boxY, boxW, boxH, headerH, padX, notchX, flippedAbove, boxAlpha);

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, boxAlpha));
  ctx.font = getMonoFont(10, config, 'bold');
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(frame.actionId, boxX + padX, boxY + headerH / 2);

  if (bodyH > 1) {
    const bodyTop = boxY + headerH + padY;
    const clipH = Math.max(1, Math.round(bodyH - padY * 2));
    ctx.save();
    ctx.beginPath();
    ctx.rect(boxX + 1, boxY + headerH, boxW - 2, Math.max(1, boxH - headerH - 1));
    ctx.clip();

    if (isAddingLine && entries.length > 3 && scrollT < 1) {
      // Smooth upward scroll of 4 items across 3-row viewport
      const window4 = entries.slice(-4);
      const shiftY = -rowH * scrollT;
      ctx.save();
      ctx.beginPath();
      ctx.rect(boxX + 1, bodyTop, boxW - 2, clipH);
      ctx.clip();
      for (let i = 0; i < window4.length; i++) {
        const entry = window4[i];
        const rowMidY = bodyTop + i * rowH + rowH / 2 + shiftY;
        let rowAlpha = 0.74;
        if (i === 0) {
          rowAlpha = 0.74 * (1 - scrollT);
        } else if (i === window4.length - 1) {
          rowAlpha = scrollT;
        } else if (i === window4.length - 2) {
          rowAlpha = lerp(1.0, 0.74, scrollT);
        }
        drawSpotlightLogRow(ctx, entry, boxX + padX, rowMidY, boxAlpha * rowAlpha, config);
      }
      ctx.restore();
    } else if (isAddingLine && entries.length <= 3 && scrollT < 1) {
      for (let i = 0; i < visibleEntries.length; i++) {
        const entry = visibleEntries[i];
        const isNew = i === visibleEntries.length - 1;
        const yOff = isNew ? (1 - scrollT) * 5 : 0;
        const rowAlpha = isNew
          ? scrollT
          : i === visibleEntries.length - 2
            ? lerp(1.0, 0.74, scrollT)
            : 0.74;
        const rowMidY = bodyTop + i * rowH + rowH / 2 + yOff;
        drawSpotlightLogRow(ctx, entry, boxX + padX, rowMidY, boxAlpha * rowAlpha, config);
      }
    } else {
      for (let i = 0; i < visibleEntries.length; i++) {
        const entry = visibleEntries[i];
        const isNewest = i === visibleEntries.length - 1;
        const rowMidY = bodyTop + i * rowH + rowH / 2;
        drawSpotlightLogRow(ctx, entry, boxX + padX, rowMidY, boxAlpha * (isNewest ? 1.0 : 0.74), config);
      }
    }
    ctx.restore();
  }
  ctx.restore();

  drawSpotlightBoxBorder(ctx, boxX, boxY, boxW, boxH, boxAlpha);
}

function drawMorphingSpotlightSwitchBox(
  ctx: MaeCanvasContext,
  preAnchor: LiveCardRenderPos,
  postAnchor: LiveCardRenderPos,
  cardSize: number,
  preSpot: SpotlightFrame,
  postSpot: SpotlightFrame,
  t: number,
  shakeX: number,
  config: RenderConfig,
  shakeY = 0,
): void {
  const preGeom = computeSpotlightBoxGeometry(ctx, preAnchor, cardSize, preSpot, null, 1, 0, config);
  const postGeom = computeSpotlightBoxGeometry(ctx, postAnchor, cardSize, postSpot, null, 1, 0, config);

  const boxX = Math.round(lerp(preGeom.boxX, postGeom.boxX, t)) + shakeX;
  const boxY = Math.round(lerp(preGeom.boxY, postGeom.boxY, t)) + shakeY;
  const boxW = Math.round(lerp(preGeom.boxW, postGeom.boxW, t));
  const boxH = Math.round(lerp(preGeom.boxH, postGeom.boxH, t));
  const headerH = postGeom.headerH;
  const padX = postGeom.padX;
  const padY = postGeom.padY;
  const rowH = postGeom.rowH;
  const notchX = Math.round(lerp(preGeom.notchX, postGeom.notchX, t)) + shakeX;
  const flippedAbove = t >= 0.5 ? postGeom.flippedAbove : preGeom.flippedAbove;

  drawSpotlightBoxChrome(ctx, boxX, boxY, boxW, boxH, headerH, padX, notchX, flippedAbove, 1);

  // Header actionId: steady if unchanged, zero-overlap 2-phase crossfade if different spell
  const outAlpha = Math.max(0, 1 - t / 0.45);
  const inAlpha = Math.max(0, (t - 0.55) / 0.45);

  ctx.save();
  ctx.font = getMonoFont(10, config, 'bold');
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  if (preSpot.actionId === postSpot.actionId) {
    ctx.fillText(postSpot.actionId, boxX + padX, boxY + headerH / 2);
  } else {
    if (outAlpha > 0.01) {
      ctx.globalAlpha = outAlpha;
      ctx.fillText(preSpot.actionId, boxX + padX, boxY + headerH / 2);
    }
    if (inAlpha > 0.01) {
      ctx.globalAlpha = inAlpha;
      ctx.fillText(postSpot.actionId, boxX + padX, boxY + headerH / 2);
    }
  }
  ctx.restore();

  // Body entries zero-overlap crossfade clipped inside morphing box
  const bodyClipH = Math.max(0, boxH - headerH - 1);
  if (bodyClipH > 1) {
    const bodyTop = boxY + headerH + padY;
    ctx.save();
    ctx.beginPath();
    ctx.rect(boxX + 1, boxY + headerH, Math.max(1, boxW - 2), bodyClipH);
    ctx.clip();

    if (outAlpha > 0.01) {
      for (let i = 0; i < preGeom.visibleEntries.length; i++) {
        const entry = preGeom.visibleEntries[i];
        const isNewest = i === preGeom.visibleEntries.length - 1;
        const rowMidY = bodyTop + i * rowH + rowH / 2 - 4 * (1 - outAlpha);
        drawSpotlightLogRow(ctx, entry, boxX + padX, rowMidY, outAlpha * (isNewest ? 1.0 : 0.74), config);
      }
    }
    if (inAlpha > 0.01) {
      for (let i = 0; i < postGeom.visibleEntries.length; i++) {
        const entry = postGeom.visibleEntries[i];
        const isNewest = i === postGeom.visibleEntries.length - 1;
        const rowMidY = bodyTop + i * rowH + rowH / 2 + 4 * (1 - inAlpha);
        drawSpotlightLogRow(ctx, entry, boxX + padX, rowMidY, inAlpha * (isNewest ? 1.0 : 0.74), config);
      }
    }
    ctx.restore();
  }

  drawSpotlightBoxBorder(ctx, boxX, boxY, boxW, boxH, 1);
}

interface LiveCardRenderPos {
  x: number;
  y: number;
  alpha: number;
}

interface FlyingCardAnim {
  card: CardInstance;
  srcRect: LayoutRect;
  dstRect: LayoutRect;
  fromPos: { x: number; y: number };
  toPos: { x: number; y: number };
  startP: number;
  endP: number;
  isWrap: boolean;
  isTopLayer: boolean;
  flightFrameKind: 'draw' | 'spotlight_draw' | 'spotlight_transfer' | 'reject' | null;
  flightHighlight: CardHighlightStyle | null;
  rejectShake: boolean;
  rejectReason: 'mana' | 'uses' | null;
}

interface ResolvedTransferFrame {
  item: FlyingCardAnim;
  drawX: number;
  drawY: number;
  hlAlpha: number;
}

interface ResolvedTopLayerFlight {
  item: FlyingCardAnim;
  localP: number;
  drawX: number;
  drawY: number;
  flashUsesRed: number;
}

function computeFlightStepPosition(
  item: FlyingCardAnim,
  localP: number,
  easing: StepFrameSample['easing'],
): { drawX: number; drawY: number; flashUsesRed: number } {
  const localT = applyEasing(localP, easing);
  // Complete mana rejection flight by 0.65 so the ephemeral tag holds clearly before fading out
  const flightT =
    item.rejectReason === 'mana'
      ? applyEasing(Math.min(1, localP / 0.65), easing)
      : localT;
  const arcLift = item.isWrap ? -34 : -18;
  const shakeX = item.rejectShake
    ? Math.sin(Math.min(1, localP / 0.65) * Math.PI * 6) *
      5 *
      Math.max(0, 1 - localP / 0.65)
    : 0;
  const cx = lerp(item.fromPos.x, item.toPos.x, 0.5);
  const cy = Math.min(item.fromPos.y, item.toPos.y) + arcLift;
  const u = 1 - flightT;
  const curX =
    u * u * item.fromPos.x + 2 * u * flightT * cx + flightT * flightT * item.toPos.x + shakeX;
  const curY =
    u * u * item.fromPos.y + 2 * u * flightT * cy + flightT * flightT * item.toPos.y;
  const flashUsesRed =
    item.rejectReason === 'uses' ? Math.abs(Math.sin(localP * Math.PI * 4)) : 0;
  return { drawX: Math.round(curX), drawY: Math.round(curY), flashUsesRed };
}

function renderDeckHighlightLayers(
  ctx: MaeCanvasContext,
  inner: LayoutRect,
  zones: ZoneRects,
  cardSize: number,
  sample: StepFrameSample,
  config: RenderConfig,
  liveCardPos: Map<number, LiveCardRenderPos>,
  activeTopFlights: ResolvedTopLayerFlight[],
  sprites?: SpriteLoader,
  overlays?: Array<() => void>,
  activeTransferFrames: ResolvedTransferFrame[] = [],
): void {
  const t = sample.completed ? 1 : applyEasing(sample.progress, sample.easing);
  const isStepComplete = sample.completed || sample.progress >= 1;
  const getDim = (id: number) => getCardDimAmount(sample, id, t);
  const globalDim = getSpotlightGlobalDim(sample, t);
  const lowLayerDimFactor = Math.max(0.15, 1 - globalDim * 0.85);
  const preStack = sample.preState.activeActionStack;
  const postStack = sample.postState.activeActionStack;
  const fallbackState = sample.completed ? sample.postState : sample.preState;
  const preTopId =
    preStack.length > 0 ? preStack[preStack.length - 1].instanceId : undefined;
  const postTopId =
    postStack.length > 0 ? postStack[postStack.length - 1].instanceId : undefined;

  // Draw flying card bodies BEFORE any frame layers so frames respect strict Z-order
  const resolvedTopFrames: Array<{
    item: FlyingCardAnim;
    drawX: number;
    drawY: number;
    hlAlpha: number;
  }> = [];

  if (!isStepComplete) {
    for (const { item, localP, drawX, drawY, flashUsesRed } of activeTopFlights) {
      drawSpellCard(ctx, item.card, drawX, drawY, cardSize, sprites, config, {
        flashUsesRed,
        dimAmount: getDim(item.card.instanceId),
      });

      if (item.flightHighlight) {
        let hlAlpha = 0;
        if (item.rejectReason !== null) {
          if (localP < 0.15) {
            hlAlpha = item.flightHighlight.alpha * (localP / 0.15);
          } else if (localP <= 0.80) {
            hlAlpha = item.flightHighlight.alpha;
          } else if (localP < 0.96) {
            hlAlpha = item.flightHighlight.alpha * Math.max(0, 1 - (localP - 0.80) / 0.16);
          }
        } else {
          hlAlpha = item.flightHighlight.alpha * computeDrawHighlightAlpha(localP);
        }
        resolvedTopFrames.push({ item, drawX, drawY, hlAlpha });
      }
    }
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(inner.x, inner.y, inner.width, inner.height);
  ctx.clip();

  // Layer 1 (Bottom): Dim orange (#f97316, alpha 0.28) around every spell currently in Eval Stack
  const preStackIds = new Set<number>();
  for (const frame of preStack) {
    if (frame.instanceId !== undefined) preStackIds.add(frame.instanceId);
  }
  const postStackIds = new Set<number>();
  for (const frame of postStack) {
    if (frame.instanceId !== undefined) postStackIds.add(frame.instanceId);
  }
  const allStackIds = new Set<number>([...preStackIds, ...postStackIds]);

  for (const id of allStackIds) {
    const inPre = preStackIds.has(id);
    const inPost = postStackIds.has(id);
    let baseAlpha: number;
    if (inPre && inPost) {
      baseAlpha = 0.28;
    } else if (!inPre && inPost) {
      baseAlpha = id === postTopId && !isStepComplete ? 0 : 0.28 * t;
    } else {
      baseAlpha = 0.28 * (1 - t);
    }
    if (baseAlpha <= 0.005) continue;
    const pos = liveCardPos.get(id) ?? findCardZonePos(fallbackState, zones, cardSize, id);
    if (!pos) continue;
    drawCardHighlightFrame(ctx, pos.x, pos.y, cardSize, {
      color: '#f97316',
      alpha: baseAlpha * (pos.alpha ?? 1) * lowLayerDimFactor,
      lineWidth: 2,
    });
  }

  // Layer 2: Persistent bright-orange cursor (#f97316, alpha 1.0) gliding to stack top (dims in Spotlight)
  if (isStepComplete) {
    if (postTopId !== undefined) {
      const pos =
        liveCardPos.get(postTopId) ?? findCardZonePos(sample.postState, zones, cardSize, postTopId);
      if (pos) {
        drawCardHighlightFrame(ctx, pos.x, pos.y, cardSize, {
          color: '#f97316',
          alpha: (pos.alpha ?? 1) * lowLayerDimFactor,
          lineWidth: 2.5,
        });
      }
    }
  } else if (preTopId === undefined && postTopId !== undefined) {
    const toPos =
      liveCardPos.get(postTopId) ?? findCardZonePos(sample.postState, zones, cardSize, postTopId);
    if (toPos) {
      drawCardHighlightFrame(ctx, toPos.x, toPos.y, cardSize, {
        color: '#f97316',
        alpha: t * (toPos.alpha ?? 1) * lowLayerDimFactor,
        lineWidth: 2.5,
      });
    }
  } else if (preTopId !== undefined && postTopId === undefined) {
    const fromPos =
      liveCardPos.get(preTopId) ?? findCardZonePos(sample.preState, zones, cardSize, preTopId);
    if (fromPos) {
      drawCardHighlightFrame(ctx, fromPos.x, fromPos.y, cardSize, {
        color: '#f97316',
        alpha: (1 - t) * (fromPos.alpha ?? 1) * lowLayerDimFactor,
        lineWidth: 2.5,
      });
    }
  } else if (preTopId !== undefined && postTopId !== undefined) {
    if (preTopId === postTopId) {
      const curPos =
        liveCardPos.get(postTopId) ?? findCardZonePos(sample.postState, zones, cardSize, postTopId);
      if (curPos) {
        drawCardHighlightFrame(ctx, curPos.x, curPos.y, cardSize, {
          color: '#f97316',
          alpha: (curPos.alpha ?? 1) * lowLayerDimFactor,
          lineWidth: 2.5,
        });
      }
    } else {
      const fromPos =
        findCardZonePos(sample.preState, zones, cardSize, preTopId) ?? liveCardPos.get(preTopId);
      const toPos =
        liveCardPos.get(postTopId) ?? findCardZonePos(sample.postState, zones, cardSize, postTopId);
      if (fromPos && toPos) {
        const curX = lerp(fromPos.x, toPos.x, t);
        const curY = lerp(fromPos.y, toPos.y, t);
        const alpha = lerp(fromPos.alpha ?? 1, toPos.alpha ?? 1, t) * lowLayerDimFactor;
        drawCardHighlightFrame(ctx, curX, curY, cardSize, {
          color: '#f97316',
          alpha,
          lineWidth: 2.5,
        });
      } else if (toPos) {
        drawCardHighlightFrame(ctx, toPos.x, toPos.y, cardSize, {
          color: '#f97316',
          alpha: t * (toPos.alpha ?? 1) * lowLayerDimFactor,
          lineWidth: 2.5,
        });
      } else if (fromPos) {
        drawCardHighlightFrame(ctx, fromPos.x, fromPos.y, cardSize, {
          color: '#f97316',
          alpha: (1 - t) * (fromPos.alpha ?? 1) * lowLayerDimFactor,
          lineWidth: 2.5,
        });
      }
    }
  }

  ctx.restore();

  // Layer 3: Normal draw blue/teal frames (solid, dims in Spotlight)
  for (const { item, drawX, drawY, hlAlpha } of resolvedTopFrames) {
    if (item.flightFrameKind === 'draw' && item.flightHighlight) {
      drawCardHighlightFrame(ctx, drawX, drawY, cardSize, {
        color: item.flightHighlight.color,
        alpha: hlAlpha * lowLayerDimFactor,
        lineWidth: item.flightHighlight.lineWidth,
        dashed: false,
      });
    }
  }

  // Layer 4: Spotlight white host frame (#ffffff, solid, full brightness, glides between cards on switch)
  const preSpot = getTopSpotlight(sample.preState);
  const postSpot = getTopSpotlight(sample.postState);

  const resolveCardPosForState = (instanceId: number, state: StageState): LiveCardRenderPos | null =>
    liveCardPos.get(instanceId) ?? findCardZonePos(state, zones, cardSize, instanceId);

  if (isStepComplete) {
    if (postSpot && postSpot.instanceId !== undefined) {
      const pos = resolveCardPosForState(postSpot.instanceId, sample.postState);
      if (pos) {
        drawCardHighlightFrame(ctx, pos.x, pos.y, cardSize, {
          color: '#ffffff',
          alpha: pos.alpha ?? 1,
          lineWidth: 2.5,
        });
      }
    }
  } else if (preSpot && postSpot) {
    if (preSpot.instanceId === postSpot.instanceId && postSpot.instanceId !== undefined) {
      const pos = resolveCardPosForState(postSpot.instanceId, sample.postState);
      if (pos) {
        drawCardHighlightFrame(ctx, pos.x, pos.y, cardSize, {
          color: '#ffffff',
          alpha: pos.alpha ?? 1,
          lineWidth: 2.5,
        });
      }
    } else if (preSpot.instanceId !== undefined && postSpot.instanceId !== undefined) {
      const fromPos =
        findCardZonePos(sample.preState, zones, cardSize, preSpot.instanceId) ??
        liveCardPos.get(preSpot.instanceId);
      const toPos =
        liveCardPos.get(postSpot.instanceId) ??
        findCardZonePos(sample.postState, zones, cardSize, postSpot.instanceId);
      if (fromPos && toPos) {
        drawCardHighlightFrame(ctx, lerp(fromPos.x, toPos.x, t), lerp(fromPos.y, toPos.y, t), cardSize, {
          color: '#ffffff',
          alpha: lerp(fromPos.alpha ?? 1, toPos.alpha ?? 1, t),
          lineWidth: 2.5,
        });
      } else {
        if (fromPos) {
          drawCardHighlightFrame(ctx, fromPos.x, fromPos.y, cardSize, {
            color: '#ffffff',
            alpha: (1 - t) * (fromPos.alpha ?? 1),
            lineWidth: 2.5,
          });
        }
        if (toPos) {
          drawCardHighlightFrame(ctx, toPos.x, toPos.y, cardSize, {
            color: '#ffffff',
            alpha: t * (toPos.alpha ?? 1),
            lineWidth: 2.5,
          });
        }
      }
    }
  } else {
    if (preSpot && preSpot.instanceId !== undefined) {
      const pos = resolveCardPosForState(preSpot.instanceId, sample.preState);
      if (pos) {
        drawCardHighlightFrame(ctx, pos.x, pos.y, cardSize, {
          color: '#ffffff',
          alpha: (1 - t) * (pos.alpha ?? 1),
          lineWidth: 2.5,
        });
      }
    }
    if (postSpot && postSpot.instanceId !== undefined) {
      const pos = resolveCardPosForState(postSpot.instanceId, sample.postState);
      if (pos) {
        drawCardHighlightFrame(ctx, pos.x, pos.y, cardSize, {
          color: '#ffffff',
          alpha: t * (pos.alpha ?? 1),
          lineWidth: 2.5,
        });
      }
    }
  }

  // Layer 5: Spotlight transfer frame (#9ca3af, dashed, full brightness)
  for (const { drawX, drawY, hlAlpha } of activeTransferFrames) {
    drawCardHighlightFrame(ctx, drawX, drawY, cardSize, {
      color: '#9ca3af',
      alpha: hlAlpha,
      lineWidth: 2.5,
      dashed: true,
    });
  }
  for (const { item, drawX, drawY, hlAlpha } of resolvedTopFrames) {
    if (item.flightFrameKind === 'spotlight_transfer' && item.flightHighlight) {
      drawCardHighlightFrame(ctx, drawX, drawY, cardSize, {
        color: '#9ca3af',
        alpha: hlAlpha,
        lineWidth: 2.5,
        dashed: true,
      });
    }
  }

  // Layer 6: Spotlight execution frame (#ffffff dashed, tracks direct child of stack-top Spotlight, full brightness)
  const preChildId = preSpot?.activeChildInstanceId;
  const postChildId = postSpot?.activeChildInstanceId;
  const isSwitchingSpotNode = Boolean(preSpot && postSpot && preSpot.nodeId !== postSpot.nodeId);

  if (isStepComplete) {
    if (postChildId !== undefined) {
      const pos = resolveCardPosForState(postChildId, sample.postState);
      if (pos) {
        drawCardHighlightFrame(ctx, pos.x, pos.y, cardSize, {
          color: '#ffffff',
          alpha: pos.alpha ?? 1,
          lineWidth: 2.5,
          dashed: true,
        });
      }
    }
  } else if (!isSwitchingSpotNode && preSpot && postSpot) {
    if (preChildId !== undefined && postChildId !== undefined) {
      if (preChildId === postChildId) {
        const pos = resolveCardPosForState(postChildId, sample.postState);
        if (pos) {
          drawCardHighlightFrame(ctx, pos.x, pos.y, cardSize, {
            color: '#ffffff',
            alpha: pos.alpha ?? 1,
            lineWidth: 2.5,
            dashed: true,
          });
        }
      } else {
        const fromPos =
          findCardZonePos(sample.preState, zones, cardSize, preChildId) ?? liveCardPos.get(preChildId);
        const toPos =
          liveCardPos.get(postChildId) ?? findCardZonePos(sample.postState, zones, cardSize, postChildId);
        if (fromPos && toPos) {
          drawCardHighlightFrame(ctx, lerp(fromPos.x, toPos.x, t), lerp(fromPos.y, toPos.y, t), cardSize, {
            color: '#ffffff',
            alpha: lerp(fromPos.alpha ?? 1, toPos.alpha ?? 1, t),
            lineWidth: 2.5,
            dashed: true,
          });
        } else {
          if (fromPos) {
            drawCardHighlightFrame(ctx, fromPos.x, fromPos.y, cardSize, {
              color: '#ffffff',
              alpha: (1 - t) * (fromPos.alpha ?? 1),
              lineWidth: 2.5,
              dashed: true,
            });
          }
          if (toPos) {
            drawCardHighlightFrame(ctx, toPos.x, toPos.y, cardSize, {
              color: '#ffffff',
              alpha: t * (toPos.alpha ?? 1),
              lineWidth: 2.5,
              dashed: true,
            });
          }
        }
      }
    } else if (postChildId !== undefined) {
      const toPos = resolveCardPosForState(postChildId, sample.postState);
      if (toPos) {
        drawCardHighlightFrame(ctx, toPos.x, toPos.y, cardSize, {
          color: '#ffffff',
          alpha: t * (toPos.alpha ?? 1),
          lineWidth: 2.5,
          dashed: true,
        });
      }
    } else if (preChildId !== undefined) {
      const fromPos = resolveCardPosForState(preChildId, sample.preState);
      if (fromPos) {
        drawCardHighlightFrame(ctx, fromPos.x, fromPos.y, cardSize, {
          color: '#ffffff',
          alpha: (1 - t) * (fromPos.alpha ?? 1),
          lineWidth: 2.5,
          dashed: true,
        });
      }
    }
  } else {
    // Switching Spotlight node (or entering/exiting Spotlight): do not overlay paused outer child's dashed frame onto the new nested Spotlight card
    if (preChildId !== undefined && preChildId !== postSpot?.instanceId) {
      const fromPos = resolveCardPosForState(preChildId, sample.preState);
      if (fromPos) {
        drawCardHighlightFrame(ctx, fromPos.x, fromPos.y, cardSize, {
          color: '#ffffff',
          alpha: (1 - t) * (fromPos.alpha ?? 1),
          lineWidth: 2.5,
          dashed: true,
        });
      }
    }
    if (postChildId !== undefined && postChildId !== preSpot?.instanceId) {
      const toPos = resolveCardPosForState(postChildId, sample.postState);
      if (toPos) {
        drawCardHighlightFrame(ctx, toPos.x, toPos.y, cardSize, {
          color: '#ffffff',
          alpha: t * (toPos.alpha ?? 1),
          lineWidth: 2.5,
          dashed: true,
        });
      }
    }
  }

  // Layer 7: Spotlight draw frame (#38bdf8, dashed, full brightness)
  for (const { item, drawX, drawY, hlAlpha } of resolvedTopFrames) {
    if (item.flightFrameKind === 'spotlight_draw' && item.flightHighlight) {
      drawCardHighlightFrame(ctx, drawX, drawY, cardSize, {
        color: '#38bdf8',
        alpha: hlAlpha,
        lineWidth: 2.5,
        dashed: true,
      });
    }
  }

  // Layer 8 (Highest): Red rejection frame (#f87171, solid, full brightness) + floating rejection tags
  for (const { item, drawX, drawY, hlAlpha } of resolvedTopFrames) {
    if (item.flightFrameKind === 'reject' && item.flightHighlight) {
      drawCardHighlightFrame(ctx, drawX, drawY, cardSize, {
        color: item.flightHighlight.color,
        alpha: hlAlpha,
        lineWidth: item.flightHighlight.lineWidth,
        dashed: false,
      });
    }
  }
  if (!isStepComplete) {
    for (const { item, localP, drawX, drawY } of activeTopFlights) {
      if (item.rejectReason === 'mana') {
        const tagAlpha = computeEphemeralTagAlpha(localP);
        const settleY = localP > 0.80 ? Math.round(((localP - 0.80) / 0.16) * 4) : 0;
        const tagText = localizeLabel(config.locale, '法力不足！', 'Not enough mana!');
        const drawTag = () =>
          drawFloatingCardTag(
            ctx,
            drawX + cardSize / 2,
            drawY + cardSize + 6 + settleY,
            tagText,
            tagAlpha,
            config,
          );
        if (overlays) {
          overlays.push(drawTag);
        } else {
          drawTag();
        }
      }
    }
  }

  // Layer 8 (Unclipped Top Overlay): Following Spotlight Info Box
  const resolveSpotAnchor = (spot: SpotlightFrame, stateForLookup: StageState): LiveCardRenderPos => {
    if (spot.instanceId !== undefined) {
      const pos =
        liveCardPos.get(spot.instanceId) ??
        findCardZonePos(stateForLookup, zones, cardSize, spot.instanceId);
      if (pos) return pos;
    }
    return { x: zones.hand.x + 8, y: zones.hand.y + 26, alpha: 1 };
  };

  if (preSpot || postSpot) {
    const scrollT = isStepComplete ? 1 : applyEasing(sample.progress, 'easeOutCubic');
    const drawOverlay = () => {
      if (isStepComplete) {
        if (postSpot) {
          drawSingleSpotlightInfoBox(
            ctx,
            resolveSpotAnchor(postSpot, sample.postState),
            cardSize,
            postSpot,
            null,
            1,
            1,
            0,
            config,
          );
        }
      } else if (preSpot && postSpot && preSpot.nodeId === postSpot.nodeId) {
        drawSingleSpotlightInfoBox(
          ctx,
          resolveSpotAnchor(postSpot, sample.postState),
          cardSize,
          postSpot,
          preSpot.entries,
          scrollT,
          1,
          0,
          config,
        );
      } else if (preSpot && postSpot) {
        const isSameCardEnter =
          preSpot.instanceId !== undefined &&
          preSpot.instanceId === postSpot.instanceId &&
          sample.activeOps.some((op) => op.type === 'enter_spotlight');
        const shakeX = isSameCardEnter
          ? Math.round(Math.sin(sample.progress * Math.PI * 10) * 14 * (1 - sample.progress * 0.6))
          : 0;
        const shakeY = isSameCardEnter
          ? Math.round(Math.cos(sample.progress * Math.PI * 10) * 2.5 * (1 - sample.progress * 0.7))
          : 0;
        drawMorphingSpotlightSwitchBox(
          ctx,
          resolveSpotAnchor(preSpot, sample.preState),
          resolveSpotAnchor(postSpot, sample.postState),
          cardSize,
          preSpot,
          postSpot,
          t,
          shakeX,
          config,
          shakeY,
        );
      } else {
        if (preSpot) {
          drawSingleSpotlightInfoBox(
            ctx,
            resolveSpotAnchor(preSpot, sample.preState),
            cardSize,
            preSpot,
            null,
            1,
            1 - t,
            t * 4,
            config,
          );
        }
        if (postSpot) {
          drawSingleSpotlightInfoBox(
            ctx,
            resolveSpotAnchor(postSpot, sample.postState),
            cardSize,
            postSpot,
            null,
            1,
            t,
            (1 - t) * 4,
            config,
          );
        }
      }
    };
    if (overlays) {
      overlays.push(drawOverlay);
    } else {
      drawOverlay();
    }
  }
}

interface DestroyingCardAnim {
  card: CardInstance;
  startPos: { x: number; y: number };
  startP: number;
  endP: number;
}

function getPreZoneList(
  state: StageState,
  zone: 'deck' | 'hand' | 'discarded' | 'alwaysCast',
): CardInstance[] {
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

function computeWaveWindow(index: number, total: number): { startP: number; endP: number } {
  if (total <= 1) return { startP: 0, endP: 1 };
  const totalStagger = Math.min(0.42, (total - 1) * 0.08);
  const itemSpan = 1 - totalStagger;
  const startP = (index / (total - 1)) * totalStagger;
  return { startP, endP: startP + itemSpan };
}

export function renderDeckFlowModule(
  ctx: MaeCanvasContext,
  rect: LayoutRect,
  sample: StepFrameSample,
  config: RenderConfig,
  sprites?: SpriteLoader,
  overlays?: Array<() => void>,
): void {
  const theme = resolveTheme(config);
  const title = localizeLabel(config.locale, '牌堆流转视图 (Discard / Hand / Deck)', 'Deck Flow (Discard / Hand / Deck)');
  const inner = drawModulePanel(ctx, rect, title, config, '#4ade80');
  const state = sample.completed ? sample.postState : sample.preState;
  const post = sample.postState;
  const hasAC = state.alwaysCasts.length > 0 || post.alwaysCasts.length > 0;
  const zones = computeZoneRects(inner, hasAC);
  // Strict integer multiple of Noita's 20x20 card frame (40px = 2x, 60px = 3x)
  const cardScale = inner.height >= 300 ? 3 : inner.height >= 100 ? 2 : 1;
  const cardSize = cardScale * 20;

  const flyingCards: FlyingCardAnim[] = [];
  const skipInstanceIds = new Set<number>();
  const destroyingCards: DestroyingCardAnim[] = [];

  if (!sample.completed && sample.progress < 1) {
    const t = applyEasing(sample.progress, sample.easing);
    for (const op of sample.activeOps) {
      if (op.type === 'add_always_cast') {
        const card = op.payload.card as CardInstance | undefined;
        if (card) {
          const acIdx = Math.max(
            0,
            sample.preState.alwaysCasts.findIndex((c) => c.actionId === card.actionId),
          );
          const srcRect = zones.alwaysCast ?? zones.deck;
          const foundDst = post.hand.findIndex((c) => c.instanceId === card.instanceId);
          const resolvedDstIdx = foundDst >= 0 ? foundDst : Math.max(0, post.hand.length - 1);
          flyingCards.push({
            card: { ...card, isAlwaysCast: true },
            srcRect,
            dstRect: zones.hand,
            fromPos: getCardPositionInZone(srcRect, acIdx, cardSize),
            toPos: getCardPositionInZone(zones.hand, resolvedDstIdx, cardSize),
            startP: 0,
            endP: 1,
            isWrap: false,
            isTopLayer: true,
            flightFrameKind: 'draw',
            flightHighlight: {
              color: op.highlightColor ?? theme.accentAlwaysCast,
              alpha: 1,
              lineWidth: 2.5,
            },
            rejectShake: false,
            rejectReason: null,
          });
        }
      } else if (op.type === 'draw_spell') {
        const fromIdx = Number(op.payload.fromIndex ?? 0);
        const toZone = (op.payload.toZone as 'hand' | 'discarded') ?? 'hand';
        const card = sample.preState.deck[fromIdx];
        if (card) {
          skipInstanceIds.add(card.instanceId);
          const targetRect = toZone === 'hand' ? zones.hand : zones.discarded;
          const targetIdx = Math.max(0, (toZone === 'hand' ? post.hand.length : post.discarded.length) - 1);
          flyingCards.push({
            card,
            srcRect: zones.deck,
            dstRect: targetRect,
            fromPos: getCardPositionInZone(zones.deck, fromIdx, cardSize),
            toPos: getCardPositionInZone(targetRect, targetIdx, cardSize),
            startP: 0,
            endP: 1,
            isWrap: false,
            isTopLayer: toZone === 'hand',
            flightFrameKind: toZone === 'hand' ? 'draw' : null,
            flightHighlight:
              toZone === 'hand'
                ? {
                    color: op.highlightColor ?? '#38bdf8',
                    alpha: 1,
                    lineWidth: 2.5,
                  }
                : null,
            rejectShake: false,
            rejectReason: null,
          });
        }
      } else if (op.type === 'move_card') {
        const fZone = op.payload.fromZone as keyof ZoneRects;
        const tZone = op.payload.toZone as keyof ZoneRects;
        const targetInstanceId =
          typeof op.payload.instanceId === 'number' ? op.payload.instanceId : undefined;
        const list =
          fZone === 'deck'
            ? sample.preState.deck
            : fZone === 'hand'
              ? sample.preState.hand
              : fZone === 'alwaysCast'
                ? sample.preState.alwaysCasts
                : sample.preState.discarded;
        let fIdx =
          targetInstanceId !== undefined
            ? list.findIndex((c) => c.instanceId === targetInstanceId)
            : -1;
        if (fIdx < 0) {
          fIdx = Number(op.payload.fromIndex ?? 0);
        }
        const card = list[fIdx];
        const srcRect = zones[fZone] ?? zones.deck;
        const dstRect = zones[tZone] ?? zones.discarded;
        if (card) {
          skipInstanceIds.add(card.instanceId);
          const dstList =
            tZone === 'deck' ? post.deck : tZone === 'hand' ? post.hand : post.discarded;
          const dstIdx = Math.max(0, dstList.findIndex((c) => c.instanceId === card.instanceId));
          const isDrawMove =
            typeof op.payload.isDraw === 'boolean'
              ? op.payload.isDraw
              : fZone === 'deck' && tZone === 'hand';
          const isSpotlightDraw = isDrawMove && Boolean(op.payload.spotlightDraw);
          const isSpotlightTransfer = !isDrawMove && Boolean(op.payload.spotlightTransfer);
          flyingCards.push({
            card,
            srcRect,
            dstRect,
            fromPos: getCardPositionInZone(srcRect, fIdx, cardSize),
            toPos: getCardPositionInZone(dstRect, dstIdx, cardSize),
            startP: 0,
            endP: 1,
            isWrap: Boolean(op.payload.isWrap),
            isTopLayer: isDrawMove,
            flightFrameKind: isSpotlightDraw
              ? 'spotlight_draw'
              : isSpotlightTransfer
                ? 'spotlight_transfer'
                : isDrawMove
                  ? 'draw'
                  : null,
            flightHighlight: isSpotlightDraw
              ? {
                  color: op.highlightColor ?? '#38bdf8',
                  alpha: 1,
                  lineWidth: 2.5,
                  dashed: true,
                }
              : isSpotlightTransfer
                ? {
                    color: '#9ca3af',
                    alpha: 1,
                    lineWidth: 2.5,
                    dashed: true,
                  }
                : isDrawMove
                  ? {
                      color: op.highlightColor ?? '#38bdf8',
                      alpha: 1,
                      lineWidth: 2.5,
                      dashed: false,
                    }
                  : null,
            rejectShake: false,
            rejectReason: null,
          });
        }
      } else if (op.type === 'bulk_card_transfer') {
        const items = Array.isArray(op.payload.items) ? (op.payload.items as BulkTransferItem[]) : [];
        const stepWrap = Boolean(op.payload.isWrap);
        const isSpotlightTransfer = Boolean(op.payload.spotlightTransfer);
        const resolvedEntries: Array<{
          item: BulkTransferItem;
          card: CardInstance;
        }> = [];
        for (const item of items) {
          const srcList = getPreZoneList(sample.preState, item.source);
          let card = srcList.find((c) => c.instanceId === item.instanceId);
          if (!card && item.fromIndex >= 0 && item.fromIndex < srcList.length) {
            card = srcList[item.fromIndex];
          }
          if (card) {
            resolvedEntries.push({ item, card });
          }
        }
        const total = resolvedEntries.length;
        for (let k = 0; k < total; k++) {
          const { item, card } = resolvedEntries[k];
          const { startP, endP } = computeWaveWindow(k, total);
          skipInstanceIds.add(card.instanceId);
          if (item.kind === 'move') {
            const srcRect = zones[item.source] ?? zones.deck;
            const dstRect = zones[item.dest] ?? zones.discarded;
            flyingCards.push({
              card,
              srcRect,
              dstRect,
              fromPos: getCardPositionInZone(srcRect, item.fromIndex, cardSize),
              toPos: getCardPositionInZone(dstRect, item.toIndex, cardSize),
              startP,
              endP,
              isWrap: Boolean(item.isWrap || stepWrap),
              isTopLayer: false,
              flightFrameKind: isSpotlightTransfer ? 'spotlight_transfer' : null,
              flightHighlight: isSpotlightTransfer
                ? {
                    color: '#9ca3af',
                    alpha: 1,
                    lineWidth: 2.5,
                    dashed: true,
                  }
                : null,
              rejectShake: false,
              rejectReason: null,
            });
          } else {
            destroyingCards.push({
              card,
              startPos: getCardPositionInZone(zones.hand, item.fromIndex, cardSize),
              startP,
              endP,
            });
          }
        }
      } else if (op.type === 'discard_hand') {
        const handCards = sample.preState.hand;
        const total = handCards.length;
        for (let k = 0; k < total; k++) {
          const card = handCards[k];
          const { startP, endP } = computeWaveWindow(k, total);
          skipInstanceIds.add(card.instanceId);
          if (card.isAlwaysCast) {
            destroyingCards.push({
              card,
              startPos: getCardPositionInZone(zones.hand, k, cardSize),
              startP,
              endP,
            });
          } else {
            const dstIdx = Math.max(0, post.discarded.findIndex((c) => c.instanceId === card.instanceId));
            flyingCards.push({
              card,
              srcRect: zones.hand,
              dstRect: zones.discarded,
              fromPos: getCardPositionInZone(zones.hand, k, cardSize),
              toPos: getCardPositionInZone(zones.discarded, dstIdx, cardSize),
              startP,
              endP,
              isWrap: false,
              isTopLayer: false,
              flightFrameKind: null,
              flightHighlight: null,
              rejectShake: false,
              rejectReason: null,
            });
          }
        }
      } else if (op.type === 'wrap_discard_to_deck') {
        const discCards = sample.preState.discarded;
        const total = discCards.length;
        for (let k = 0; k < total; k++) {
          const card = discCards[k];
          const { startP, endP } = computeWaveWindow(k, total);
          skipInstanceIds.add(card.instanceId);
          const dstIdx = Math.max(0, post.deck.findIndex((c) => c.instanceId === card.instanceId));
          flyingCards.push({
            card,
            srcRect: zones.discarded,
            dstRect: zones.deck,
            fromPos: getCardPositionInZone(zones.discarded, k, cardSize),
            toPos: getCardPositionInZone(zones.deck, dstIdx, cardSize),
            startP,
            endP,
            isWrap: true,
            isTopLayer: false,
            flightFrameKind: null,
            flightHighlight: null,
            rejectShake: false,
            rejectReason: null,
          });
        }
      } else if (op.type === 'reject_card') {
        const fIdx = Number(op.payload.fromIndex ?? 0);
        const card = sample.preState.deck[fIdx];
        if (card) {
          skipInstanceIds.add(card.instanceId);
          flyingCards.push({
            card,
            srcRect: zones.deck,
            dstRect: zones.discarded,
            fromPos: getCardPositionInZone(zones.deck, fIdx, cardSize),
            toPos: getCardPositionInZone(zones.discarded, Math.max(0, post.discarded.length - 1), cardSize),
            startP: 0,
            endP: 1,
            isWrap: false,
            isTopLayer: true,
            flightFrameKind: 'reject',
            flightHighlight: {
              color: op.highlightColor ?? '#f87171',
              alpha: 1,
              lineWidth: 2.5,
            },
            rejectShake: true,
            rejectReason: op.payload.reason === 'uses' ? 'uses' : 'mana',
          });
        }
      } else if (op.type === 'remove_always_cast' || op.type === 'remove_depleted_card') {
        const targetId = typeof op.payload.instanceId === 'number' ? op.payload.instanceId : undefined;
        let idx =
          targetId !== undefined
            ? sample.preState.hand.findIndex((c) => c.instanceId === targetId)
            : -1;
        if (idx < 0) {
          idx = sample.preState.hand.findIndex((c) =>
            op.type === 'remove_always_cast' ? c.isAlwaysCast : c.usesRemaining === 0 && !c.isAlwaysCast,
          );
        }
        if (idx >= 0) {
          const card = sample.preState.hand[idx];
          skipInstanceIds.add(card.instanceId);
          destroyingCards.push({
            card,
            startPos: getCardPositionInZone(zones.hand, idx, cardSize),
            startP: 0,
            endP: 1,
          });
        }
      }
    }

    const hasBackfill =
      zoneHasIndexShift(sample.preState.deck, post.deck, skipInstanceIds) ||
      zoneHasIndexShift(sample.preState.hand, post.hand, skipInstanceIds) ||
      zoneHasIndexShift(sample.preState.discarded, post.discarded, skipInstanceIds);

    if (flyingCards.length > 0 || destroyingCards.length > 0 || hasBackfill) {
      const t = applyEasing(sample.progress, sample.easing);
      const getDim = (id: number) => getCardDimAmount(sample, id, t);
      const liveCardPos = new Map<number, LiveCardRenderPos>();
      const recordLivePos = (instanceId: number, x: number, y: number) => {
        liveCardPos.set(instanceId, { x, y, alpha: 1 });
      };

      if (zones.alwaysCast) {
        drawZoneLane(
          ctx,
          zones.alwaysCast,
          localizeLabel(config.locale, '始终施放', 'Always Cast'),
          sample.preState.alwaysCasts,
          cardSize,
          sprites,
          config,
          theme.accentAlwaysCast,
          { showAlwaysCastBadge: false, showUsesBadge: false, onCardDrawn: recordLivePos, getCardDim: getDim },
        );
      }
      drawZoneLane(
        ctx,
        zones.deck,
        localizeLabel(config.locale, '牌库 Deck', 'Deck'),
        sample.preState.deck,
        cardSize,
        sprites,
        config,
        '#4ade80',
        { skipInstanceIds, postCards: post.deck, shiftT: t, onCardDrawn: recordLivePos, getCardDim: getDim },
      );
      drawZoneLane(
        ctx,
        zones.hand,
        localizeLabel(config.locale, '手牌 Hand', 'Hand'),
        sample.preState.hand,
        cardSize,
        sprites,
        config,
        '#38bdf8',
        { skipInstanceIds, postCards: post.hand, shiftT: t, onCardDrawn: recordLivePos, getCardDim: getDim },
      );
      drawZoneLane(
        ctx,
        zones.discarded,
        localizeLabel(config.locale, '弃牌 Discard', 'Discard'),
        sample.preState.discarded,
        cardSize,
        sprites,
        config,
        '#fb923c',
        { skipInstanceIds, postCards: post.discarded, shiftT: t, onCardDrawn: recordLivePos, getCardDim: getDim },
      );

      // 1. Cards still waiting in source slots before their staggered launch
      for (const item of destroyingCards) {
        if (sample.progress >= item.startP) continue;
        if (item.startPos.y + cardSize > zones.hand.y + zones.hand.height + 4) continue;
        liveCardPos.set(item.card.instanceId, { x: item.startPos.x, y: item.startPos.y, alpha: 1 });
        drawSpellCard(ctx, item.card, item.startPos.x, item.startPos.y, cardSize, sprites, config, {
          dimAmount: getDim(item.card.instanceId),
        });
      }
      for (const item of flyingCards) {
        if (sample.progress >= item.startP) continue;
        if (item.fromPos.y + cardSize > item.srcRect.y + item.srcRect.height + 4) continue;
        liveCardPos.set(item.card.instanceId, { x: item.fromPos.x, y: item.fromPos.y, alpha: 1 });
        drawSpellCard(ctx, item.card, item.fromPos.x, item.fromPos.y, cardSize, sprites, config, {
          dimAmount: getDim(item.card.instanceId),
        });
      }

      const baseFlights = flyingCards.filter((f) => !f.isTopLayer);
      const topLayerFlights = flyingCards.filter((f) => f.isTopLayer);

      // 2. Cards already landed in destination slots
      for (const item of flyingCards) {
        if (sample.progress < item.endP) continue;
        if (item.toPos.y + cardSize > item.dstRect.y + item.dstRect.height + 4) continue;
        liveCardPos.set(item.card.instanceId, { x: item.toPos.x, y: item.toPos.y, alpha: 1 });
        drawSpellCard(ctx, item.card, item.toPos.x, item.toPos.y, cardSize, sprites, config, {
          dimAmount: getDim(item.card.instanceId),
        });
      }

      // 3. Active upward float and fade-out for Always Cast copies & 0-use depleted cards
      const maxRisePx = Math.max(24, Math.round(cardSize * 0.7));
      for (const item of destroyingCards) {
        if (sample.progress < item.startP) continue;
        if (sample.progress >= item.endP) {
          liveCardPos.set(item.card.instanceId, {
            x: item.startPos.x,
            y: item.startPos.y - maxRisePx,
            alpha: 0,
          });
          continue;
        }
        const localP = Math.max(0, Math.min(1, (sample.progress - item.startP) / Math.max(1e-4, item.endP - item.startP)));
        const localT = applyEasing(localP, sample.easing);
        const risePx = Math.round(localT * maxRisePx);
        const fadeAlpha = Math.max(0, 1 - localT);
        liveCardPos.set(item.card.instanceId, {
          x: item.startPos.x,
          y: item.startPos.y - risePx,
          alpha: fadeAlpha,
        });
        drawSpellCard(
          ctx,
          item.card,
          item.startPos.x,
          item.startPos.y - risePx,
          cardSize,
          sprites,
          config,
          { alpha: fadeAlpha, dimAmount: getDim(item.card.instanceId) },
        );
      }

      // 4. Active non-top-layer flying cards (bulk transfers, discards, reloads)
      const activeBaseTransferFrames: ResolvedTransferFrame[] = [];
      for (const item of baseFlights) {
        if (sample.progress < item.startP || sample.progress >= item.endP) continue;
        const localP = Math.max(0, Math.min(1, (sample.progress - item.startP) / Math.max(1e-4, item.endP - item.startP)));
        const { drawX, drawY, flashUsesRed } = computeFlightStepPosition(item, localP, sample.easing);
        liveCardPos.set(item.card.instanceId, { x: drawX, y: drawY, alpha: 1 });
        drawSpellCard(ctx, item.card, drawX, drawY, cardSize, sprites, config, {
          flashUsesRed,
          dimAmount: getDim(item.card.instanceId),
        });
        if (item.flightFrameKind === 'spotlight_transfer' && item.flightHighlight) {
          activeBaseTransferFrames.push({
            item,
            drawX,
            drawY,
            hlAlpha: item.flightHighlight.alpha * computeDrawHighlightAlpha(localP),
          });
        }
      }

      // 4b. Pre-compute live positions for active top-layer flights before rendering highlight layers
      const activeTopFlights: ResolvedTopLayerFlight[] = [];
      for (const item of topLayerFlights) {
        if (sample.progress < item.startP || sample.progress >= item.endP) continue;
        const localP = Math.max(
          0,
          Math.min(1, (sample.progress - item.startP) / Math.max(1e-4, item.endP - item.startP)),
        );
        const { drawX, drawY, flashUsesRed } = computeFlightStepPosition(item, localP, sample.easing);
        liveCardPos.set(item.card.instanceId, { x: drawX, y: drawY, alpha: 1 });
        activeTopFlights.push({ item, localP, drawX, drawY, flashUsesRed });
      }

      // 5. Render strict 8-layer Z-ordered highlights
      renderDeckHighlightLayers(
        ctx,
        inner,
        zones,
        cardSize,
        sample,
        config,
        liveCardPos,
        activeTopFlights,
        sprites,
        overlays,
        activeBaseTransferFrames,
      );
      return;
    }
  }

  // Non-flight / completed state render
  const displayState = sample.completed ? sample.postState : sample.preState;
  const staticT = sample.completed ? 1 : applyEasing(sample.progress, sample.easing);
  const getStaticDim = (id: number) => getCardDimAmount(sample, id, staticT);
  const liveCardPos = new Map<number, LiveCardRenderPos>();
  const recordStaticPos = (instanceId: number, x: number, y: number) => {
    liveCardPos.set(instanceId, { x, y, alpha: 1 });
  };

  if (zones.alwaysCast) {
    drawZoneLane(
      ctx,
      zones.alwaysCast,
      localizeLabel(config.locale, '始终施放', 'Always Cast'),
      displayState.alwaysCasts,
      cardSize,
      sprites,
      config,
      theme.accentAlwaysCast,
      { showAlwaysCastBadge: false, showUsesBadge: false, onCardDrawn: recordStaticPos, getCardDim: getStaticDim },
    );
  }
  drawZoneLane(
    ctx,
    zones.deck,
    localizeLabel(config.locale, '牌库 Deck', 'Deck'),
    displayState.deck,
    cardSize,
    sprites,
    config,
    '#4ade80',
    { onCardDrawn: recordStaticPos, getCardDim: getStaticDim },
  );
  drawZoneLane(
    ctx,
    zones.hand,
    localizeLabel(config.locale, '手牌 Hand', 'Hand'),
    displayState.hand,
    cardSize,
    sprites,
    config,
    '#38bdf8',
    { onCardDrawn: recordStaticPos, getCardDim: getStaticDim },
  );
  drawZoneLane(
    ctx,
    zones.discarded,
    localizeLabel(config.locale, '弃牌 Discard', 'Discard'),
    displayState.discarded,
    cardSize,
    sprites,
    config,
    '#fb923c',
    { onCardDrawn: recordStaticPos, getCardDim: getStaticDim },
  );

  renderDeckHighlightLayers(
    ctx,
    inner,
    zones,
    cardSize,
    sample,
    config,
    liveCardPos,
    [],
    sprites,
    overlays,
  );
}
