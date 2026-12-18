import { describe, expect, it } from 'vitest';
import {
  applyStepOpsToState,
  buildSceneTimeline,
  compileWandTrace,
  computeEvalStackScroll,
  computeEvalTreeAnchorScrollY,
  computeEvalTreeScrollY,
  computeModuleLayouts,
  CONFUSION_FALLBACK_SPRITE,
  createDefaultRenderConfig,
  createInitialStageState,
  defineScene,
  detectEvalTreeFoldTransition,
  flattenCompressedTreeRows,
  formatCompressedTreeText,
  measureCompressedTreeCanvas,
  NOLLA_FALLBACK_SPRITE,
  opAddAlwaysCast,
  opRemoveAlwaysCast,
  renderFrame,
  renderFullCompressedTree,
  renderSampleToPngBuffer,
  resolveAssetPaths,
  resolveProjectileIconInfo,
  resolveTreeNodeTarget,
  simulateWand,
  TranslationStore,
  type CastStateSnapshot,
  type CompressedTreeNode,
  type MaeCanvasContext,
  type StepFrameSample,
} from '../src/index.js';

function createMockCanvasContext(width = 1280, height = 720): {
  ctx: MaeCanvasContext;
  calls: string[];
  fills: Array<{ kind: 'fill' | 'fillRect'; fillStyle: string; globalAlpha: number; x?: number; y?: number; w?: number; h?: number }>;
  fillTexts: Array<{ text: string; x: number; y: number; fillStyle: string; globalAlpha: number }>;
  strokes: Array<{ strokeStyle: string; lineWidth: number; globalAlpha: number; lineDash: number[]; x?: number; y?: number; w?: number; h?: number }>;
  drawImages: Array<{ globalAlpha: number; dx: number; dy: number }>;
} {
  const calls: string[] = [];
  const fills: Array<{ kind: 'fill' | 'fillRect'; fillStyle: string; globalAlpha: number; x?: number; y?: number; w?: number; h?: number }> = [];
  const fillTexts: Array<{ text: string; x: number; y: number; fillStyle: string; globalAlpha: number }> = [];
  const strokes: Array<{ strokeStyle: string; lineWidth: number; globalAlpha: number; lineDash: number[]; x?: number; y?: number; w?: number; h?: number }> = [];
  const drawImages: Array<{ globalAlpha: number; dx: number; dy: number }> = [];
  let lastRect: { x: number; y: number; w: number; h: number } | undefined;
  let currentDash: number[] = [];
  const stateStack: Array<{
    fillStyle: string;
    strokeStyle: string;
    lineWidth: number;
    globalAlpha: number;
    lineDash: number[];
  }> = [];
  const ctx: MaeCanvasContext = {
    canvas: { width, height },
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'top',
    globalAlpha: 1,
    imageSmoothingEnabled: true,
    setLineDash: (segments: number[]) => {
      currentDash = [...segments];
    },
    save: () => {
      calls.push('save');
      stateStack.push({
        fillStyle: String(ctx.fillStyle),
        strokeStyle: String(ctx.strokeStyle),
        lineWidth: ctx.lineWidth,
        globalAlpha: ctx.globalAlpha,
        lineDash: [...currentDash],
      });
    },
    restore: () => {
      calls.push('restore');
      const prev = stateStack.pop();
      if (prev) {
        ctx.fillStyle = prev.fillStyle;
        ctx.strokeStyle = prev.strokeStyle;
        ctx.lineWidth = prev.lineWidth;
        ctx.globalAlpha = prev.globalAlpha;
        currentDash = [...prev.lineDash];
      }
    },
    translate: () => {},
    scale: () => {},
    beginPath: () => {
      lastRect = undefined;
    },
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    bezierCurveTo: () => {},
    quadraticCurveTo: () => {},
    arc: () => {},
    rect: (x: number, y: number, w: number, h: number) => {
      lastRect = { x, y, w, h };
    },
    roundRect: () => {},
    clip: () => {},
    fill: () => {
      calls.push('fill');
      fills.push({ kind: 'fill', fillStyle: String(ctx.fillStyle), globalAlpha: ctx.globalAlpha, ...lastRect });
    },
    stroke: () => {
      calls.push('stroke');
      strokes.push({
        strokeStyle: String(ctx.strokeStyle),
        lineWidth: ctx.lineWidth,
        globalAlpha: ctx.globalAlpha,
        lineDash: [...currentDash],
        ...lastRect,
      });
    },
    clearRect: () => calls.push('clearRect'),
    fillRect: (x: number, y: number, w: number, h: number) => {
      calls.push('fillRect');
      fills.push({ kind: 'fillRect', fillStyle: String(ctx.fillStyle), globalAlpha: ctx.globalAlpha, x, y, w, h });
    },
    strokeRect: () => calls.push('strokeRect'),
    fillText: (text: string, x: number, y: number) => {
      calls.push(`text:${text}`);
      fillTexts.push({ text, x, y, fillStyle: String(ctx.fillStyle), globalAlpha: ctx.globalAlpha });
    },
    measureText: (text: string) => ({ width: text.length * 7 }),
    drawImage: (_img, dx, dy) => {
      calls.push('drawImage');
      drawImages.push({ globalAlpha: ctx.globalAlpha, dx, dy });
    },
  };
  return { ctx, calls, fills, fillTexts, strokes, drawImages };
}

describe('StepTimeline, Atomic Primitives, Modules & Renderer', () => {
  it('executes standalone defineScene with drawSpell, parallel, and integer step snapping', async () => {
    const scene = defineScene(async (ctx) => {
      ctx.stage.setVisibleModules(['deckFlow', 'evalTree']);
      ctx.stage.initDeck(['BURST_3', 'DAMAGE', 'LIGHT_BULLET']);

      await ctx.anim.growTreeNode({
        rowId: 'cast_1',
        parentRowId: null,
        actionId: 'CAST_ROOT',
        edgeType: 'root',
      });

      await ctx.anim.parallel(
        ctx.anim.drawSpell({ fromIndex: 0 }),
        ctx.anim.growTreeNode({
          rowId: 'n1',
          parentRowId: 'cast_1',
          actionId: 'BURST_3',
          edgeType: 'draw',
        }),
      );

      await ctx.anim.discardHand();
      await ctx.anim.wrapDiscardToDeck();
    });

    const timeline = await buildSceneTimeline(scene, { pacing: 'normal' });
    expect(timeline.totalSteps).toBe(4);

    // Step 0: initial deck has 3 cards
    const s0 = timeline.getStepCompletedState(0);
    expect(s0.deck.length).toBe(3);
    expect(s0.hand.length).toBe(0);

    // Step 2: parallel drew BURST_3 AND grew tree node n1
    const s2 = timeline.getStepCompletedState(2);
    expect(s2.deck.length).toBe(2);
    expect(s2.hand.map((c) => c.actionId)).toEqual(['BURST_3']);
    expect(s2.compressedTrees[0].children[0].actionId).toBe('BURST_3');

    // Step 4: wrapped discard back to deck
    const s4 = timeline.getStepCompletedState(4);
    expect(s4.discarded.length).toBe(0);
    expect(s4.deck.length).toBe(3);

    // Frame plan strictly maps step range [2, 3]
    const plan = timeline.getFramePlanForRange(2, 3, 60);
    expect(plan.length).toBeGreaterThan(10);
    expect(plan.every((p) => p.stepIndex === 2 || p.stepIndex === 3)).toBe(true);
  });

  it('compiles a real wand trace with user hooks and renders 1..5 module combinations', async () => {
    const trace = await simulateWand(
      {
        actionsPerRound: 1,
        manaMax: 500,
        spells: [{ id: 'DIVIDE_4' }, { id: 'LIGHT_BULLET' }],
      },
      {},
      { maxCasts: 1 },
    );

    let hookTriggered = 0;
    const timeline = await buildSceneTimeline(async (ctx) => {
      await compileWandTrace(ctx, trace, {
        modules: ['deckFlow', 'evalTree', 'castState', 'projectiles', 'envParams'],
        hooks: {
          afterEvent: async (ev) => {
            if (ev.type === 'cast_done') {
              hookTriggered += 1;
              await ctx.anim.focusRegion('evalTree', { scale: 1.1 });
              await ctx.anim.resetCamera();
            }
          },
        },
      });
    });

    expect(hookTriggered).toBe(1);
    expect(timeline.totalSteps).toBeGreaterThan(trace.totalSteps);

    const sample = timeline.evaluateStepFrame(Math.max(1, timeline.totalSteps - 2), 0.5);

    // Test responsive layouts for 1, 2, 3, 4, 5 modules + manual override
    for (const count of [1, 2, 3, 4, 5] as const) {
      const allMods = ['deckFlow', 'evalTree', 'castState', 'projectiles', 'envParams'] as const;
      const subset = allMods.slice(0, count);
      const layouts = computeModuleLayouts(1280, 720, [...subset], {
        evalTree: { x: '10%', width: 500 },
      });
      for (const m of subset) {
        expect(layouts[m]).toBeDefined();
        expect(layouts[m]!.width).toBeGreaterThan(0);
        expect(layouts[m]!.height).toBeGreaterThan(0);
      }

      const { ctx, calls } = createMockCanvasContext(1280, 720);
      const cfg = createDefaultRenderConfig({
        modules: [...subset],
        background: count === 1 ? 'transparent' : '#0f1117',
      });
      renderFrame(ctx, { ...sample, postState: { ...sample.postState, visibleModules: [...subset] } }, cfg, {
        totalSteps: timeline.totalSteps,
      });
      if (count === 1) {
        expect(calls).toContain('clearRect');
      } else {
        expect(calls).toContain('fillRect');
      }
      expect(calls.some((c) => c.startsWith('text:'))).toBe(true);
    }
  });

  it('centers active row in EvalTree viewport and exports full compressed tree (PNG & text)', () => {
    const children: CompressedTreeNode[] = Array.from({ length: 20 }, (_, i) => ({
      rowId: `r${i + 1}`,
      parentRowId: 'cast_1',
      actionId: 'LIGHT_BULLET',
      castNumber: 1,
      edgeType: 'divide',
      repeatCount: i === 5 ? 10 : 1,
      stepIndices: [i + 2],
      signature: `sig_${i}`,
      children: [],
    }));
    const trees: CompressedTreeNode[] = [
      {
        rowId: 'cast_1',
        parentRowId: null,
        actionId: 'CAST_ROOT',
        castNumber: 1,
        edgeType: 'root',
        repeatCount: 1,
        stepIndices: [1],
        signature: 'cast_1',
        children,
      },
    ];

    const rows = flattenCompressedTreeRows(trees);
    const rowHeight = 26;
    const viewportHeight = 200;
    // Row 10 center = 10 * 26 + 13 = 273; centered scrollY = 273 - 100 = 173
    const scrollY = computeEvalTreeScrollY(rows, 'r10', viewportHeight, rowHeight);
    expect(scrollY).toBe(173);

    // Compressed text formatting
    const txt = formatCompressedTreeText(trees, { locale: 'zh-cn', truncated: true });
    expect(txt).toContain('× 10');
    expect(txt).toContain('截断');

    // Full compressed tree render (transparent + solid)
    const metrics = measureCompressedTreeCanvas(trees, { truncated: true });
    expect(metrics.rows.length).toBe(21);
    expect(metrics.height).toBeGreaterThan(600);

    const mockTrans = createMockCanvasContext(metrics.width, metrics.height);
    renderFullCompressedTree(mockTrans.ctx, trees, { background: 'transparent', truncated: true });
    expect(mockTrans.calls).toContain('clearRect');
    expect(mockTrans.calls.some((c) => c.includes('× 10'))).toBe(true);

    const mockSolid = createMockCanvasContext(metrics.width, metrics.height);
    renderFullCompressedTree(mockSolid.ctx, trees, { background: '#111827' });
    expect(mockSolid.calls).toContain('fillRect');
  });

  it('animates always-cast fly-in, ephemeral mana/uses rejection tags, backfill, and AC fade-out', async () => {
    const baseAc = {
      instanceId: 1,
      actionId: 'MANA_REDUCE',
      deckIndex: 0,
      usesRemaining: -1,
      isAlwaysCast: true,
      sprite: '',
      type: 2,
      mana: -30,
    };
    const state0 = createInitialStageState({
      alwaysCasts: [baseAc],
      hand: [
        { ...baseAc, instanceId: 50 },
        { ...baseAc, instanceId: 51 },
      ],
    });
    const afterTargetedRemove = applyStepOpsToState(
      state0,
      [opRemoveAlwaysCast(0, 51, 'MANA_REDUCE')],
      1,
    );
    expect(afterTargetedRemove.hand.map((c) => c.instanceId)).toEqual([50]);
    expect(afterTargetedRemove.alwaysCasts).toHaveLength(1);

    const afterAddAc = applyStepOpsToState(
      createInitialStageState({ alwaysCasts: [baseAc] }),
      [opAddAlwaysCast('MANA_REDUCE', 60, baseAc)],
      1,
    );
    expect(afterAddAc.alwaysCasts).toHaveLength(1);
    expect(afterAddAc.hand.map((c) => c.instanceId)).toEqual([60]);

    const scene = defineScene(async (ctx) => {
      ctx.stage.setVisibleModules(['deckFlow', 'castState']);
      ctx.stage.setWandMeta({ manaMax: 100 });
      ctx.stage.initDeck(
        [
          { instanceId: 2, actionId: 'NUKE_GIGA', deckIndex: 0, usesRemaining: 0, isAlwaysCast: false, sprite: '', type: 0, mana: 500 },
          { instanceId: 3, actionId: 'RESET', deckIndex: 1, usesRemaining: -1, isAlwaysCast: false, sprite: '', type: 6, mana: 20 },
          { instanceId: 4, actionId: 'LIGHT_BULLET', deckIndex: 2, usesRemaining: -1, isAlwaysCast: false, sprite: '', type: 0, mana: 10 },
        ],
        [baseAc],
      );
      await ctx.anim.parallel(
        ctx.anim.addAlwaysCast({ actionId: 'MANA_REDUCE', instanceId: 50 }),
        ctx.anim.setMana({ mana: 130, manaMax: 100 }),
      );
      await ctx.anim.rejectCard({ fromIndex: 0, reason: 'uses', actionId: 'NUKE_GIGA' });
      await ctx.anim.rejectCard({ fromIndex: 0, reason: 'mana', actionId: 'RESET' });
      await ctx.anim.removeAlwaysCast({ index: 0 });
    });

    const timeline = await buildSceneTimeline(scene, { pacing: 'normal' });
    const acAdded = timeline.getStepCompletedState(1);
    expect(acAdded.alwaysCasts).toHaveLength(1);
    expect(acAdded.hand.map((c) => c.instanceId)).toEqual([50]);

    const acRemoved = timeline.getStepCompletedState(4);
    expect(acRemoved.hand).toHaveLength(0);
    expect(acRemoved.alwaysCasts).toHaveLength(1);

    const cfgZh = createDefaultRenderConfig({ modules: ['deckFlow', 'castState'], locale: 'zh-cn' });
    const cfgEn = createDefaultRenderConfig({ modules: ['deckFlow', 'castState'], locale: 'en' });

    // AC badge: NOT drawn when AC card is only inside Always Cast lane (step 0 & step 4), drawn once when copied to Hand (step 1)
    const mockStep0 = createMockCanvasContext();
    renderFrame(mockStep0.ctx, timeline.evaluateStepFrame(0, 1), cfgEn);
    expect(mockStep0.fillTexts.some((t) => t.text === 'AC')).toBe(false);
    expect(mockStep0.fillTexts.some((t) => t.text === '∞')).toBe(false);

    const mockStep1Done = createMockCanvasContext();
    renderFrame(mockStep1Done.ctx, timeline.evaluateStepFrame(1, 1), cfgEn);
    const acBadges = mockStep1Done.fillTexts.filter((t) => t.text === 'AC');
    expect(acBadges).toHaveLength(1);
    expect(mockStep1Done.fillTexts.some((t) => t.text === '∞')).toBe(false);
    expect(mockStep1Done.fills.some((f) => f.fillStyle === '#2dd4bf')).toBe(true);

    const mockStep4Done = createMockCanvasContext();
    renderFrame(mockStep4Done.ctx, timeline.evaluateStepFrame(4, 1), cfgEn);
    expect(mockStep4Done.fillTexts.some((t) => t.text === 'AC')).toBe(false);

    // Mana bar interpolates mid-step and flashes white-to-blue on overcap (100 -> 130 / 100)
    const midManaSurge = timeline.evaluateStepFrame(1, 0.5);
    const mockSurge = createMockCanvasContext();
    renderFrame(mockSurge.ctx, midManaSurge, cfgZh);
    const manaCall = mockSurge.calls.find((c) => c.startsWith('text:MANA: '));
    expect(manaCall).toBeDefined();
    const interpolatedMana = Number(manaCall!.match(/MANA:\s*(\d+)/)?.[1]);
    expect(interpolatedMana).toBeGreaterThan(100);
    expect(interpolatedMana).toBeLessThan(130);

    // 0-use card emits no "用光了！" tag
    const midUses = timeline.evaluateStepFrame(2, 0.45);
    const mockUses = createMockCanvasContext();
    renderFrame(mockUses.ctx, midUses, cfgZh);
    expect(mockUses.calls).not.toContain('text:用光了！');
    expect(mockUses.calls).not.toContain('text:Out of uses!');

    // Mana rejection: hard-blink red flash (ON at 0.10/0.70, OFF at 0.25) with no rgba smooth blend
    const mockManaOn = createMockCanvasContext();
    renderFrame(mockManaOn.ctx, timeline.evaluateStepFrame(3, 0.10), cfgZh);
    expect(mockManaOn.fills.some((f) => f.fillStyle === '#dc2626')).toBe(true);
    expect(mockManaOn.fills.some((f) => f.fillStyle === '#ef4444')).toBe(true);
    expect(mockManaOn.fills.some((f) => f.fillStyle.startsWith('rgba(220, 38, 38'))).toBe(false);

    const mockManaOff = createMockCanvasContext();
    renderFrame(mockManaOff.ctx, timeline.evaluateStepFrame(3, 0.25), cfgZh);
    expect(mockManaOff.fills.some((f) => f.fillStyle === '#ef4444')).toBe(false);
    expect(mockManaOff.fills.some((f) => f.fillStyle === '#2563eb')).toBe(true);

    // Mana rejection tag holds longer (both 0.45 and 0.75) and disappears cleanly before completion (0.97)
    const midMana = timeline.evaluateStepFrame(3, 0.45);
    const mockMana = createMockCanvasContext();
    renderFrame(mockMana.ctx, midMana, cfgZh);
    expect(mockMana.calls).toContain('text:法力不足！');

    // Verify overlay pass order + exact card centering (Discard slot 1 centers at x = 98)
    const mockManaEnOverlay = createMockCanvasContext();
    renderFrame(mockManaEnOverlay.ctx, timeline.evaluateStepFrame(3, 0.75), cfgEn);
    const tagIdx = mockManaEnOverlay.fillTexts.findIndex((t) => t.text === 'Not enough mana!');
    expect(tagIdx).toBe(mockManaEnOverlay.fillTexts.length - 1);
    expect(mockManaEnOverlay.fillTexts[tagIdx].x).toBe(98);

    // Also verify unclamped centering on Discard slot 0 (center x = 52, tag left = -12 < border x = 24)
    const slot0RejectTimeline = await buildSceneTimeline(async (ctx) => {
      ctx.stage.setVisibleModules(['deckFlow', 'castState']);
      ctx.stage.initDeck([
        { instanceId: 10, actionId: 'RESET', deckIndex: 0, usesRemaining: -1, isAlwaysCast: false, sprite: '', type: 6, mana: 20 },
      ]);
      await ctx.anim.rejectCard({ fromIndex: 0, reason: 'mana', actionId: 'RESET' });
    });
    const mockSlot0 = createMockCanvasContext();
    renderFrame(mockSlot0.ctx, slot0RejectTimeline.evaluateStepFrame(1, 0.75), cfgEn);
    const slot0TagIdx = mockSlot0.fillTexts.findIndex((t) => t.text === 'Not enough mana!');
    expect(slot0TagIdx).toBe(mockSlot0.fillTexts.length - 1);
    expect(mockSlot0.fillTexts[slot0TagIdx].x).toBe(52);

    const holdMana = timeline.evaluateStepFrame(3, 0.75);
    const mockHoldMana = createMockCanvasContext();
    renderFrame(mockHoldMana.ctx, holdMana, cfgZh);
    expect(mockHoldMana.calls).toContain('text:法力不足！');

    const lateMana = timeline.evaluateStepFrame(3, 0.97);
    const mockLateMana = createMockCanvasContext();
    renderFrame(mockLateMana.ctx, lateMana, cfgZh);
    expect(mockLateMana.calls).not.toContain('text:法力不足！');

    const midAcDestroy = timeline.evaluateStepFrame(4, 0.45);
    const mockAcDestroy = createMockCanvasContext();
    renderFrame(mockAcDestroy.ctx, midAcDestroy, cfgZh);
    expect(mockAcDestroy.calls.length).toBeGreaterThan(0);
  });

  it('emits depleted_card_remove and removes 0-use NUKE_GIGA from hand so StageState matches Lua at Cast #7 end', async () => {
    const trace = await simulateWand(
      {
        actionsPerRound: 1,
        shuffleDeckWhenEmpty: false,
        castDelay: 10,
        reloadTime: 20,
        manaMax: 100,
        manaChargeSpeed: 1000,
        capacity: 3,
        alwaysCasts: [{ id: 'MANA_REDUCE', isAlwaysCast: true }],
        spells: [{ id: 'BURST_2' }, { id: 'NUKE_GIGA' }, { id: 'RESET' }],
      },
      {},
      { maxSteps: 600, maxCasts: 10 },
    );

    const bulkDepletedEv = trace.events.find(
      (ev) =>
        ev.type === 'bulk_card_transfer' &&
        Array.isArray(ev.info.items) &&
        (ev.info.items as Array<{ kind: string; actionId: string }>).some(
          (item) => item.kind === 'remove_depleted' && item.actionId === 'NUKE_GIGA',
        ),
    );
    const singleDepletedEv = trace.events.find(
      (ev) => ev.type === 'depleted_card_remove' && ev.info.actionId === 'NUKE_GIGA',
    );
    expect(bulkDepletedEv ?? singleDepletedEv).toBeDefined();

    const timeline = await buildSceneTimeline(async (ctx) => {
      await compileWandTrace(ctx, trace, { modules: ['deckFlow'], pacing: 'normal', speed: 1 });
    });

    const luaFinal = trace.events[trace.events.length - 1];
    const stageFinal = timeline.getStepCompletedState(timeline.totalSteps);
    expect(luaFinal.hand).toEqual([]);
    expect(stageFinal.hand).toEqual([]);
    expect(stageFinal.discarded).toEqual([]);
    expect(stageFinal.deck.map((c) => c.actionId)).toEqual(['BURST_2', 'RESET']);
  });

  it('renders 3-layer highlights (dim orange stack, gliding bright orange cursor, top blue draw) without color morphing', async () => {
    const trace = await simulateWand(
      {
        actionsPerRound: 1,
        shuffleDeckWhenEmpty: false,
        manaMax: 500,
        spells: [{ id: 'BURST_2' }, { id: 'MANA_REDUCE' }, { id: 'LIGHT_BULLET' }],
      },
      {},
      { maxSteps: 200, maxCasts: 1 },
    );

    const timeline = await buildSceneTimeline(async (ctx) => {
      await compileWandTrace(ctx, trace, { modules: ['deckFlow'], pacing: 'normal', speed: 1 });
    });

    const cfg = createDefaultRenderConfig({ modules: ['deckFlow'], locale: 'en' });
    const steps = timeline.getSteps();

    // 1. Draw move (deck -> hand): blue #38bdf8 fades in smoothly, peaks, and fades out by step end
    const drawMoveStep = steps.find(
      (s) =>
        s.sourceEvent?.type === 'card_move' &&
        s.sourceEvent.info.source === 'deck' &&
        s.sourceEvent.info.dest === 'hand',
    );
    expect(drawMoveStep).toBeDefined();

    const mockDrawFadeIn = createMockCanvasContext();
    renderFrame(mockDrawFadeIn.ctx, timeline.evaluateStepFrame(drawMoveStep!.stepIndex, 0.1), cfg);
    expect(
      mockDrawFadeIn.strokes.some(
        (st) => st.strokeStyle === '#38bdf8' && st.globalAlpha > 0 && st.globalAlpha < 1,
      ),
    ).toBe(true);

    const mockDraw = createMockCanvasContext();
    renderFrame(mockDraw.ctx, timeline.evaluateStepFrame(drawMoveStep!.stepIndex, 0.5), cfg);
    expect(
      mockDraw.strokes.some((st) => st.strokeStyle === '#38bdf8' && st.globalAlpha === 1 && st.lineWidth === 2.5),
    ).toBe(true);

    const mockDrawFadeOut = createMockCanvasContext();
    renderFrame(mockDrawFadeOut.ctx, timeline.evaluateStepFrame(drawMoveStep!.stepIndex, 0.9), cfg);
    expect(
      mockDrawFadeOut.strokes.some(
        (st) => st.strokeStyle === '#38bdf8' && st.globalAlpha > 0 && st.globalAlpha < 1,
      ),
    ).toBe(true);

    const mockDrawDone = createMockCanvasContext();
    renderFrame(mockDrawDone.ctx, timeline.evaluateStepFrame(drawMoveStep!.stepIndex, 1), cfg);
    expect(mockDrawDone.strokes.some((st) => st.strokeStyle === '#38bdf8')).toBe(false);

    // 2. Non-draw bulk move (hand -> discarded) has NO pale lavender, blue, or orange highlights
    const discardMoveStep = steps.find(
      (s) =>
        (s.sourceEvent?.type === 'bulk_card_transfer' &&
          s.sourceEvent.info.transferKind === 'hand_to_discarded') ||
        (s.sourceEvent?.type === 'card_move' &&
          s.sourceEvent.info.source === 'hand' &&
          s.sourceEvent.info.dest === 'discarded'),
    );
    expect(discardMoveStep).toBeDefined();
    const mockDiscard = createMockCanvasContext();
    renderFrame(mockDiscard.ctx, timeline.evaluateStepFrame(discardMoveStep!.stepIndex, 0.5), cfg);
    expect(mockDiscard.strokes.some((st) => st.strokeStyle === '#c4b5fd')).toBe(false);
    expect(mockDiscard.strokes.some((st) => st.strokeStyle === '#38bdf8')).toBe(false);
    expect(mockDiscard.strokes.some((st) => st.strokeStyle === '#f97316')).toBe(false);

    // 3. Stack highlights & bright-orange cursor gliding
    const burstStart = steps.find(
      (s) => s.sourceEvent?.type === 'action_start' && s.sourceEvent.info.actionId === 'BURST_2',
    );
    const manaDraw = steps.find(
      (s) =>
        s.sourceEvent?.type === 'card_move' &&
        s.sourceEvent.info.actionId === 'MANA_REDUCE' &&
        s.sourceEvent.info.dest === 'hand',
    );
    const manaStart = steps.find(
      (s) => s.sourceEvent?.type === 'action_start' && s.sourceEvent.info.actionId === 'MANA_REDUCE',
    );
    const bulletStart = steps.find(
      (s) => s.sourceEvent?.type === 'action_start' && s.sourceEvent.info.actionId === 'LIGHT_BULLET',
    );
    const bulletEnd = steps.find(
      (s) => s.sourceEvent?.type === 'action_end' && s.sourceEvent.info.actionId === 'LIGHT_BULLET',
    );
    const burstEnd = steps.find(
      (s) => s.sourceEvent?.type === 'action_end' && s.sourceEvent.info.actionId === 'BURST_2',
    );
    expect(burstStart).toBeDefined();
    expect(manaDraw).toBeDefined();
    expect(manaStart).toBeDefined();
    expect(bulletStart).toBeDefined();
    expect(bulletEnd).toBeDefined();
    expect(burstEnd).toBeDefined();

    // No blue-to-orange color morphing on BURST_2 action_start; bright orange fades in while dim orange waits for completion
    const mockBurstEnter = createMockCanvasContext();
    renderFrame(mockBurstEnter.ctx, timeline.evaluateStepFrame(burstStart!.stepIndex, 0.5), cfg);
    const cardMorphStrokes = mockBurstEnter.strokes.filter(
      (st) =>
        st.lineWidth === 2.5 &&
        st.strokeStyle !== '#4ade80' &&
        st.strokeStyle !== '#38bdf8' &&
        st.strokeStyle !== '#f97316',
    );
    expect(cardMorphStrokes).toHaveLength(0);
    expect(
      mockBurstEnter.strokes.some(
        (st) => st.strokeStyle === '#f97316' && st.lineWidth === 2.5 && st.globalAlpha > 0 && st.globalAlpha < 1,
      ),
    ).toBe(true);
    expect(
      mockBurstEnter.strokes.filter((st) => st.strokeStyle === '#f97316' && st.lineWidth === 2),
    ).toHaveLength(0);

    // Layer Z-order when BURST_2 draws MANA_REDUCE: dim orange (lw 2) -> bright orange (lw 2.5) -> blue (#38bdf8)
    const mockOverlap = createMockCanvasContext();
    renderFrame(mockOverlap.ctx, timeline.evaluateStepFrame(manaDraw!.stepIndex, 0.5), cfg);
    const dimIdx = mockOverlap.strokes.findIndex((st) => st.strokeStyle === '#f97316' && st.lineWidth === 2);
    const brightIdx = mockOverlap.strokes.findIndex((st) => st.strokeStyle === '#f97316' && st.lineWidth === 2.5);
    const blueIdx = mockOverlap.strokes.findIndex((st) => st.strokeStyle === '#38bdf8' && st.lineWidth === 2.5);
    expect(dimIdx).toBeGreaterThanOrEqual(0);
    expect(brightIdx).toBeGreaterThan(dimIdx);
    expect(blueIdx).toBeGreaterThan(brightIdx);

    // Outer BURST_2 active alone at completion -> 1 bright orange (1.0) + 1 dim orange (0.28)
    const sBurstStart = timeline.getStepCompletedState(burstStart!.stepIndex);
    expect(sBurstStart.activeActionStack.map((f) => f.actionId)).toEqual(['BURST_2']);
    const mockOuterOnly = createMockCanvasContext();
    renderFrame(mockOuterOnly.ctx, timeline.evaluateStepFrame(burstStart!.stepIndex, 1), cfg);
    const outerOrange = mockOuterOnly.strokes.filter((st) => st.strokeStyle === '#f97316');
    const burstBoxX = outerOrange.find((st) => st.globalAlpha === 1 && st.lineWidth === 2.5)!.x!;
    expect(outerOrange.filter((st) => st.globalAlpha === 1 && st.lineWidth === 2.5)).toHaveLength(1);
    expect(outerOrange.filter((st) => Math.abs(st.globalAlpha - 0.28) < 0.01 && st.lineWidth === 2)).toHaveLength(1);

    // While pushing MANA_REDUCE onto non-empty stack: bright orange stays alpha=1.0 and glides rightward from BURST_2 to MANA_REDUCE
    // Dim orange stays ONLY on BURST_2 mid-step (never prematurely appears on newly pushed top MANA_REDUCE)
    const mockGlideMid = createMockCanvasContext();
    renderFrame(mockGlideMid.ctx, timeline.evaluateStepFrame(manaStart!.stepIndex, 0.5), cfg);
    const glideBright = mockGlideMid.strokes.find(
      (st) => st.strokeStyle === '#f97316' && st.lineWidth === 2.5 && st.globalAlpha === 1,
    );
    expect(glideBright).toBeDefined();
    expect(glideBright!.x!).toBeGreaterThan(burstBoxX);
    const midDims = mockGlideMid.strokes.filter(
      (st) => st.strokeStyle === '#f97316' && st.lineWidth === 2,
    );
    expect(midDims).toHaveLength(1);
    expect(midDims[0].x).toBe(burstBoxX);

    const mockManaDone = createMockCanvasContext();
    renderFrame(mockManaDone.ctx, timeline.evaluateStepFrame(manaStart!.stepIndex, 1), cfg);
    const manaBoxX = mockManaDone.strokes.find(
      (st) => st.strokeStyle === '#f97316' && st.lineWidth === 2.5 && st.globalAlpha === 1,
    )!.x!;
    expect(manaBoxX).toBeGreaterThan(glideBright!.x!);
    expect(
      mockManaDone.strokes.filter(
        (st) => st.strokeStyle === '#f97316' && st.lineWidth === 2 && Math.abs(st.globalAlpha - 0.28) < 0.01,
      ),
    ).toHaveLength(2);

    // Inner LIGHT_BULLET active while BURST_2 and MANA_REDUCE still open -> 1 bright (1.0) + 3 dim (0.28)
    const sBulletStart = timeline.getStepCompletedState(bulletStart!.stepIndex);
    expect(sBulletStart.activeActionStack.map((f) => f.actionId)).toEqual([
      'BURST_2',
      'MANA_REDUCE',
      'LIGHT_BULLET',
    ]);
    const mockNested = createMockCanvasContext();
    renderFrame(mockNested.ctx, timeline.evaluateStepFrame(bulletStart!.stepIndex, 1), cfg);
    const nestedOrange = mockNested.strokes.filter((st) => st.strokeStyle === '#f97316');
    expect(nestedOrange.filter((st) => st.globalAlpha === 1 && st.lineWidth === 2.5)).toHaveLength(1);
    expect(nestedOrange.filter((st) => Math.abs(st.globalAlpha - 0.28) < 0.01 && st.lineWidth === 2)).toHaveLength(3);

    // While popping LIGHT_BULLET back to MANA_REDUCE: MANA_REDUCE keeps full 0.28 dim orange, BURST_2 keeps 0.28, LIGHT_BULLET fades out
    const mockPopMid = createMockCanvasContext();
    renderFrame(mockPopMid.ctx, timeline.evaluateStepFrame(bulletEnd!.stepIndex, 0.5), cfg);
    const popDims = mockPopMid.strokes.filter((st) => st.strokeStyle === '#f97316' && st.lineWidth === 2);
    expect(popDims.some((st) => st.x === manaBoxX && Math.abs(st.globalAlpha - 0.28) < 0.01)).toBe(true);
    expect(popDims.some((st) => st.x === burstBoxX && Math.abs(st.globalAlpha - 0.28) < 0.01)).toBe(true);
    expect(popDims.some((st) => st.globalAlpha > 0 && st.globalAlpha < 0.28)).toBe(true);

    // After LIGHT_BULLET ends, bright orange returns to MANA_REDUCE at alpha=1.0
    const sBulletEnd = timeline.getStepCompletedState(bulletEnd!.stepIndex);
    expect(sBulletEnd.activeActionStack.map((f) => f.actionId)).toEqual(['BURST_2', 'MANA_REDUCE']);
    const mockBackToOuter = createMockCanvasContext();
    renderFrame(mockBackToOuter.ctx, timeline.evaluateStepFrame(bulletEnd!.stepIndex, 1), cfg);
    const backOrange = mockBackToOuter.strokes.filter((st) => st.strokeStyle === '#f97316');
    expect(backOrange.filter((st) => st.globalAlpha === 1 && st.lineWidth === 2.5)).toHaveLength(1);
    expect(backOrange.filter((st) => Math.abs(st.globalAlpha - 0.28) < 0.01 && st.lineWidth === 2)).toHaveLength(2);

    // Mid-transition during BURST_2 action_end: orange frame smoothly fades out (0 < alpha < 1)
    const mockFadeOut = createMockCanvasContext();
    renderFrame(mockFadeOut.ctx, timeline.evaluateStepFrame(burstEnd!.stepIndex, 0.5), cfg);
    const fadeOutOrange = mockFadeOut.strokes.filter((st) => st.strokeStyle === '#f97316');
    expect(fadeOutOrange.some((st) => st.globalAlpha > 0 && st.globalAlpha < 1)).toBe(true);

    // After BURST_2 ends, stack is empty -> 0 orange strokes
    const sBurstEnd = timeline.getStepCompletedState(burstEnd!.stepIndex);
    expect(sBurstEnd.activeActionStack).toEqual([]);
    const mockEmpty = createMockCanvasContext();
    renderFrame(mockEmpty.ctx, timeline.evaluateStepFrame(burstEnd!.stepIndex, 1), cfg);
    expect(mockEmpty.strokes.filter((st) => st.strokeStyle === '#f97316')).toHaveLength(0);

    // 4. Cross-zone cursor glide via GAMMA -> LIGHT_BULLET (from Hand to Deck/Discard and back)
    const gammaTrace = await simulateWand(
      { actionsPerRound: 1, shuffleDeckWhenEmpty: false, manaMax: 500, spells: [{ id: 'GAMMA' }, { id: 'LIGHT_BULLET' }] },
      {},
      { maxSteps: 100, maxCasts: 1 },
    );
    const gammaTl = await buildSceneTimeline(async (ctx) => {
      await compileWandTrace(ctx, gammaTrace, { modules: ['deckFlow'], pacing: 'normal', speed: 1 });
    });
    const innerStart = gammaTl.getSteps().find(
      (s) => s.sourceEvent?.type === 'action_start' && s.sourceEvent.info.actionId === 'LIGHT_BULLET',
    );
    expect(innerStart).toBeDefined();
    const mockInnerGlide = createMockCanvasContext();
    renderFrame(mockInnerGlide.ctx, gammaTl.evaluateStepFrame(innerStart!.stepIndex, 0.5), cfg);
    expect(
      mockInnerGlide.strokes.some(
        (st) => st.strokeStyle === '#f97316' && st.lineWidth === 2.5 && st.globalAlpha === 1,
      ),
    ).toBe(true);
    expect(
      mockInnerGlide.strokes.some(
        (st) => st.strokeStyle === '#f97316' && st.lineWidth === 2 && Math.abs(st.globalAlpha - 0.28) < 0.01,
      ),
    ).toBe(true);
  });

  it('tracks flying top-layer cards with dim orange, bright orange cursor, and blue draw frame when a stacked spell draws itself', async () => {
    const trace = await simulateWand(
      {
        actionsPerRound: 1,
        shuffleDeckWhenEmpty: false,
        manaMax: 1000,
        spells: [{ id: 'DIVIDE_10' }, { id: 'PINGPONG_PATH' }, { id: 'LIGHT_BULLET' }],
      },
      {},
      { maxSteps: 200, maxCasts: 1 },
    );

    const timeline = await buildSceneTimeline(async (ctx) => {
      await compileWandTrace(ctx, trace, { modules: ['deckFlow'], pacing: 'normal', speed: 1 });
    });

    const selfDrawStep = timeline.getSteps().find((s) => {
      const ev = s.sourceEvent;
      if (
        ev?.type !== 'card_move' ||
        ev.info.actionId !== 'PINGPONG_PATH' ||
        ev.info.source !== 'deck' ||
        ev.info.dest !== 'hand'
      ) {
        return false;
      }
      const preStack = timeline.evaluateStepFrame(s.stepIndex, 0).preState.activeActionStack;
      if (preStack.length === 0) return false;
      const top = preStack[preStack.length - 1];
      return top.actionId === 'PINGPONG_PATH' && top.instanceId === ev.info.instanceId;
    });
    expect(selfDrawStep).toBeDefined();

    const cfg = createDefaultRenderConfig({ modules: ['deckFlow'], locale: 'en' });

    const mockStart = createMockCanvasContext();
    renderFrame(mockStart.ctx, timeline.evaluateStepFrame(selfDrawStep!.stepIndex, 0), cfg);
    const startBright = mockStart.strokes.find(
      (st) => st.strokeStyle === '#f97316' && st.lineWidth === 2.5 && st.globalAlpha === 1,
    );
    expect(startBright).toBeDefined();

    const mockEnd = createMockCanvasContext();
    renderFrame(mockEnd.ctx, timeline.evaluateStepFrame(selfDrawStep!.stepIndex, 1), cfg);
    const endBright = mockEnd.strokes.find(
      (st) => st.strokeStyle === '#f97316' && st.lineWidth === 2.5 && st.globalAlpha === 1,
    );
    expect(endBright).toBeDefined();
    expect(endBright!.x!).not.toBe(startBright!.x!);

    const minX = Math.min(startBright!.x!, endBright!.x!);
    const maxX = Math.max(startBright!.x!, endBright!.x!);

    for (const progress of [0.1, 0.5] as const) {
      const mockMid = createMockCanvasContext();
      renderFrame(mockMid.ctx, timeline.evaluateStepFrame(selfDrawStep!.stepIndex, progress), cfg);
      const blueIdx = mockMid.strokes.findIndex(
        (st) => st.strokeStyle === '#38bdf8' && st.lineWidth === 2.5,
      );
      const brightIdx = mockMid.strokes.findIndex(
        (st) => st.strokeStyle === '#f97316' && st.lineWidth === 2.5 && st.globalAlpha === 1,
      );
      // Pick the dim-orange frame belonging to PINGPONG_PATH (multiple stack frames exist, e.g., DIVIDE_10)
      const pingpongId = selfDrawStep!.sourceEvent!.info.instanceId;
      const topId = timeline.evaluateStepFrame(selfDrawStep!.stepIndex, 0).preState.activeActionStack.at(-1)!.instanceId;
      expect(topId).toBe(pingpongId);
      const dimMatches = mockMid.strokes
        .map((st, idx) => ({ st, idx }))
        .filter(
          ({ st }) =>
            st.strokeStyle === '#f97316' &&
            st.lineWidth === 2 &&
            Math.abs(st.globalAlpha - 0.28) < 0.01 &&
            st.x === mockMid.strokes[brightIdx]?.x &&
            st.y === mockMid.strokes[brightIdx]?.y,
        );

      expect(blueIdx).toBeGreaterThanOrEqual(0);
      expect(brightIdx).toBeGreaterThanOrEqual(0);
      expect(dimMatches).toHaveLength(1);

      const blueStroke = mockMid.strokes[blueIdx];
      const brightStroke = mockMid.strokes[brightIdx];
      const dimMatch = dimMatches[0];

      expect(brightStroke.x).toBe(blueStroke.x);
      expect(brightStroke.y).toBe(blueStroke.y);
      expect(dimMatch.st.x).toBe(blueStroke.x);
      expect(dimMatch.st.y).toBe(blueStroke.y);

      // Strictly in mid-flight between deck and hand, lifted upward along Bezier arc
      expect(blueStroke.x!).toBeGreaterThan(minX);
      expect(blueStroke.x!).toBeLessThan(maxX);
      expect(blueStroke.y!).toBeLessThan(startBright!.y!);

      // Strict layer ordering: dim orange < bright orange < blue
      expect(dimMatch.idx).toBeLessThan(brightIdx);
      expect(brightIdx).toBeLessThan(blueIdx);
    }
  });

  it('resolves projectile XML sprites with nolla/confusion fallbacks and renders live tree + collapsed summary with ellipsis', async () => {
    const paths = resolveAssetPaths();

    const lightBullet = resolveProjectileIconInfo('data/entities/projectiles/deck/light_bullet.xml', paths);
    expect(lightBullet.isProjectile).toBe(true);
    expect(lightBullet.spritePath).toBe('data/projectiles_gfx/spark.png');
    expect(lightBullet.animations?.length).toBeGreaterThan(0);

    const tentacle = resolveProjectileIconInfo('data/entities/projectiles/deck/tentacle.xml', paths);
    expect(tentacle.isProjectile).toBe(true);
    expect(tentacle.spritePath).toBe('data/entities/projectiles/tentacle/tentacle_0.png');

    const bomb = resolveProjectileIconInfo('data/entities/projectiles/bomb.xml', paths);
    expect(bomb.isProjectile).toBe(true);
    expect(bomb.spritePath).toBe('data/items_gfx/bomb.png');

    const powerdigger = resolveProjectileIconInfo('data/entities/projectiles/deck/powerdigger.xml', paths);
    expect(powerdigger.isProjectile).toBe(true);
    expect(powerdigger.spritePath).toBe(NOLLA_FALLBACK_SPRITE);

    const airBullet = resolveProjectileIconInfo('data/entities/projectiles/deck/light_bullet_air.xml', paths);
    expect(airBullet.isProjectile).toBe(true);
    expect(airBullet.spritePath).toBe(NOLLA_FALLBACK_SPRITE);

    const worm = resolveProjectileIconInfo('data/entities/animals/worm_big.xml', paths);
    expect(worm.isProjectile).toBe(false);
    expect(worm.spritePath).toBe(CONFUSION_FALLBACK_SPRITE);

    const trace = await simulateWand(
      {
        actionsPerRound: 1,
        shuffleDeckWhenEmpty: false,
        manaMax: 10000,
        capacity: 13,
        spells: [
          { id: 'LIGHT_BULLET_TRIGGER' },
          { id: 'BURST_2' },
          { id: 'PIPE_BOMB' },
          { id: 'ADD_TRIGGER' },
          { id: 'LIGHT_SHOT' },
          { id: 'FREEZE_FIELD' },
          { id: 'BURST_4' },
          { id: 'TENTACLE' },
          { id: 'BOMB' },
          { id: 'ADD_TIMER' },
          { id: 'WORM_RAIN' },
          { id: 'POWERDIGGER' },
          { id: 'LASER_EMITTER' },
        ],
      },
      {},
      { maxSteps: 500, maxCasts: 3 },
    );

    const timeline = await buildSceneTimeline(async (ctx) => {
      await compileWandTrace(ctx, trace, { modules: ['projectiles'], pacing: 'normal', speed: 1 });
    });

    const steps = timeline.getSteps();
    const firstProjAdd = steps.find(
      (s) =>
        s.sourceEvent?.type === 'projectile_add' &&
        String(s.sourceEvent.info.entityFilename).includes('light_bullet.xml'),
    );
    expect(firstProjAdd).toBeDefined();

    // Live update before cast_done: activeRootGroupId is open and already holds light_bullet.xml
    const liveState1 = timeline.getStepCompletedState(firstProjAdd!.stepIndex);
    expect(liveState1.activeRootGroupId).toBe('g1');
    expect(liveState1.projectileGroups[0].projectiles).toEqual([
      'data/entities/projectiles/deck/light_bullet.xml',
    ]);

    // Deep nested live update on powerdigger.xml -> 4-level hierarchy g1 -> g2 -> g3 -> g4
    const diggerProjAdd = steps.find(
      (s) =>
        s.sourceEvent?.type === 'projectile_add' &&
        String(s.sourceEvent.info.entityFilename).includes('powerdigger.xml'),
    );
    expect(diggerProjAdd).toBeDefined();
    const liveStateDeep = timeline.getStepCompletedState(diggerProjAdd!.stepIndex);
    expect(liveStateDeep.activeRootGroupId).toBe('g1');
    expect(liveStateDeep.activeProjectileGroupId).toBe('g4');
    const g4 = liveStateDeep.projectileGroups[0].children[0].children[0].children[0];
    expect(g4.groupId).toBe('g4');
    expect(g4.triggerType).toBe('timer');
    expect(g4.parentProjectile).toBe('data/entities/animals/worm_big.xml');
    expect(g4.projectiles).toEqual(['data/entities/projectiles/deck/powerdigger.xml']);

    // Expanded active tree renders @ cast, #0 root block index, #1.. child indices, and trigger badges (TRG / TMR 20f)
    const wideCfg = createDefaultRenderConfig({ modules: ['projectiles'], locale: 'en' });
    const mockExpanded = createMockCanvasContext(1280, 720);
    renderFrame(mockExpanded.ctx, timeline.evaluateStepFrame(diggerProjAdd!.stepIndex, 1), wideCfg);
    expect(mockExpanded.fillTexts.some((t) => t.text === 'ROOT')).toBe(true);
    expect(mockExpanded.fillTexts.some((t) => t.text === '@1')).toBe(true);
    expect(mockExpanded.fillTexts.some((t) => t.text === '#0')).toBe(true);
    expect(mockExpanded.fillTexts.some((t) => t.text === '#1')).toBe(true);
    expect(mockExpanded.fillTexts.some((t) => t.text === 'TRG')).toBe(true);
    expect(mockExpanded.fillTexts.some((t) => t.text === 'TMR 20f')).toBe(true);
    expect(mockExpanded.fillTexts.some((t) => t.text === '→')).toBe(true);

    // At cast_done: root collapses (activeRootGroupId = null), shows @1 without #0, aggregated summary fits 1 line and emits '...' when narrow
    const endState = timeline.getStepCompletedState(timeline.totalSteps);
    expect(endState.activeRootGroupId).toBeNull();
    const narrowCfg = createDefaultRenderConfig({
      width: 420,
      height: 360,
      modules: ['projectiles'],
      locale: 'en',
    });
    const mockCollapsedNarrow = createMockCanvasContext(420, 360);
    renderFrame(mockCollapsedNarrow.ctx, timeline.evaluateStepFrame(timeline.totalSteps, 1), narrowCfg);
    expect(mockCollapsedNarrow.fillTexts.some((t) => t.text === '@1')).toBe(true);
    expect(mockCollapsedNarrow.fillTexts.some((t) => t.text === '#0')).toBe(false);
    expect(mockCollapsedNarrow.fillTexts.some((t) => t.text === 'TRG')).toBe(false);
    expect(mockCollapsedNarrow.fillTexts.some((t) => t.text === '...')).toBe(true);
  });

  it('uses @ for cast numbers globally and renders dual-scope Cast State & Stats with truncating extra_entities', async () => {
    const trace = await simulateWand(
      {
        actionsPerRound: 1,
        shuffleDeckWhenEmpty: false,
        manaMax: 1000,
        spells: [
          { id: 'PINGPONG_PATH' },
          { id: 'LIGHT_BULLET_TRIGGER' },
          { id: 'NOLLA' },
          { id: 'SPITTER' },
        ],
      },
      {},
      { maxSteps: 200, maxCasts: 1 },
    );

    const treeText = formatCompressedTreeText(trace.compressedTrees, { locale: 'en' });
    expect(treeText).toContain('Cast @1');
    expect(treeText).not.toContain('Cast #1');

    const timeline = await buildSceneTimeline(async (ctx) => {
      await compileWandTrace(ctx, trace, {
        modules: ['evalTree', 'castState', 'projectiles'],
        pacing: 'normal',
        speed: 1,
      });
    });

    const nollaDoneStep = timeline.getSteps().find(
      (s) => s.sourceEvent?.type === 'action_end' && s.sourceEvent.info.actionId === 'NOLLA',
    );
    expect(nollaDoneStep).toBeDefined();

    const cfg = createDefaultRenderConfig({
      width: 1280,
      height: 720,
      modules: ['evalTree', 'castState', 'projectiles'],
      locale: 'en',
    });
    const mock = createMockCanvasContext(1280, 720);
    renderFrame(mock.ctx, timeline.evaluateStepFrame(nollaDoneStep!.stepIndex, 1), cfg, {
      totalSteps: timeline.totalSteps,
    });

    const texts = mock.fillTexts.map((t) => t.text);
    // Header & EvalTree use @1; Current block uses #1; MANA and Recharge share top strip
    expect(texts).toContain('@1');
    expect(texts).toContain('Recharge');
    expect(texts.some((t) => t.startsWith('MANA:'))).toBe(true);
    expect(texts).toContain('#1');
    expect(texts).toContain('pingpong_path');
    expect(texts).toContain('nolla');

    // Synthetic long extra_entities entry truncates ID with '...' while keeping '× 7' visible
    const baseState = createInitialStageState({
      castNumber: 1,
      mana: 320,
      manaMax: 500,
      reloadTime: 20,
      currentBlockIndex: 1,
      visibleModules: ['castState'],
    });
    const sampleCastState: CastStateSnapshot = {
      ...trace.events[0].castState,
      shot_type: 'trigger',
      extra_entities: {
        extremely_long_custom_modifier_entity_name_that_must_truncate_cleanly: 7,
      },
      extra_entities_list: [
        {
          id: 'extremely_long_custom_modifier_entity_name_that_must_truncate_cleanly',
          count: 7,
        },
      ],
      last_extra_entity: 'extremely_long_custom_modifier_entity_name_that_must_truncate_cleanly',
    };
    const stateWithLongExtra = {
      ...baseState,
      rootCastState: trace.events[0].castState,
      castState: sampleCastState,
    };
    const syntheticSample: StepFrameSample = {
      stepIndex: 1,
      progress: 1,
      completed: true,
      preState: stateWithLongExtra,
      postState: stateWithLongExtra,
      activeOps: [],
      easing: 'linear',
    };
    const mockNarrowCs = createMockCanvasContext(640, 360);
    renderFrame(
      mockNarrowCs.ctx,
      syntheticSample,
      createDefaultRenderConfig({ width: 640, height: 360, modules: ['castState'], locale: 'en' }),
    );
    const csTexts = mockNarrowCs.fillTexts.map((t) => t.text);
    expect(csTexts).toContain('× 7');
    expect(csTexts.some((t) => t.startsWith('extremely_') && t.endsWith('...'))).toBe(true);
  });

  it('animates 0.5s cast_wait with blue Cast Delay / orange Recharge indicator and mana interpolation', async () => {
    // 1. Blue Cast Delay wait + NextCast env chip
    const delayTrace = await simulateWand(
      {
        actionsPerRound: 1,
        castDelay: 24,
        reloadTime: 10,
        manaMax: 200,
        manaChargeSpeed: 20,
        spells: [{ id: 'SLOW_BULLET' }, { id: 'SLOW_BULLET' }],
      },
      { nextCastDelay: 30 },
      { maxCasts: 2 },
    );

    const delayTl = await buildSceneTimeline(async (ctx) => {
      await compileWandTrace(ctx, delayTrace, {
        modules: ['castState', 'envParams'],
        pacing: 'detailed',
        speed: 1,
      });
    });

    const delayWaitStep = delayTl.getSteps().find((s) => s.sourceEvent?.type === 'cast_wait');
    expect(delayWaitStep).toBeDefined();
    expect(delayWaitStep!.durationSec).toBe(0.5);

    const mockDelay = createMockCanvasContext(1280, 720);
    renderFrame(
      mockDelay.ctx,
      delayTl.evaluateStepFrame(delayWaitStep!.stepIndex, 0.5),
      createDefaultRenderConfig({ width: 1280, height: 720, modules: ['castState', 'envParams'], locale: 'en' }),
    );
    expect(mockDelay.fills.some((f) => f.fillStyle === '#2563eb')).toBe(true);
    expect(mockDelay.fillTexts.some((t) => t.text === 'Cast Delay')).toBe(true);
    expect(mockDelay.fillTexts.some((t) => t.text === '30f +30f (1.00s)')).toBe(true);
    expect(mockDelay.fillTexts.some((t) => t.text === 'MANA: 180 / 200')).toBe(true);
    expect(mockDelay.fillTexts.some((t) => t.text === '30f')).toBe(true); // NextCast chip

    // 2. Orange Recharge wait when reloaded && reloadTime > castDelay
    const rechargeTrace = await simulateWand(
      {
        actionsPerRound: 1,
        castDelay: 4,
        reloadTime: 40,
        manaMax: 200,
        manaChargeSpeed: 20,
        spells: [{ id: 'SLOW_BULLET' }],
      },
      { nextCastDelay: 20 },
      { maxCasts: 2, stopOnReload: false },
    );

    const rechargeTl = await buildSceneTimeline(async (ctx) => {
      await compileWandTrace(ctx, rechargeTrace, {
        modules: ['castState'],
        pacing: 'fast',
        speed: 1,
      });
    });

    const rechargeWaitStep = rechargeTl.getSteps().find((s) => s.sourceEvent?.type === 'cast_wait');
    expect(rechargeWaitStep).toBeDefined();
    expect(rechargeWaitStep!.durationSec).toBe(0.5);

    const mockRecharge = createMockCanvasContext(1280, 720);
    renderFrame(
      mockRecharge.ctx,
      rechargeTl.evaluateStepFrame(rechargeWaitStep!.stepIndex, 1),
      createDefaultRenderConfig({ width: 1280, height: 720, modules: ['castState'], locale: 'en' }),
    );
    expect(mockRecharge.fills.some((f) => f.fillStyle === '#ea580c')).toBe(true);
    expect(mockRecharge.fillTexts.some((t) => t.text === '40f +20f (1.00s)')).toBe(true);
    expect(mockRecharge.fillTexts.some((t) => t.text === 'MANA: 190 / 200')).toBe(true);
  });

  it('positions Eval Stack right of Eval Tree, keeps top pinned on scroll, and animates downward push & upward pop', async () => {
    const layouts = computeModuleLayouts(1920, 1080, [
      'deckFlow',
      'evalTree',
      'evalStack',
      'castState',
      'projectiles',
      'envParams',
    ]);
    expect(layouts.evalStack).toBeDefined();
    expect(layouts.evalStack!.x).toBeGreaterThan(layouts.evalTree!.x + layouts.evalTree!.width);
    expect(layouts.evalStack!.width).toBeLessThan(layouts.evalTree!.width);
    expect(layouts.evalStack!.y).toBe(layouts.evalTree!.y);
    expect(layouts.evalStack!.height).toBe(layouts.evalTree!.height);
    expect(layouts.castState!.x).toBeGreaterThan(layouts.evalStack!.x + layouts.evalStack!.width);

    expect(computeEvalStackScroll(2, 400, 60, 24, 6)).toBe(0);
    expect(computeEvalStackScroll(12, 400, 60, 24, 6)).toBe(12 * 60 - (400 - 24 - 6));

    const trace = await simulateWand(
      {
        actionsPerRound: 1,
        shuffleDeckWhenEmpty: false,
        manaMax: 500,
        spells: [{ id: 'GAMMA' }, { id: 'LIGHT_BULLET' }],
      },
      {},
      { maxSteps: 100, maxCasts: 1 },
    );

    const tl = await buildSceneTimeline(async (ctx) => {
      await compileWandTrace(ctx, trace, {
        modules: ['evalStack'],
        pacing: 'normal',
        speed: 1,
      });
    });

    const steps = tl.getSteps();
    const pushInner = steps.find(
      (s) => s.sourceEvent?.type === 'action_start' && s.sourceEvent.info.actionId === 'LIGHT_BULLET',
    );
    const popInner = steps.find(
      (s) => s.sourceEvent?.type === 'action_end' && s.sourceEvent.info.actionId === 'LIGHT_BULLET',
    );
    expect(pushInner).toBeDefined();
    expect(popInner).toBeDefined();

    const cfg = createDefaultRenderConfig({ width: 480, height: 640, modules: ['evalStack'], locale: 'en' });
    const translations = new TranslationStore();

    // Push: no spell name rendered, downward movement (y increases), fading in (alpha increases 0 -> 1)
    const mockPushEarly = createMockCanvasContext(480, 640);
    renderFrame(mockPushEarly.ctx, tl.evaluateStepFrame(pushInner!.stepIndex, 0.25), cfg, { translations });
    const mockPushLate = createMockCanvasContext(480, 640);
    renderFrame(mockPushLate.ctx, tl.evaluateStepFrame(pushInner!.stepIndex, 0.75), cfg, { translations });

    expect(mockPushEarly.fillTexts.some((t) => t.text === 'Spark Bolt')).toBe(false);
    const earlyLblPush = mockPushEarly.fillTexts.filter((t) => t.text === '2').at(-1);
    const lateLblPush = mockPushLate.fillTexts.filter((t) => t.text === '2').at(-1);
    expect(earlyLblPush).toBeDefined();
    expect(lateLblPush).toBeDefined();
    expect(lateLblPush!.y).toBeGreaterThan(earlyLblPush!.y);

    const earlyAlphaPush = mockPushEarly.strokes.find(
      (st) => st.strokeStyle === '#f97316' && st.lineWidth === 2.5,
    )?.globalAlpha;
    const lateAlphaPush = mockPushLate.strokes.find(
      (st) => st.strokeStyle === '#f97316' && st.lineWidth === 2.5,
    )?.globalAlpha;
    expect(earlyAlphaPush).toBeGreaterThan(0);
    expect(lateAlphaPush).toBeGreaterThan(earlyAlphaPush!);
    expect(lateAlphaPush).toBeLessThan(1);

    // Pop: upward movement (y decreases) and fading out (alpha decreases 1 -> 0)
    const mockPopEarly = createMockCanvasContext(480, 640);
    renderFrame(mockPopEarly.ctx, tl.evaluateStepFrame(popInner!.stepIndex, 0.25), cfg, { translations });
    const mockPopLate = createMockCanvasContext(480, 640);
    renderFrame(mockPopLate.ctx, tl.evaluateStepFrame(popInner!.stepIndex, 0.75), cfg, { translations });

    expect(mockPopEarly.fillTexts.some((t) => t.text === 'Spark Bolt')).toBe(false);
    const earlyLblPop = mockPopEarly.fillTexts.find((t) => t.text === '2');
    const lateLblPop = mockPopLate.fillTexts.find((t) => t.text === '2');
    expect(earlyLblPop).toBeDefined();
    expect(lateLblPop).toBeDefined();
    expect(lateLblPop!.y).toBeLessThan(earlyLblPop!.y);

    const earlyAlphaPop = mockPopEarly.strokes
      .filter((st) => st.strokeStyle === '#f97316' && st.lineWidth === 2.5)
      .at(-1)?.globalAlpha;
    const lateAlphaPop = mockPopLate.strokes
      .filter((st) => st.strokeStyle === '#f97316' && st.lineWidth === 2.5)
      .at(-1)?.globalAlpha;
    expect(earlyAlphaPop).toBeLessThan(1);
    expect(lateAlphaPop).toBeLessThan(earlyAlphaPop!);
    expect(lateAlphaPop).toBeGreaterThan(0);

    // Empty panels emit no placeholder strings ('—', 'Waiting...', 'No projectiles...', '(empty)')
    const emptyState = createInitialStageState({
      visibleModules: ['deckFlow', 'evalTree', 'evalStack', 'castState', 'projectiles'],
    });
    const emptySample: StepFrameSample = {
      stepIndex: 0,
      progress: 1,
      completed: true,
      preState: emptyState,
      postState: emptyState,
      activeOps: [],
      easing: 'linear',
    };
    const mockEmpty = createMockCanvasContext(1280, 720);
    renderFrame(
      mockEmpty.ctx,
      emptySample,
      createDefaultRenderConfig({
        width: 1280,
        height: 720,
        modules: ['deckFlow', 'evalTree', 'evalStack', 'castState', 'projectiles'],
        locale: 'en',
      }),
    );
    const emptyTexts = mockEmpty.fillTexts.map((t) => t.text);
    expect(emptyTexts).not.toContain('—');
    expect(emptyTexts.some((t) => /waiting|no projectiles|empty|evaluating/i.test(t))).toBe(false);
  });

  it('animates bulk_card_transfer as a capped-duration staggered wave with exact StageState parity', async () => {
    const spells = Array.from({ length: 10 }, () => ({ id: 'LIGHT_BULLET' }));
    const trace = await simulateWand(
      {
        actionsPerRound: 10,
        shuffleDeckWhenEmpty: false,
        manaMax: 1000,
        capacity: 10,
        spells,
      },
      {},
      { maxCasts: 2, maxSteps: 500, stopOnReload: false },
    );

    const timeline = await buildSceneTimeline(async (ctx) => {
      await compileWandTrace(ctx, trace, { modules: ['deckFlow'], pacing: 'normal', speed: 1 });
    });

    const bulkDiscardStep = timeline
      .getSteps()
      .find(
        (s) =>
          s.sourceEvent?.type === 'bulk_card_transfer' &&
          s.sourceEvent.info.transferKind === 'hand_to_discarded',
      );
    const bulkReloadStep = timeline
      .getSteps()
      .find(
        (s) =>
          s.sourceEvent?.type === 'bulk_card_transfer' &&
          s.sourceEvent.info.transferKind === 'discarded_to_deck',
      );
    expect(bulkDiscardStep).toBeDefined();
    expect(bulkReloadStep).toBeDefined();
    expect(bulkDiscardStep!.durationSec).toBeLessThanOrEqual(0.55);
    expect(bulkReloadStep!.durationSec).toBeLessThanOrEqual(0.55);

    // Every step's StageState matches Lua deck/hand/discarded 1:1
    for (const step of timeline.getSteps()) {
      const ev = step.sourceEvent;
      if (!ev) continue;
      const st = timeline.getStepCompletedState(step.stepIndex);
      expect(st.deck.map((c) => c.instanceId)).toEqual(ev.deck.map((c) => c.instanceId));
      expect(st.hand.map((c) => c.instanceId)).toEqual(ev.hand.map((c) => c.instanceId));
      expect(st.discarded.map((c) => c.instanceId)).toEqual(ev.discarded.map((c) => c.instanceId));
    }

    // Mid-wave check: early in bulkDiscardStep, cards have no stray highlight frames and some are still waiting vs mid-flight
    const cfg = createDefaultRenderConfig({ modules: ['deckFlow'], locale: 'en' });
    const mockWave = createMockCanvasContext(1280, 720);
    renderFrame(mockWave.ctx, timeline.evaluateStepFrame(bulkDiscardStep!.stepIndex, 0.2), cfg);
    expect(mockWave.strokes.some((st) => st.strokeStyle === '#38bdf8' || st.strokeStyle === '#f97316')).toBe(false);
    expect(mockWave.calls.some((c) => c === 'fillRect' || c === 'fill')).toBe(true);
  });

  it('scrolls EvalTree only on new node overflow with zero auto-highlight, and supports manual node focus (rowId / path / null)', async () => {
    const makeNode = (
      rowId: string,
      parentRowId: string | null,
      actionId: string,
      castNumber: number,
      edgeType: CompressedTreeNode['edgeType'],
      children: CompressedTreeNode[] = [],
    ): CompressedTreeNode => ({
      rowId,
      parentRowId,
      actionId,
      castNumber,
      edgeType,
      repeatCount: 1,
      stepIndices: [1],
      signature: rowId,
      children,
    });

    const structuredTrees: CompressedTreeNode[] = [
      makeNode('cast_1', null, 'CAST_ROOT', 1, 'root', [
        makeNode('r1', 'cast_1', 'TAU', 1, 'draw', [
          makeNode('r2', 'r1', 'DIVIDE_3', 1, 'copy', [
            makeNode('r3', 'r2', 'PINGPONG_PATH', 1, 'divide'),
          ]),
          makeNode('r4', 'r1', 'DIVIDE_3', 1, 'divide', [
            makeNode('r5', 'r4', 'LIFETIME_DOWN', 1, 'divide', [
              makeNode('r6', 'r5', 'DIVIDE_10', 1, 'draw', [
                makeNode('r7', 'r6', 'PINGPONG_PATH', 1, 'divide'),
              ]),
              makeNode('r8', 'r5', 'ADD_DEATH_TRIGGER', 1, 'trigger'),
            ]),
          ]),
        ]),
      ]),
      makeNode('cast_2', null, 'CAST_ROOT', 2, 'root', [
        makeNode('r9', 'cast_2', 'REGENERATION_FIELD', 2, 'draw'),
      ]),
    ];

    // 1. Target resolution: Option A (exact rowId), Option B (semantic path selector), and null
    expect(resolveTreeNodeTarget(structuredTrees, null)).toBeNull();
    expect(resolveTreeNodeTarget(structuredTrees, '')).toBeNull();
    expect(resolveTreeNodeTarget(structuredTrees, 'r3')).toBe('r3');
    expect(resolveTreeNodeTarget(structuredTrees, 'cast_2')).toBe('cast_2');
    expect(resolveTreeNodeTarget(structuredTrees, '@1/TAU/DIVIDE_3[2]/LIFETIME_DOWN')).toBe('r5');
    expect(resolveTreeNodeTarget(structuredTrees, '**/DIVIDE_10/PINGPONG_PATH')).toBe('r7');
    expect(resolveTreeNodeTarget(structuredTrees, '**/TRG:ADD_DEATH_TRIGGER')).toBe('r8');
    expect(resolveTreeNodeTarget(structuredTrees, '**/PINGPONG_PATH#2')).toBe('r7');
    expect(resolveTreeNodeTarget(structuredTrees, '@2')).toBe('cast_2');

    // formatCompressedTreeText with showIds: true prints [rowId]
    const textWithIds = formatCompressedTreeText(structuredTrees, { showIds: true });
    expect(textWithIds).toContain('[cast_1]');
    expect(textWithIds).toContain('[r1]');
    expect(textWithIds).toContain('[r7]');

    // 2. Default compiled trace has zero sticky scroll backdrop/shadow, zero auto-highlight, and overflow-only reveal scroll
    const spells = Array.from({ length: 16 }, (_, i) => ({
      id: i % 2 === 0 ? 'LIGHT_BULLET' : 'SPITTER',
    }));
    const trace = await simulateWand(
      {
        actionsPerRound: 16,
        shuffleDeckWhenEmpty: false,
        manaMax: 5000,
        capacity: 16,
        spells,
      },
      {},
      { maxCasts: 1, maxSteps: 200 },
    );

    const defaultTl = await buildSceneTimeline(async (ctx) => {
      await compileWandTrace(ctx, trace, {
        modules: ['evalTree'],
        pacing: 'normal',
        speed: 1,
      });
    });

    for (let s = 0; s <= defaultTl.totalSteps; s++) {
      const st = defaultTl.getStepCompletedState(s);
      expect(st.activeTreeRowId).toBeNull();
    }

    const rowHeight = 26;
    const viewportH = 130; // Fits 5 rows cleanly; 6th row overflows
    const cfgSmall = createDefaultRenderConfig({
      width: 480,
      height: 180,
      modules: ['evalTree'],
      locale: 'en',
    });
    const innerH = computeModuleLayouts(480, 180, ['evalTree']).evalTree!.height - 36;
    expect(innerH).toBe(82); // Fits 3 rows cleanly; 4th row overflows

    const defaultSteps = defaultTl.getSteps();
    // No highlight fills or sticky backdrop anywhere during default render
    for (const step of defaultSteps) {
      const mock = createMockCanvasContext(480, 180);
      renderFrame(mock.ctx, defaultTl.evaluateStepFrame(step.stepIndex, 1), cfgSmall);
      expect(mock.fills.some((f) => f.fillStyle === '#111827')).toBe(false);
      expect(mock.fills.some((f) => f.fillStyle.startsWith('rgba(4, 7, 14,'))).toBe(false);
      expect(mock.fills.some((f) => f.fillStyle === 'rgba(56, 189, 248, 0.24)')).toBe(false);
      expect(mock.fills.some((f) => f.fillStyle === 'rgba(45, 212, 191, 0.25)')).toBe(false);
    }

    // Overflow-only reveal scroll verification using anchor scroll helper
    const flat16 = flattenCompressedTreeRows(
      defaultTl.getStepCompletedState(defaultTl.totalSteps).compressedTrees,
    );
    expect(flat16.length).toBeGreaterThanOrEqual(16);
    // Rows fitting in 130px (rows 0..4) have scrollY = 0
    expect(
      computeEvalTreeAnchorScrollY(
        flat16.slice(0, 5),
        { rowId: flat16[4].rowId, mode: 'reveal' },
        viewportH,
        rowHeight,
      ),
    ).toBe(0);
    // 6th row (index 5) reveals minimally at 6*26 - 130 = 26
    expect(
      computeEvalTreeAnchorScrollY(
        flat16.slice(0, 6),
        { rowId: flat16[5].rowId, mode: 'reveal' },
        viewportH,
        rowHeight,
      ),
    ).toBe(26);

    // Non-node-adding steps (card_move, action_end) preserve identical scrollY
    const cardMoveStep = defaultSteps.find(
      (s) => s.sourceEvent?.type === 'card_move' && s.stepIndex > 10,
    );
    expect(cardMoveStep).toBeDefined();
    const moveSample = defaultTl.evaluateStepFrame(cardMoveStep!.stepIndex, 1);
    const preRowsMove = flattenCompressedTreeRows(moveSample.preState.compressedTrees);
    const postRowsMove = flattenCompressedTreeRows(moveSample.postState.compressedTrees);
    expect(
      computeEvalTreeAnchorScrollY(preRowsMove, moveSample.preState.evalTreeScrollAnchor, viewportH, rowHeight),
    ).toBe(
      computeEvalTreeAnchorScrollY(postRowsMove, moveSample.postState.evalTreeScrollAnchor, viewportH, rowHeight),
    );

    // 3. Declarative treeFocusCues: exact step focus without freezing scroll, keeping only active row sticky at viewport top when scrolled past, and null clears sticky row
    const actionStarts = defaultSteps.filter((s) => s.sourceEvent?.type === 'action_start');
    expect(actionStarts.length).toBeGreaterThanOrEqual(14);
    const focusStep = actionStarts[6].sourceEvent!.stepIndex;
    const clearStep = actionStarts[12].sourceEvent!.stepIndex;
    const afterClearStep = actionStarts[14].sourceEvent!.stepIndex;

    const cueTl = await buildSceneTimeline(async (ctx) => {
      await compileWandTrace(ctx, trace, {
        modules: ['evalTree'],
        pacing: 'normal',
        speed: 1,
        treeFocusCues: [
          { step: focusStep, target: 'r6' },
          { step: clearStep, target: null },
        ],
      });
    });

    // No extra steps added by declarative cues
    expect(cueTl.totalSteps).toBe(defaultTl.totalSteps);

    const focusedState = cueTl.getStepCompletedState(focusStep);
    expect(focusedState.activeTreeRowId).toBe('r6');
    const focusedScroll = computeEvalTreeAnchorScrollY(
      flattenCompressedTreeRows(focusedState.compressedTrees),
      focusedState.evalTreeScrollAnchor,
      viewportH,
      rowHeight,
    );

    // Rendering the focused step draws the blue row highlight
    const mockFocused = createMockCanvasContext(480, 180);
    renderFrame(mockFocused.ctx, cueTl.evaluateStepFrame(focusStep, 1), cfgSmall);
    expect(mockFocused.fills.some((f) => f.fillStyle === 'rgba(56, 189, 248, 0.24)')).toBe(true);

    // While focused, subsequent new nodes STILL scroll the tree downward and pin only the focused node sticky at top (inner.y)
    const midHoldStep = actionStarts[10].sourceEvent!.stepIndex;
    const heldState = cueTl.getStepCompletedState(midHoldStep);
    expect(heldState.activeTreeRowId).toBe('r6');
    expect(heldState.compressedTrees[0].children.length).toBeGreaterThan(
      focusedState.compressedTrees[0].children.length,
    );
    const heldScroll = computeEvalTreeAnchorScrollY(
      flattenCompressedTreeRows(heldState.compressedTrees),
      heldState.evalTreeScrollAnchor,
      viewportH,
      rowHeight,
    );
    expect(heldScroll).toBeGreaterThan(focusedScroll);

    const evalSmallInnerTop = computeModuleLayouts(480, 180, ['evalTree']).evalTree!.y + 36;
    const mockSticky = createMockCanvasContext(480, 180);
    renderFrame(mockSticky.ctx, cueTl.evaluateStepFrame(midHoldStep, 1), cfgSmall);
    expect(
      mockSticky.fills.some(
        (f) => f.fillStyle === '#0e131f' && Math.round(f.y ?? -1) === Math.round(evalSmallInnerTop),
      ),
    ).toBe(true);
    expect(
      mockSticky.fills.some(
        (f) => f.fillStyle === 'rgba(56, 189, 248, 0.24)' && Math.abs((f.y ?? -999) - evalSmallInnerTop) <= 2,
      ),
    ).toBe(true);
    expect(
      mockSticky.fills.some(
        (f) => f.fillStyle === 'rgba(148, 163, 184, 0.38)' && Math.round(f.y ?? -1) === Math.round(evalSmallInnerTop + rowHeight - 1),
      ),
    ).toBe(true);

    // Clearing via target: null removes sticky row & highlight without jumping scroll
    const clearedState = cueTl.getStepCompletedState(clearStep);
    expect(clearedState.activeTreeRowId).toBeNull();
    const clearedScroll = computeEvalTreeAnchorScrollY(
      flattenCompressedTreeRows(clearedState.compressedTrees),
      clearedState.evalTreeScrollAnchor,
      viewportH,
      rowHeight,
    );
    expect(clearedScroll).toBeGreaterThanOrEqual(heldScroll);

    const mockCleared = createMockCanvasContext(480, 180);
    renderFrame(mockCleared.ctx, cueTl.evaluateStepFrame(clearStep, 1), cfgSmall);
    expect(mockCleared.fills.some((f) => f.fillStyle === 'rgba(56, 189, 248, 0.24)')).toBe(false);
    expect(mockCleared.fills.some((f) => f.fillStyle === 'rgba(148, 163, 184, 0.38)')).toBe(false);

    // New node arriving after clearing continues overflow reveal scrolling
    const resumedState = cueTl.getStepCompletedState(afterClearStep);
    expect(resumedState.activeTreeRowId).toBeNull();
    const resumedScroll = computeEvalTreeAnchorScrollY(
      flattenCompressedTreeRows(resumedState.compressedTrees),
      resumedState.evalTreeScrollAnchor,
      viewportH,
      rowHeight,
    );
    expect(resumedScroll).toBeGreaterThan(clearedScroll);

    // 4. Imperative ctx.anim.focusTreeNode inside defineScene (by path, then null to clear)
    const scene = defineScene(async (ctx) => {
      ctx.stage.setVisibleModules(['evalTree']);
      await ctx.anim.growTreeNode({
        rowId: 'cast_1',
        parentRowId: null,
        actionId: 'CAST_ROOT',
        edgeType: 'root',
      });
      await ctx.anim.growTreeNode({
        rowId: 'n1',
        parentRowId: 'cast_1',
        actionId: 'TAU',
        edgeType: 'draw',
      });
      await ctx.anim.growTreeNode({
        rowId: 'n2',
        parentRowId: 'n1',
        actionId: 'POLLEN',
        edgeType: 'copy',
      });
      await ctx.anim.focusTreeNode({ target: 'TAU/ACT:POLLEN' });
      await ctx.anim.focusTreeNode({ target: null });
    });
    const impTl = await buildSceneTimeline(scene, { pacing: 'normal' });
    expect(impTl.getStepCompletedState(3).activeTreeRowId).toBeNull();
    expect(impTl.getStepCompletedState(4).activeTreeRowId).toBe('n2');
    expect(impTl.getStepCompletedState(5).activeTreeRowId).toBeNull();
    expect(
      resolveTreeNodeTarget(impTl.getStepCompletedState(3).compressedTrees, 'TAU/CPY:POLLEN'),
    ).toBe('n2');
  });

  it('compiles and renders DRAW_EAT self-discard inside multicast with exact StageState parity', async () => {
    const trace = await simulateWand(
      {
        actionsPerRound: 1,
        manaMax: 500,
        spells: [{ id: 'BURST_2' }, { id: 'DRAW_EAT' }, { id: 'LIGHT_BULLET' }],
      },
      {},
      { maxCasts: 1, maxSteps: 100 },
    );

    const timeline = await buildSceneTimeline(async (ctx) => {
      await compileWandTrace(ctx, trace, {
        modules: ['deckFlow', 'evalTree', 'evalStack'],
        pacing: 'normal',
        speed: 1,
      });
    });

    for (const step of timeline.getSteps()) {
      const ev = step.sourceEvent;
      if (!ev) continue;
      const st = timeline.getStepCompletedState(step.stepIndex);
      expect(st.deck.map((c) => c.instanceId)).toEqual(ev.deck.map((c) => c.instanceId));
      expect(st.hand.map((c) => c.instanceId)).toEqual(ev.hand.map((c) => c.instanceId));
      expect(st.discarded.map((c) => c.instanceId)).toEqual(ev.discarded.map((c) => c.instanceId));
    }

    const selfDiscardStep = timeline
      .getSteps()
      .find(
        (s) =>
          s.sourceEvent?.type === 'card_move' &&
          s.sourceEvent.info.actionId === 'DRAW_EAT' &&
          s.sourceEvent.info.source === 'hand' &&
          s.sourceEvent.info.dest === 'discarded',
      );
    expect(selfDiscardStep).toBeDefined();

    const mockMid = createMockCanvasContext(1280, 720);
    const cfg = createDefaultRenderConfig({ modules: ['deckFlow', 'evalTree', 'evalStack'], locale: 'en' });
    renderFrame(mockMid.ctx, timeline.evaluateStepFrame(selfDiscardStep!.stepIndex, 0.5), cfg);
    expect(mockMid.calls.length).toBeGreaterThan(0);
  });

  it('renders ACT edge badge, r: N / i: M depth badges (limit-only vs focus-revealed), and 50% recursion-limit row dimming', async () => {
    const recTrace = await simulateWand(
      {
        actionsPerRound: 1,
        manaMax: 5000,
        capacity: 4,
        spells: [{ id: 'TAU' }, { id: 'GAMMA' }, { id: 'LIGHT_BULLET' }, { id: 'OMEGA' }],
      },
      {},
      { maxCasts: 1, maxSteps: 200 },
    );

    const divTrace = await simulateWand(
      {
        actionsPerRound: 1,
        manaMax: 5000,
        capacity: 4,
        spells: [{ id: 'DIVIDE_10' }, { id: 'DIVIDE_10' }, { id: 'DIVIDE_10' }, { id: 'LIGHT_BULLET' }],
      },
      {},
      { maxCasts: 1, maxSteps: 1000 },
    );

    const cfgEn = createDefaultRenderConfig({ width: 800, height: 600, modules: ['evalTree'], locale: 'en' });
    const mockSprites = {
      load: async () => ({ width: 16, height: 16 }),
      getSync: () => ({ width: 16, height: 16 }),
    };

    // 1. Compressed text format uses [ACT], [r: 3], [i: 3] and never [REC LIMIT]
    const recText = formatCompressedTreeText(recTrace.compressedTrees, { locale: 'en' });
    expect(recText).toContain('[ACT]');
    expect(recText).toContain('[r: 3]');
    expect(recText).not.toContain('CPY');
    expect(recText).not.toContain('REC LIMIT');

    const divText = formatCompressedTreeText(divTrace.compressedTrees, { locale: 'en' });
    expect(divText).toContain('[i: 3]');

    // 2. Default unfocused full-tree render: ACT shown (no CPY), r: 0/1/2 hidden, red r: 3 shown & dimmed 50% from icon onward
    const recMetrics = measureCompressedTreeCanvas(recTrace.compressedTrees);
    const mockRecDefault = createMockCanvasContext(recMetrics.width, recMetrics.height);
    renderFullCompressedTree(mockRecDefault.ctx, recTrace.compressedTrees, {
      locale: 'en',
      sprites: mockSprites,
    });
    expect(mockRecDefault.fillTexts.some((t) => t.text === 'ACT')).toBe(true);
    expect(mockRecDefault.fillTexts.some((t) => t.text === 'CPY')).toBe(false);
    expect(mockRecDefault.fillTexts.some((t) => t.text === '[REC LIMIT]')).toBe(false);
    expect(mockRecDefault.fillTexts.some((t) => t.text === 'r: 0')).toBe(false);
    expect(mockRecDefault.fillTexts.some((t) => t.text === 'r: 1')).toBe(false);
    expect(mockRecDefault.fillTexts.some((t) => t.text === 'r: 2')).toBe(false);

    const recLimitBadge = mockRecDefault.fillTexts.find((t) => t.text === 'r: 3');
    expect(recLimitBadge).toBeDefined();
    expect(recLimitBadge!.fillStyle).toBe('#f87171');
    expect(recLimitBadge!.globalAlpha).toBe(0.5);

    // On the dimmed row, icon + spell name are 0.5 alpha while edge badge ACT stays full 1.0 alpha
    const sameRowTexts = mockRecDefault.fillTexts.filter((t) => Math.abs(t.y - recLimitBadge!.y) <= 1);
    const actOnSameRow = sameRowTexts.find((t) => t.text === 'ACT');
    const nameOnSameRow = sameRowTexts.find(
      (t) => (t.text === 'TAU' || t.text === 'Tau') && t.fillStyle === '#ffffff',
    );
    expect(actOnSameRow?.globalAlpha).toBe(1);
    expect(nameOnSameRow).toBeDefined();
    expect(nameOnSameRow?.globalAlpha).toBe(0.5);
    expect(recLimitBadge!.x).toBeGreaterThan(nameOnSameRow!.x);
    expect(
      mockRecDefault.drawImages.some((d) => Math.abs(d.dy - (recLimitBadge!.y - 8)) <= 4 && d.globalAlpha === 0.5),
    ).toBe(true);

    // 3. Focusing non-exceeded recursive node (OMEGA at r: 2) shows green r: 2 at full alpha 1
    const omegaRowId = resolveTreeNodeTarget(recTrace.compressedTrees, '**/OMEGA')!;
    const mockRecFocused = createMockCanvasContext(recMetrics.width, recMetrics.height);
    renderFullCompressedTree(mockRecFocused.ctx, recTrace.compressedTrees, {
      locale: 'en',
      activeRowId: omegaRowId,
      sprites: mockSprites,
    });
    const r2Badge = mockRecFocused.fillTexts.find((t) => t.text === 'r: 2');
    expect(r2Badge).toBeDefined();
    expect(r2Badge!.fillStyle).toBe('#4ade80');
    expect(r2Badge!.globalAlpha).toBe(1);

    // Focusing non-recursive, non-divide spell shows neither r: N nor i: M
    const sparkRowId = resolveTreeNodeTarget(recTrace.compressedTrees, '**/OMEGA/LIGHT_BULLET')!;
    const mockSparkFocused = createMockCanvasContext(recMetrics.width, recMetrics.height);
    renderFullCompressedTree(mockSparkFocused.ctx, recTrace.compressedTrees, {
      locale: 'en',
      activeRowId: sparkRowId,
    });
    expect(mockSparkFocused.fillTexts.some((t) => t.text.startsWith('r: ') && t.text !== 'r: 3')).toBe(false);
    expect(mockSparkFocused.fillTexts.some((t) => t.text.startsWith('i: '))).toBe(false);

    // 4. Divide By default vs focused: i: 1 & i: 2 hidden by default; red i: 3 shown between name & × 10 with NO dimming
    const divMetrics = measureCompressedTreeCanvas(divTrace.compressedTrees);
    const mockDivDefault = createMockCanvasContext(divMetrics.width, divMetrics.height);
    renderFullCompressedTree(mockDivDefault.ctx, divTrace.compressedTrees, {
      locale: 'en',
      sprites: mockSprites,
    });
    expect(mockDivDefault.fillTexts.some((t) => t.text === 'i: 1')).toBe(false);
    expect(mockDivDefault.fillTexts.some((t) => t.text === 'i: 2')).toBe(false);
    const i3Badge = mockDivDefault.fillTexts.find((t) => t.text === 'i: 3');
    expect(i3Badge).toBeDefined();
    expect(i3Badge!.fillStyle).toBe('#f87171');
    expect(i3Badge!.globalAlpha).toBe(1);
    const x10OnDiv3 = mockDivDefault.fillTexts.find(
      (t) => t.text === '× 10' && Math.abs(t.y - i3Badge!.y) <= 1,
    );
    const nameOnDiv3 = mockDivDefault.fillTexts.find(
      (t) => t.text.toLowerCase().includes('divide') && Math.abs(t.y - i3Badge!.y) <= 1,
    );
    expect(nameOnDiv3).toBeDefined();
    expect(x10OnDiv3).toBeDefined();
    expect(i3Badge!.x).toBeGreaterThan(nameOnDiv3!.x);
    expect(x10OnDiv3!.x).toBeGreaterThan(i3Badge!.x);
    expect(nameOnDiv3!.globalAlpha).toBe(1);

    // Focusing i: 2 DIVIDE_10 reveals light-blue i: 2 between spell name & × 10
    const div2RowId = resolveTreeNodeTarget(divTrace.compressedTrees, '**/DIVIDE_10/DIVIDE_10')!;
    const divTl = await buildSceneTimeline(async (ctx) => {
      await compileWandTrace(ctx, divTrace, {
        modules: ['evalTree'],
        pacing: 'normal',
        treeFocusCues: [{ step: divTrace.totalSteps, target: div2RowId }],
      });
    });
    const mockDivFocused = createMockCanvasContext(800, 600);
    renderFrame(mockDivFocused.ctx, divTl.evaluateStepFrame(divTl.totalSteps, 1), cfgEn, {
      sprites: mockSprites,
    });
    const i2Badge = mockDivFocused.fillTexts.find((t) => t.text === 'i: 2');
    expect(i2Badge).toBeDefined();
    expect(i2Badge!.fillStyle).toBe('#7dd3fc');
    const x10OnDiv2 = mockDivFocused.fillTexts.find(
      (t) => t.text === '× 10' && Math.abs(t.y - i2Badge!.y) <= 1,
    );
    expect(x10OnDiv2).toBeDefined();
    expect(x10OnDiv2!.x).toBeGreaterThan(i2Badge!.x);

    // 5. Detailed mode on full-tree export & text export shows ALL r: N and i: M badges without focus
    const mockRecDetailed = createMockCanvasContext(recMetrics.width, recMetrics.height);
    renderFullCompressedTree(mockRecDetailed.ctx, recTrace.compressedTrees, {
      locale: 'en',
      detailed: true,
      sprites: mockSprites,
    });
    for (const rTag of ['r: 0', 'r: 1', 'r: 2'] as const) {
      const b = mockRecDetailed.fillTexts.find((t) => t.text === rTag);
      expect(b).toBeDefined();
      expect(b!.fillStyle).toBe('#4ade80');
      expect(b!.globalAlpha).toBe(1);
    }
    const r3Detailed = mockRecDetailed.fillTexts.find((t) => t.text === 'r: 3');
    expect(r3Detailed).toBeDefined();
    expect(r3Detailed!.fillStyle).toBe('#f87171');
    expect(r3Detailed!.globalAlpha).toBe(0.5);
    expect(mockRecDetailed.fillTexts.some((t) => t.text.startsWith('i: '))).toBe(false);

    const mockDivDetailed = createMockCanvasContext(divMetrics.width, divMetrics.height);
    renderFullCompressedTree(mockDivDetailed.ctx, divTrace.compressedTrees, {
      locale: 'en',
      detailed: true,
      sprites: mockSprites,
    });
    for (const iTag of ['i: 1', 'i: 2'] as const) {
      const b = mockDivDetailed.fillTexts.find((t) => t.text === iTag);
      expect(b).toBeDefined();
      expect(b!.fillStyle).toBe('#7dd3fc');
      expect(b!.globalAlpha).toBe(1);
    }
    const i3Detailed = mockDivDetailed.fillTexts.find((t) => t.text === 'i: 3');
    expect(i3Detailed).toBeDefined();
    expect(i3Detailed!.fillStyle).toBe('#f87171');
    expect(i3Detailed!.globalAlpha).toBe(1);

    const detailedRecTxt = formatCompressedTreeText(recTrace.compressedTrees, {
      locale: 'en',
      detailed: true,
    });
    expect(detailedRecTxt).toContain('[r: 0]');
    expect(detailedRecTxt).toContain('[r: 1]');
    expect(detailedRecTxt).toContain('[r: 2]');
    expect(detailedRecTxt).toContain('[r: 3]');

    const detailedDivTxt = formatCompressedTreeText(divTrace.compressedTrees, {
      locale: 'en',
      detailed: true,
    });
    expect(detailedDivTxt).toContain('[i: 1]');
    expect(detailedDivTxt).toContain('[i: 2]');
    expect(detailedDivTxt).toContain('[i: 3]');
  });

  it('does not scroll EvalTree upward on subtree merge (leaving blank space) and animates collapsing rows upward', async () => {
    // 1. Real simulated wand: DIVIDE_3 -> TAU(ARROW, SPITTER) creates multi-row folds, followed by many drawn spells
    const extraTail = Array.from({ length: 12 }, (_, i) => ({
      id: i % 2 === 0 ? 'LIGHT_BULLET' : 'CHAINSAW',
    }));
    const trace = await simulateWand(
      {
        actionsPerRound: 15,
        shuffleDeckWhenEmpty: false,
        manaMax: 5000,
        capacity: 17,
        spells: [
          { id: 'DIVIDE_3' },
          { id: 'TAU' },
          { id: 'ARROW' },
          { id: 'SPITTER' },
          ...extraTail,
        ],
      },
      {},
      { maxCasts: 1, maxSteps: 300 },
    );

    const tl = await buildSceneTimeline(async (ctx) => {
      await compileWandTrace(ctx, trace, {
        modules: ['evalTree'],
        pacing: 'normal',
        speed: 1,
      });
    });

    const cfg = createDefaultRenderConfig({
      width: 480,
      height: 360,
      modules: ['evalTree'],
      locale: 'en',
    });
    const rowHeight = 26;
    const evalLayout = computeModuleLayouts(480, 360, ['evalTree']).evalTree!;
    const viewportH = evalLayout.height - 36; // ~262px (10 rows), showing both prefix & collapsing rows

    // Find a multi-row subtree merge step where tree shrinks while scrolled down (> 0)
    let mergeStepIdx = -1;
    let mergePreScrollY = 0;
    for (const s of tl.getSteps()) {
      const sample = tl.evaluateStepFrame(s.stepIndex, 1);
      const preRows = flattenCompressedTreeRows(sample.preState.compressedTrees);
      const postRows = flattenCompressedTreeRows(sample.postState.compressedTrees);
      const fold = detectEvalTreeFoldTransition(preRows, postRows);
      if (fold && fold.removedCount >= 2) {
        const preY = computeEvalTreeAnchorScrollY(
          preRows,
          sample.preState.evalTreeScrollAnchor,
          viewportH,
          rowHeight,
        );
        if (preY > 0) {
          mergeStepIdx = s.stepIndex;
          mergePreScrollY = preY;
          break;
        }
      }
    }
    expect(mergeStepIdx).toBeGreaterThan(0);
    expect(mergePreScrollY).toBeGreaterThan(0);

    const mergeSample = tl.evaluateStepFrame(mergeStepIdx, 0.5);
    const preRowsMerge = flattenCompressedTreeRows(mergeSample.preState.compressedTrees);
    const postRowsMerge = flattenCompressedTreeRows(mergeSample.postState.compressedTrees);
    const detectedFold = detectEvalTreeFoldTransition(preRowsMerge, postRowsMerge)!;
    expect(detectedFold).not.toBeNull();
    expect(detectedFold.removedCount).toBeGreaterThanOrEqual(2);
    expect(detectedFold.targetRowId).not.toBeNull();

    // Scroll stays strictly unchanged (no upward scroll), naturally leaving blank space below
    const mergePostScrollY = computeEvalTreeAnchorScrollY(
      postRowsMerge,
      mergeSample.postState.evalTreeScrollAnchor,
      viewportH,
      rowHeight,
    );
    expect(mergePostScrollY).toBe(mergePreScrollY);

    // Mid-collapse animation: collapsing rows slide upward and fade out while prefix stays locked at alpha 1
    const mockEarly = createMockCanvasContext(480, 360);
    renderFrame(mockEarly.ctx, tl.evaluateStepFrame(mergeStepIdx, 0.25), cfg);
    const mockLate = createMockCanvasContext(480, 360);
    renderFrame(mockLate.ctx, tl.evaluateStepFrame(mergeStepIdx, 0.75), cfg);

    // Visible prefix rows inside EvalTree viewport remain anchored at identical Y and alpha = 1
    const innerTop = evalLayout.y + 36;
    const earlyPrefixTexts = mockEarly.fillTexts.filter(
      (t) => t.y >= innerTop && t.globalAlpha === 1,
    );
    const latePrefixTexts = mockLate.fillTexts.filter(
      (t) => t.y >= innerTop && t.globalAlpha === 1,
    );
    expect(earlyPrefixTexts.length).toBeGreaterThan(0);
    expect(latePrefixTexts[0].text).toBe(earlyPrefixTexts[0].text);
    expect(latePrefixTexts[0].y).toBe(earlyPrefixTexts[0].y);

    // Collapsing Band 2 rows emit fading text (0 < alpha(0.75) < alpha(0.25) < 1) and move upward
    const isBand2Fade = (t: { globalAlpha: number; y: number }) =>
      t.y >= innerTop &&
      t.globalAlpha > 0 &&
      t.globalAlpha < 1 &&
      Math.abs(t.globalAlpha - 0.5) > 0.05;
    const earlyFading = mockEarly.fillTexts.filter(isBand2Fade);
    const lateFading = mockLate.fillTexts.filter(isBand2Fade);
    expect(earlyFading.length).toBeGreaterThan(0);
    expect(lateFading.length).toBeGreaterThan(0);
    expect(lateFading[0].globalAlpha).toBeLessThan(earlyFading[0].globalAlpha);
    expect(lateFading[0].y).toBeLessThan(earlyFading[0].y);

    // Following nodes that fit inside the opened blank space keep scrollY untouched, then later nodes overflow & scroll again
    let sawSameScrollAdd = false;
    let sawLaterScrollIncrease = false;
    for (let idx = mergeStepIdx + 1; idx <= tl.totalSteps; idx++) {
      const stSample = tl.evaluateStepFrame(idx, 1);
      const preR = flattenCompressedTreeRows(stSample.preState.compressedTrees);
      const postR = flattenCompressedTreeRows(stSample.postState.compressedTrees);
      if (postR.length > preR.length) {
        const yBefore = computeEvalTreeAnchorScrollY(
          preR,
          stSample.preState.evalTreeScrollAnchor,
          viewportH,
          rowHeight,
        );
        const yAfter = computeEvalTreeAnchorScrollY(
          postR,
          stSample.postState.evalTreeScrollAnchor,
          viewportH,
          rowHeight,
        );
        if (yBefore === mergePostScrollY && yAfter === mergePostScrollY) {
          sawSameScrollAdd = true;
        }
        if (yAfter > mergePostScrollY) {
          sawLaterScrollIncrease = true;
          break;
        }
      }
    }
    expect(sawSameScrollAdd).toBe(true);
    expect(sawLaterScrollIncrease).toBe(true);

    // 2. Manual defineScene with ctx.anim.foldTreeSubtree and a suffix node below
    const manualScene = defineScene(async (ctx) => {
      ctx.stage.setVisibleModules(['evalTree']);
      await ctx.anim.growTreeNode({ rowId: 'cast_1', parentRowId: null, actionId: 'CAST_ROOT', edgeType: 'root' });
      await ctx.anim.growTreeNode({ rowId: 'n1', parentRowId: 'cast_1', actionId: 'LIGHT_BULLET', edgeType: 'draw' });
      await ctx.anim.growTreeNode({ rowId: 'n2', parentRowId: 'cast_1', actionId: 'SPITTER', edgeType: 'draw' });
      await ctx.anim.growTreeNode({ rowId: 'n3', parentRowId: 'cast_1', actionId: 'ARROW', edgeType: 'draw' });
      await ctx.anim.growTreeNode({ rowId: 'n4', parentRowId: 'cast_1', actionId: 'CHAINSAW', edgeType: 'draw' });
      await ctx.anim.growTreeNode({ rowId: 'n5', parentRowId: 'cast_1', actionId: 'CHAINSAW', edgeType: 'draw' });
      await ctx.anim.growTreeNode({ rowId: 'n6', parentRowId: 'cast_1', actionId: 'SPARK', edgeType: 'draw' });
      await ctx.anim.foldTreeSubtree({ targetRowId: 'n4', removedRowId: 'n5', repeatCount: 2 });
    });
    const manualTl = await buildSceneTimeline(manualScene, { pacing: 'normal' });
    const foldStep = manualTl.getStepCompletedState(manualTl.totalSteps);
    const beforeFoldSample = manualTl.evaluateStepFrame(manualTl.totalSteps, 0);
    const manualPreRows = flattenCompressedTreeRows(beforeFoldSample.preState.compressedTrees);
    const manualPostRows = flattenCompressedTreeRows(foldStep.compressedTrees);
    const manualPreScroll = computeEvalTreeAnchorScrollY(
      manualPreRows,
      beforeFoldSample.preState.evalTreeScrollAnchor,
      130,
      rowHeight,
    );
    const manualPostScroll = computeEvalTreeAnchorScrollY(
      manualPostRows,
      foldStep.evalTreeScrollAnchor,
      130,
      rowHeight,
    );
    expect(manualPreScroll).toBeGreaterThan(0);
    expect(manualPostScroll).toBe(manualPreScroll);

    // Suffix row ('SPARK') smoothly slides upward during fold
    const mockManualEarly = createMockCanvasContext(480, 230);
    renderFrame(mockManualEarly.ctx, manualTl.evaluateStepFrame(manualTl.totalSteps, 0.2), {
      ...cfg,
      height: 230,
    });
    const mockManualLate = createMockCanvasContext(480, 230);
    renderFrame(mockManualLate.ctx, manualTl.evaluateStepFrame(manualTl.totalSteps, 0.8), {
      ...cfg,
      height: 230,
    });
    const sparkEarly = mockManualEarly.fillTexts.find((t) => t.text === 'SPARK');
    const sparkLate = mockManualLate.fillTexts.find((t) => t.text === 'SPARK');
    expect(sparkEarly).toBeDefined();
    expect(sparkLate).toBeDefined();
    expect(sparkLate!.y).toBeLessThan(sparkEarly!.y);
  });

  it('expands Spell Spotlight sub-steps, auto-focuses EvalTree, supports nested pause/resume, illuminates Draw/ACT children, and uncompresses non-RESET bulk moves', async () => {
    // 1. Nested Spotlight: outer LIGHT_BULLET_TRIGGER + inner DAMAGE (4+ lines scrolling), plus CHAINSAW
    const trace = await simulateWand(
      {
        actionsPerRound: 1,
        manaMax: 500,
        capacity: 4,
        spells: [
          { id: 'LIGHT_BULLET_TRIGGER' },
          { id: 'DAMAGE' },
          { id: 'HEAVY_SHOT' },
          { id: 'CHAINSAW' },
        ],
      },
      {},
      { maxCasts: 1, maxSteps: 200 },
    );

    // Baseline (no spotlight) stays unchanged
    const baseTl = await buildSceneTimeline(
      async (ctx) => {
        await compileWandTrace(ctx, trace, { pacing: 'normal' });
      },
      { pacing: 'normal' },
    );

    // Spotlight on outer LIGHT_BULLET_TRIGGER and inner HEAVY_SHOT
    const spotTl = await buildSceneTimeline(
      async (ctx) => {
        await compileWandTrace(ctx, trace, {
          pacing: 'normal',
          spotlightNodes: [
            { target: '@1/LIGHT_BULLET_TRIGGER', mode: 'once' },
            { target: '@1/LIGHT_BULLET_TRIGGER/TRG:DAMAGE/HEAVY_SHOT', mode: 'once' },
          ],
        });
      },
      { pacing: 'normal' },
    );

    expect(spotTl.totalSteps).toBeGreaterThan(baseTl.totalSteps);

    const steps = spotTl.getSteps();
    const enterTriggerIdx = steps.findIndex((s) =>
      s.ops.some((op) => op.type === 'enter_spotlight' && op.payload.actionId === 'LIGHT_BULLET_TRIGGER'),
    );
    const enterHeavyIdx = steps.findIndex((s) =>
      s.ops.some((op) => op.type === 'enter_spotlight' && op.payload.actionId === 'HEAVY_SHOT'),
    );
    const exitHeavyIdx = steps.findIndex((s) =>
      s.ops.some((op) => op.type === 'exit_spotlight' &&
        spotTl.getStepCompletedState(s.stepIndex - 1).spotlightStack.at(-1)?.actionId === 'HEAVY_SHOT'),
    );
    const exitTriggerIdx = steps.findIndex((s) =>
      s.ops.some((op) => op.type === 'exit_spotlight' &&
        spotTl.getStepCompletedState(s.stepIndex - 1).spotlightStack.at(-1)?.actionId === 'LIGHT_BULLET_TRIGGER'),
    );

    expect(enterTriggerIdx).toBeGreaterThanOrEqual(0);
    expect(enterHeavyIdx).toBeGreaterThan(enterTriggerIdx);
    expect(exitHeavyIdx).toBeGreaterThan(enterHeavyIdx);
    expect(exitTriggerIdx).toBeGreaterThan(exitHeavyIdx);

    // Inserted pause step immediately after enter_spotlight, and inserted red ■ Exit step immediately before exit_spotlight
    expect(steps[enterTriggerIdx + 1]?.label).toBe('Spotlight: Hold');
    expect(steps[enterTriggerIdx + 1]?.ops[0]?.type).toBe('wait');
    expect(steps[enterHeavyIdx + 1]?.label).toBe('Spotlight: Hold');
    expect(steps[exitHeavyIdx - 1]?.label).toBe('Spotlight: ■ Exit');
    expect(steps[exitHeavyIdx - 1]?.ops.some((op) => op.type === 'spotlight_log')).toBe(true);
    expect(steps[exitTriggerIdx - 1]?.label).toBe('Spotlight: ■ Exit');

    // Auto EvalTree focus on enter, nested switch, restore outer, and clear on outermost exit
    const stateAfterTriggerEnter = spotTl.getStepCompletedState(enterTriggerIdx + 1);
    expect(stateAfterTriggerEnter.spotlightStack.length).toBe(1);
    expect(stateAfterTriggerEnter.activeTreeRowId).toBe(stateAfterTriggerEnter.spotlightStack[0].rowId);
    const outerEntriesBeforeNest = spotTl.getStepCompletedState(enterHeavyIdx).spotlightStack[0].entries;
    expect(outerEntriesBeforeNest.length).toBeGreaterThanOrEqual(2); // P + light_bullet [TRG], Draw(1)

    // Drawn child DAMAGE stays illuminated in outer spotlight until DAMAGE finishes (or nested HEAVY_SHOT enters)
    const stateBeforeDamage = spotTl.getStepCompletedState(enterHeavyIdx);
    expect(stateBeforeDamage.spotlightStack[0].litChildInstanceIds.length).toBeGreaterThanOrEqual(1);

    // Nested HEAVY_SHOT pauses outer LIGHT_BULLET_TRIGGER, switches EvalTree focus, and appends ■ Exit before popping
    const stateInHeavy = spotTl.getStepCompletedState(exitHeavyIdx);
    expect(stateInHeavy.spotlightStack.length).toBe(2);
    expect(stateInHeavy.spotlightStack[1].actionId).toBe('HEAVY_SHOT');
    expect(stateInHeavy.spotlightStack[1].entries.length).toBeGreaterThanOrEqual(5); // triggers 4+ line scroll + Exit
    const exitLogEntry = stateInHeavy.spotlightStack[1].entries.at(-1);
    expect(exitLogEntry?.category).toBe('exit');
    expect(exitLogEntry?.textEn).toBe('■ Exit');
    expect(exitLogEntry?.accentColor).toBe('#f87171');
    expect(stateInHeavy.activeTreeRowId).toBe(stateInHeavy.spotlightStack[1].rowId);

    // Exiting HEAVY_SHOT restores outer LIGHT_BULLET_TRIGGER with its previous entries preserved
    const stateResumedTrigger = spotTl.getStepCompletedState(exitHeavyIdx + 1);
    expect(stateResumedTrigger.spotlightStack.length).toBe(1);
    expect(stateResumedTrigger.spotlightStack[0].actionId).toBe('LIGHT_BULLET_TRIGGER');
    expect(stateResumedTrigger.spotlightStack[0].entries.length).toBe(outerEntriesBeforeNest.length);
    expect(stateResumedTrigger.activeTreeRowId).toBe(stateResumedTrigger.spotlightStack[0].rowId);

    // Exiting outermost spotlight clears EvalTree focus
    const stateAfterTriggerExit = spotTl.getStepCompletedState(exitTriggerIdx + 1);
    expect(stateAfterTriggerExit.spotlightStack.length).toBe(0);
    expect(stateAfterTriggerExit.activeTreeRowId).toBeNull();

    // 1. EvalTree spotlight target badge (⊙): compact white-bg pill matches edge badge height (14px) in animated EvalTree, NEVER in full tree export
    const cfgTreeSpot = createDefaultRenderConfig({ width: 1280, height: 720, modules: ['evalTree'] });
    const mockEnterTree = createMockCanvasContext(1280, 720);
    const enterTreeSample = spotTl.evaluateStepFrame(enterTriggerIdx + 1, 1);
    renderFrame(
      mockEnterTree.ctx,
      { ...enterTreeSample, postState: { ...enterTreeSample.postState, visibleModules: ['evalTree'] } },
      cfgTreeSpot,
    );
    expect(mockEnterTree.fills.some((f) => f.fillStyle === '#ffffff' && (f.w ?? 0) === 14 && (f.h ?? 0) === 14)).toBe(true);

    const treeExportMetrics = measureCompressedTreeCanvas(trace.compressedTrees);
    const mockExportTree = createMockCanvasContext(treeExportMetrics.width, treeExportMetrics.height);
    renderFullCompressedTree(mockExportTree.ctx, trace.compressedTrees, { locale: 'en' });
    expect(mockExportTree.fills.some((f) => f.fillStyle === '#ffffff' && (f.w ?? 0) >= 12 && (f.h ?? 0) <= 24)).toBe(false);

    // 2. Render mid-transition & scrolling frames cleanly to both mock canvas and real PNG buffer
    const cfg = createDefaultRenderConfig({
      width: 1280,
      height: 720,
      modules: ['deckFlow', 'evalTree', 'evalStack', 'castState'],
    });
    const scrollMidSample = spotTl.evaluateStepFrame(exitHeavyIdx, 0.5);
    const mockCtx = createMockCanvasContext(1280, 720);
    renderFrame(mockCtx.ctx, scrollMidSample, cfg);
    expect(mockCtx.fillTexts.some((t) => t.text === 'HEAVY_SHOT')).toBe(true);
    // White Spotlight borders & no 'SPOT'/'聚焦' text
    expect(mockCtx.fillTexts.some((t) => t.text === 'SPOT' || t.text === '聚焦')).toBe(false);
    expect(mockCtx.strokes.some((st) => st.strokeStyle === '#ffffff' && st.lineDash.length === 0)).toBe(true);

    // Different-card Spotlight transition smoothly slides a single white card frame and morphs one info box
    const switchSample = spotTl.evaluateStepFrame(enterHeavyIdx + 1, 0.5);
    const mockSwitchDeck = createMockCanvasContext(1280, 720);
    renderFrame(
      mockSwitchDeck.ctx,
      { ...switchSample, postState: { ...switchSample.postState, visibleModules: ['deckFlow'] } },
      createDefaultRenderConfig({ modules: ['deckFlow'] }),
    );
    const switchCardFrames = mockSwitchDeck.strokes.filter(
      (st) => st.strokeStyle === '#ffffff' && st.lineDash.length === 0 && st.lineWidth === 2.5 && (st.w ?? 0) <= 70,
    );
    expect(switchCardFrames.length).toBe(1);

    // Bright orange cursor gliding mid-step during Spotlight stays dimmed (< 0.5 alpha, Bug 8 fix)
    const brightOrangeDuringSpot = mockSwitchDeck.strokes.filter(
      (st) => st.strokeStyle === '#f97316' && st.lineWidth === 2.5,
    );
    expect(brightOrangeDuringSpot.length).toBeGreaterThanOrEqual(1);
    expect(brightOrangeDuringSpot.every((st) => st.globalAlpha < 0.5)).toBe(true);

    // Spotlight draw step during LIGHT_BULLET_TRIGGER draws full-brightness blue dashed frame in DeckFlow
    const spotDrawStep = steps.find(
      (s) => s.ops.some((op) => op.type === 'move_card' && op.payload.spotlightDraw === true),
    );
    expect(spotDrawStep).toBeDefined();
    const mockSpotDraw = createMockCanvasContext(1280, 720);
    const spotDrawSample = spotTl.evaluateStepFrame(spotDrawStep!.stepIndex, 0.5);
    renderFrame(
      mockSpotDraw.ctx,
      { ...spotDrawSample, postState: { ...spotDrawSample.postState, visibleModules: ['deckFlow'] } },
      createDefaultRenderConfig({ modules: ['deckFlow'] }),
    );
    expect(
      mockSpotDraw.strokes.some(
        (st) => st.strokeStyle === '#38bdf8' && st.lineDash.length > 0 && st.globalAlpha === 1,
      ),
    ).toBe(true);

    // Eval Stack renders ALL spotlightStack members (outer paused + inner active) in full-brightness solid white,
    // and when LIGHT_BULLET_TRIGGER runs DAMAGE (non-spotlighted direct child) before HEAVY_SHOT enters, DAMAGE gets white dashed frame!
    const damageEvalStep = steps.find(
      (s) =>
        s.stepIndex > enterTriggerIdx &&
        s.stepIndex < enterHeavyIdx &&
        s.ops.some((op) => op.type === 'push_active_action' && op.payload.actionId === 'DAMAGE'),
    );
    expect(damageEvalStep).toBeDefined();
    const mockEvalStackChild = createMockCanvasContext(1280, 720);
    const damageSample = spotTl.evaluateStepFrame(damageEvalStep!.stepIndex + 1, 1);
    renderFrame(
      mockEvalStackChild.ctx,
      { ...damageSample, postState: { ...damageSample.postState, visibleModules: ['evalStack', 'deckFlow'] } },
      createDefaultRenderConfig({ modules: ['evalStack', 'deckFlow'] }),
    );
    // Solid white frame for LIGHT_BULLET_TRIGGER + dashed white frame for direct child DAMAGE
    expect(
      mockEvalStackChild.strokes.some(
        (st) => st.strokeStyle === '#ffffff' && st.lineDash.length === 0 && st.globalAlpha === 1,
      ),
    ).toBe(true);
    expect(
      mockEvalStackChild.strokes.some(
        (st) => st.strokeStyle === '#ffffff' && st.lineDash.length > 0 && st.globalAlpha === 1,
      ),
    ).toBe(true);

    const pngBuf = renderSampleToPngBuffer(scrollMidSample, cfg);
    expect(pngBuf.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    // Same-spell re-spotlight shake & ACT dashed execution frame check via wand3_divide3 nested DUPLICATE (r5 -> r25)
    const dupTrace = await simulateWand(
      {
        actionsPerRound: 26,
        shuffleDeckWhenEmpty: false,
        castDelay: 10,
        reloadTime: 20,
        manaMax: 10000,
        capacity: 10,
        spells: [
          { id: 'ADD_TRIGGER' },
          { id: 'CHAINSAW' },
          { id: 'DRAW_EAT' },
          { id: 'DIVIDE_3' },
          { id: 'DIVIDE_3' },
          { id: 'DUPLICATE' },
          { id: 'LIGHT_BULLET' },
          { id: 'DIVIDE_3' },
          { id: 'DIVIDE_3' },
          { id: 'DAMAGE' },
        ],
      },
      {},
      { maxCasts: 1, maxSteps: 500 },
    );
    const dupTl = await buildSceneTimeline(async (ctx) => {
      await compileWandTrace(ctx, dupTrace, {
        modules: ['deckFlow', 'evalTree', 'evalStack'],
        spotlightNodes: [
          { target: 'r5', mode: 'all' },
          { target: 'r25', mode: 'all' },
        ],
      });
    });
    const r25Enter = dupTl.getSteps().find((s) =>
      s.ops.some((op) => op.type === 'enter_spotlight' && op.payload.rowId === 'r25'),
    );
    expect(r25Enter).toBeDefined();
    const deckCfgOnly = createDefaultRenderConfig({ modules: ['deckFlow'] });
    const mockShake0 = createMockCanvasContext(1280, 720);
    const mockShake1 = createMockCanvasContext(1280, 720);
    renderFrame(mockShake0.ctx, dupTl.evaluateStepFrame(r25Enter!.stepIndex, 0), deckCfgOnly);
    renderFrame(mockShake1.ctx, dupTl.evaluateStepFrame(r25Enter!.stepIndex, 0.05), deckCfgOnly);
    const boxXAt0 = mockShake0.strokes.find((st) => st.strokeStyle === '#ffffff' && (st.w ?? 0) >= 150)?.x;
    const boxXAtShake = mockShake1.strokes.find((st) => st.strokeStyle === '#ffffff' && (st.w ?? 0) >= 150)?.x;
    expect(boxXAt0).toBeDefined();
    expect(boxXAtShake).toBeDefined();
    expect(Math.abs(boxXAtShake! - boxXAt0!)).toBeGreaterThanOrEqual(8);

    // Highest Z-order red rejection frame inside Spotlighted parent
    const rejTrace = await simulateWand(
      {
        actionsPerRound: 1,
        manaMax: 5,
        spells: [
          { id: 'BURST_2' },
          { id: 'CHAINSAW' },
          { id: 'NUKE' },
        ],
      },
      {},
      { maxCasts: 1, maxSteps: 100 },
    );
    const rejTl = await buildSceneTimeline(async (ctx) => {
      await compileWandTrace(ctx, rejTrace, {
        modules: ['deckFlow'],
        spotlightNodes: [{ target: '@1/BURST_2', mode: 'once' }],
      });
    });
    const rejStep = rejTl.getSteps().find((s) => s.ops.some((op) => op.type === 'reject_card'));
    expect(rejStep).toBeDefined();
    const mockRej = createMockCanvasContext(1280, 720);
    renderFrame(mockRej.ctx, rejTl.evaluateStepFrame(rejStep!.stepIndex, 0.5), deckCfgOnly);
    const cardStrokeColors = mockRej.strokes
      .filter((st) => st.lineWidth === 2.5 && (st.w ?? 0) >= 40 && (st.w ?? 0) <= 70)
      .map((st) => st.strokeStyle);
    const whiteIdx = cardStrokeColors.lastIndexOf('#ffffff');
    const redIdx = cardStrokeColors.lastIndexOf('#f87171');
    expect(whiteIdx).toBeGreaterThanOrEqual(0);
    expect(redIdx).toBeGreaterThan(whiteIdx);

    // 2. Spotlight uncompresses multi-card skips for ADD_TRIGGER, but keeps RESET compressed
    const bulkWandTrace = await simulateWand(
      {
        actionsPerRound: 1,
        manaMax: 500,
        capacity: 5,
        spells: [
          { id: 'ADD_TRIGGER' },
          { id: 'DAMAGE' },
          { id: 'DAMAGE' },
          { id: 'LIGHT_BULLET' },
          { id: 'RESET' },
        ],
      },
      {},
      { maxCasts: 1, maxSteps: 200 },
    );

    const addTrigTl = await buildSceneTimeline(
      async (ctx) => {
        await compileWandTrace(ctx, bulkWandTrace, {
          spotlightNodes: [{ target: '@1/ADD_TRIGGER', mode: 'once' }],
        });
      },
    );
    const addTrigSingleMoves = addTrigTl.getSteps().filter((s) =>
      s.ops.some((op) => op.type === 'move_card' && op.payload.fromZone === 'deck' && op.payload.toZone === 'discarded'),
    );
    // ADD_TRIGGER skipped DAMAGE, DAMAGE, LIGHT_BULLET -> 3 individual move_card steps with gray dashed Spotlight transfer frames!
    expect(addTrigSingleMoves.length).toBe(3);
    expect(addTrigSingleMoves.every((s) => s.ops.some((op) => op.type === 'move_card' && op.payload.spotlightTransfer === true))).toBe(true);

    const mockAddTrigTransfer = createMockCanvasContext(1280, 720);
    renderFrame(
      mockAddTrigTransfer.ctx,
      addTrigTl.evaluateStepFrame(addTrigSingleMoves[0].stepIndex, 0.5),
      deckCfgOnly,
    );
    const addTrigCardColors = mockAddTrigTransfer.strokes
      .filter((st) => st.lineWidth === 2.5 && (st.w ?? 0) >= 40 && (st.w ?? 0) <= 70)
      .map((st) => st.strokeStyle);
    const addTrigWhiteIdx = addTrigCardColors.indexOf('#ffffff');
    const addTrigGrayIdx = addTrigCardColors.indexOf('#9ca3af');
    expect(addTrigWhiteIdx).toBeGreaterThanOrEqual(0);
    expect(addTrigGrayIdx).toBeGreaterThan(addTrigWhiteIdx);
    expect(
      mockAddTrigTransfer.strokes.some(
        (st) => st.strokeStyle === '#9ca3af' && st.lineDash.length > 0 && st.globalAlpha === 1,
      ),
    ).toBe(true);

    const resetSpotTl = await buildSceneTimeline(
      async (ctx) => {
        await compileWandTrace(ctx, bulkWandTrace, {
          spotlightNodes: [{ target: '**/RESET', mode: 'once' }],
        });
      },
    );
    const resetBulkSteps = resetSpotTl.getSteps().filter((s) =>
      s.ops.some(
        (op) => op.type === 'bulk_card_transfer' && op.payload.spotlightTransfer === true,
      ),
    );
    // RESET remains compressed AND draws gray dashed Spotlight transfer frames on moving cards!
    expect(resetBulkSteps.length).toBeGreaterThanOrEqual(1);
    const mockResetTransfer = createMockCanvasContext(1280, 720);
    renderFrame(
      mockResetTransfer.ctx,
      resetSpotTl.evaluateStepFrame(resetBulkSteps[0].stepIndex, 0.5),
      deckCfgOnly,
    );
    expect(
      mockResetTransfer.strokes.some(
        (st) => st.strokeStyle === '#9ca3af' && st.lineDash.length > 0 && st.globalAlpha > 0.5,
      ),
    ).toBe(true);
  });
});
