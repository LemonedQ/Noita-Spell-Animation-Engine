import { applyEasing, lerp } from '../engine/easing.js';
import type { TranslationStore } from '../assets/translations.js';
import type {
  ActiveActionFrame,
  CardInstance,
  LayoutRect,
  MaeCanvasContext,
  RenderConfig,
  SpellDefinition,
  SpriteLoader,
  StepFrameSample,
} from '../types/index.js';
import {
  drawModulePanel,
  drawSpellCard,
  getMonoFont,
  localizeLabel,
} from './drawUtils.js';

export function computeEvalStackScroll(
  count: number,
  viewportHeight: number,
  itemHeight: number,
  topPad: number,
  bottomPad: number,
): number {
  const viewH = Math.max(itemHeight, viewportHeight - topPad - bottomPad);
  const totalH = count * itemHeight;
  return Math.max(0, totalH - viewH);
}

function buildFrameCard(
  frame: ActiveActionFrame,
  catalogMap?: Map<string, SpellDefinition>,
  fallbackCards?: ReadonlyMap<string, CardInstance>,
): CardInstance {
  const def = catalogMap?.get(frame.actionId);
  const fallback = fallbackCards?.get(frame.actionId);
  const sprite =
    def?.sprite ||
    fallback?.sprite ||
    `data/ui_gfx/gun_actions/${frame.actionId.toLowerCase()}.png`;
  return {
    instanceId: frame.instanceId ?? 0,
    actionId: frame.actionId,
    deckIndex: 0,
    usesRemaining: -1,
    isAlwaysCast: frame.edgeType === 'always_cast',
    sprite,
    type: def?.type ?? fallback?.type ?? 0,
    mana: def?.mana ?? fallback?.mana ?? 0,
  };
}

export function renderEvalStackModule(
  ctx: MaeCanvasContext,
  rect: LayoutRect,
  sample: StepFrameSample,
  config: RenderConfig,
  sprites?: SpriteLoader,
  catalogMap?: Map<string, SpellDefinition>,
  _translations?: TranslationStore,
): void {
  const title = localizeLabel(config.locale, '评估栈', 'Eval Stack');
  const inner = drawModulePanel(ctx, rect, title, config, '#f59e0b');

  const preStack = sample.preState.activeActionStack;
  const postStack = sample.postState.activeActionStack;

  // Header depth counter aligned inside the 28px module title strip
  if (postStack.length > 0 && rect.width >= 90) {
    ctx.save();
    ctx.fillStyle = '#f59e0b';
    ctx.font = getMonoFont(11, config, 'bold');
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(postStack.length), rect.x + rect.width - 10, rect.y + 14);
    ctx.restore();
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(inner.x, inner.y, inner.width, inner.height);
  ctx.clip();

  const pushOp = !sample.completed
    ? sample.activeOps.find((op) => op.type === 'push_active_action')
    : undefined;
  const popOp = !sample.completed
    ? sample.activeOps.find((op) => op.type === 'pop_active_action')
    : undefined;

  const isPushing = Boolean(pushOp && postStack.length > preStack.length);
  const isPopping = Boolean(popOp && preStack.length > postStack.length);

  if (postStack.length === 0 && !isPopping) {
    ctx.restore();
    return;
  }

  const cardSize = inner.width >= 52 ? 40 : 20;
  const itemH = cardSize >= 40 ? 48 : 26;
  const topPad = 24;
  const bottomPad = 6;
  const slideDist = 26;

  const t = sample.completed ? 1 : applyEasing(sample.progress, sample.easing);
  const preScroll = computeEvalStackScroll(preStack.length, inner.height, itemH, topPad, bottomPad);
  const postScroll = computeEvalStackScroll(postStack.length, inner.height, itemH, topPad, bottomPad);
  const scrollOffset = sample.completed ? postScroll : lerp(preScroll, postScroll, t);

  const slotY = (idx: number, scroll: number) =>
    inner.y + inner.height - bottomPad - (idx + 1) * itemH + scroll;

  const preSpots = sample.preState.spotlightStack ?? [];
  const postSpots = sample.postState.spotlightStack ?? [];
  const preSpotNodeIds = new Set(preSpots.map((s) => s.nodeId));
  const postSpotNodeIds = new Set(postSpots.map((s) => s.nodeId));
  const preActiveChildNodeId = preSpots.length > 0 ? preSpots[preSpots.length - 1].activeChildNodeId : undefined;
  const postActiveChildNodeId = postSpots.length > 0 ? postSpots[postSpots.length - 1].activeChildNodeId : undefined;
  const fallbackCardByAction = new Map<string, CardInstance>();
  for (const st of [sample.postState, sample.preState]) {
    for (const c of [...st.deck, ...st.hand, ...st.discarded, ...st.alwaysCasts]) {
      if (c.actionId && c.sprite && !fallbackCardByAction.has(c.actionId)) {
        fallbackCardByAction.set(c.actionId, c);
      }
    }
  }

  const drawStackFrame = (
    frame: ActiveActionFrame,
    idx: number,
    y: number,
    alpha: number,
    highlightAlpha: number,
    isTopHighlight: boolean,
    spotIds: Set<string>,
    activeChildId: string | undefined,
  ) => {
    if (alpha <= 0.01) return;
    if (y + itemH < inner.y - 6 || y > inner.y + inner.height + 6) return;

    const isSpot = spotIds.has(frame.nodeId);
    const isDirectChild = !isSpot && Boolean(activeChildId && frame.nodeId === activeChildId);

    const hlColor = isSpot || isDirectChild ? '#ffffff' : '#f97316';
    const hlAlpha = isSpot || isDirectChild ? 1 : highlightAlpha;
    const hlLineWidth = isSpot || isDirectChild || isTopHighlight ? 2.5 : 2;
    const hlDashed = isDirectChild;

    const card = buildFrameCard(frame, catalogMap, fallbackCardByAction);
    const hasDepthTag = inner.width >= 72;
    const cardX = Math.round(inner.x + (inner.width - cardSize) / 2 + (hasDepthTag ? 5 : 0));
    const cardY = Math.round(y);

    drawSpellCard(ctx, card, cardX, cardY, cardSize, sprites, config, {
      alpha,
      highlightColor: hlColor,
      highlightAlpha: hlAlpha,
      highlightLineWidth: hlLineWidth,
      highlightDashed: hlDashed,
      showUsesBadge: false,
      showAlwaysCastBadge: card.isAlwaysCast,
    });

    if (hasDepthTag) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.fillStyle = isSpot || isDirectChild ? '#ffffff' : isTopHighlight ? '#f97316' : '#64748b';
      ctx.font = getMonoFont(10, config, isSpot || isDirectChild || isTopHighlight ? 'bold' : 'normal');
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(idx + 1), inner.x + 2, cardY + cardSize / 2);
      ctx.restore();
    }
  };

  if (isPushing) {
    const newTopIdx = postStack.length - 1;
    const prevTopIdx = newTopIdx - 1;
    for (let i = 0; i < newTopIdx; i++) {
      const y = slotY(i, scrollOffset);
      const hlAlpha = i === prevTopIdx ? lerp(1, 0.28, t) : 0.28;
      drawStackFrame(postStack[i], i, y, 1, hlAlpha, false, postSpotNodeIds, postActiveChildNodeId);
    }
    const targetTopY = slotY(newTopIdx, postScroll);
    const pushY = lerp(targetTopY - slideDist, targetTopY, t);
    drawStackFrame(postStack[newTopIdx], newTopIdx, pushY, t, 1, true, postSpotNodeIds, postActiveChildNodeId);
  } else if (isPopping) {
    const popNodeId = typeof popOp?.payload.nodeId === 'string' ? popOp.payload.nodeId : '';
    let popIdx = popNodeId ? preStack.findIndex((f) => f.nodeId === popNodeId) : -1;
    if (popIdx < 0) popIdx = preStack.length - 1;

    const newTopIdx = postStack.length - 1;
    for (let i = 0; i < postStack.length; i++) {
      const y = slotY(i, scrollOffset);
      const isNewTop = i === newTopIdx;
      const hlAlpha = isNewTop ? lerp(0.28, 1, t) : 0.28;
      drawStackFrame(postStack[i], i, y, 1, hlAlpha, isNewTop, postSpotNodeIds, postActiveChildNodeId);
    }

    const startPopY = slotY(popIdx, preScroll);
    const popY = lerp(startPopY, startPopY - slideDist, t);
    drawStackFrame(preStack[popIdx], popIdx, popY, 1 - t, 1, true, preSpotNodeIds, preActiveChildNodeId);
  } else {
    const topIdx = postStack.length - 1;
    for (let i = 0; i < postStack.length; i++) {
      const isTop = i === topIdx;
      drawStackFrame(
        postStack[i],
        i,
        slotY(i, postScroll),
        1,
        isTop ? 1 : 0.28,
        isTop,
        postSpotNodeIds,
        postActiveChildNodeId,
      );
    }
  }

  // Subtle top-anchored scrollbar indicator when stack overflows viewport
  const activeCount = Math.max(preStack.length, postStack.length);
  const viewH = Math.max(itemH, inner.height - topPad - bottomPad);
  const totalH = activeCount * itemH;
  if (totalH > viewH) {
    const trackX = inner.x + inner.width - 3;
    const trackY = inner.y + topPad;
    const trackH = viewH;
    ctx.fillStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.fillRect(Math.round(trackX), Math.round(trackY), 2, Math.round(trackH));

    const thumbH = Math.max(18, Math.round((viewH / totalH) * trackH));
    ctx.fillStyle = 'rgba(245, 158, 11, 0.72)';
    ctx.fillRect(Math.round(trackX), Math.round(trackY), 2, thumbH);
  }

  ctx.restore();
}
