import fs from 'node:fs';
import path from 'node:path';
import {
  buildSceneTimeline,
  compileWandTrace,
  createDefaultRenderConfig,
  createNodeSpriteLoader,
  exportCompressedTreeToFile,
  exportTimelineToVideo,
  getSpellCatalog,
  getWorkspaceRoot,
  preloadSpritesForTimeline,
  preloadSpritesForTrees,
  renderSampleToPngBuffer,
  resolveAssetPaths,
  simulateWand,
  TranslationStore,
  type RenderConfig,
  type SpellDefinition,
} from '../src/index.js';
import customDrawScene from './custom-draw-demo.js';

async function main() {
  const workspaceRoot = getWorkspaceRoot();
  const previewDir = path.join(workspaceRoot, 'Gemini Playground', 'module_previews');
  const videoDir = path.join(workspaceRoot, 'Gemini Playground', 'video_samples');
  fs.mkdirSync(previewDir, { recursive: true });
  fs.mkdirSync(videoDir, { recursive: true });

  const paths = resolveAssetPaths();
  const translations = new TranslationStore(paths.noitaDir);
  const catalog = await getSpellCatalog();
  translations.registerCatalog(catalog);
  const catalogMap = new Map<string, SpellDefinition>(catalog.map((s) => [s.id, s]));
  const sprites = createNodeSpriteLoader(paths);

  // Rich showcase wand demonstrating Always Cast, Triggers, Divide By 10, Greek letters, Limited Uses, and Projectile chains
  const showcaseWand = {
    actionsPerRound: 1,
    shuffleDeckWhenEmpty: false,
    reloadTime: 24,
    castDelay: 10,
    manaMax: 650,
    manaChargeSpeed: 220,
    capacity: 8,
    spreadDegrees: -2,
    speedMultiplier: 1.15,
    alwaysCasts: [{ id: 'MANA_REDUCE' }],
    spells: [
      { id: 'LIGHT_BULLET_TRIGGER' },
      { id: 'DAMAGE' },
      { id: 'CRITICAL_HIT' },
      { id: 'BURST_2' },
      { id: 'DIVIDE_10' },
      { id: 'LIGHT_BULLET' },
      { id: 'BLACK_HOLE', usesRemaining: 3 },
      { id: 'ALPHA' },
    ],
  };

  const showcaseEnv = {
    unlimitedSpells: false,
    everyOtherState: false,
    nEnemies: 15,
    nProjectiles: 4,
    hp: 4,
    maxHp: 4,
    money: 1250,
    nStainless: 1,
    ambrosia: true,
    zetaOptions: ['CHAINSAW', 'LIGHT_BULLET'],
    frameNumber: 3600,
  };

  const trace = await simulateWand(showcaseWand, showcaseEnv, { maxCasts: 2, maxSteps: 500 });
  const baseRender = createDefaultRenderConfig({
    width: 1280,
    height: 720,
    fps: 30,
    background: '#080a0f',
    locale: 'en',
    modules: ['deckFlow', 'evalTree', 'castState', 'projectiles', 'envParams'],
    pacing: 'fast',
  });

  const timeline = await buildSceneTimeline(
    async (ctx) => {
      await compileWandTrace(ctx, trace, {
        modules: baseRender.modules,
        pacing: baseRender.pacing,
      });
    },
    { modules: baseRender.modules, pacing: baseRender.pacing },
  );

  await preloadSpritesForTimeline(sprites, timeline, catalogMap);

  // Pick informative steps for each individual module
  const steps = timeline.getSteps();
  const moveStepIdx =
    steps.find((s) => s.ops.some((op) => op.type === 'move_card' && op.payload.toZone === 'hand'))?.stepIndex ??
    Math.min(5, timeline.totalSteps);
  const divideStepIdx =
    steps.find(
      (s) =>
        s.sourceEvent?.type === 'action_start' &&
        s.sourceEvent.info.actionId === 'LIGHT_BULLET',
    )?.stepIndex ?? Math.floor(timeline.totalSteps * 0.5);
  const lastStepIdx = timeline.totalSteps;

  const writePng = (
    filename: string,
    stepIdx: number,
    progress: number,
    modules: RenderConfig['modules'],
  ) => {
    const rawSample = timeline.evaluateStepFrame(stepIdx, progress);
    const sample = {
      ...rawSample,
      preState: { ...rawSample.preState, visibleModules: modules },
      postState: { ...rawSample.postState, visibleModules: modules },
    };
    const cfg: RenderConfig = { ...baseRender, modules };
    const buf = renderSampleToPngBuffer(sample, cfg, {
      sprites,
      catalogMap,
      translations,
      totalSteps: timeline.totalSteps,
    });
    fs.writeFileSync(path.join(previewDir, filename), buf);
  };

  const castStateStepIdx =
    steps.find(
      (s) =>
        s.sourceEvent?.type === 'action_end' &&
        s.sourceEvent.info.actionId === 'CRITICAL_HIT',
    )?.stepIndex ?? lastStepIdx;

  const alphaStepIdx =
    steps.find(
      (s) =>
        s.sourceEvent?.type === 'action_start' &&
        s.sourceEvent.info.actionId === 'ALPHA',
    )?.stepIndex ?? Math.min(timeline.totalSteps, divideStepIdx + 10);

  // 1-5: Individual module previews + 6: Combined all 5 modules
  writePng('01_deckFlow.png', moveStepIdx, 0.48, ['deckFlow']);
  writePng('02_evalTree.png', Math.min(timeline.totalSteps, divideStepIdx + 10), 1.0, ['evalTree']);
  writePng('03_castState.png', castStateStepIdx, 1.0, ['castState']);
  writePng('04_projectiles.png', lastStepIdx, 1.0, ['projectiles']);
  writePng('05_envParams.png', lastStepIdx, 1.0, ['envParams']);
  writePng('06_all_modules_combined.png', alphaStepIdx, 1.0, [
    'deckFlow',
    'evalTree',
    'castState',
    'projectiles',
    'envParams',
  ]);

  // 7-9: Full compressed eval tree exports (transparent PNG, dark PNG, Unicode text)
  await preloadSpritesForTrees(sprites, trace.compressedTrees, catalogMap);
  exportCompressedTreeToFile(trace.compressedTrees, {
    outputPath: path.join(previewDir, '07_full_compressed_tree_transparent.png'),
    format: 'png',
    background: 'transparent',
    locale: 'en',
    truncated: trace.truncated,
    sprites,
    catalogMap,
    translations,
  });
  exportCompressedTreeToFile(trace.compressedTrees, {
    outputPath: path.join(previewDir, '08_full_compressed_tree_dark.png'),
    format: 'png',
    background: '#080a0f',
    locale: 'en',
    truncated: trace.truncated,
    sprites,
    catalogMap,
    translations,
  });
  exportCompressedTreeToFile(trace.compressedTrees, {
    outputPath: path.join(previewDir, '09_full_compressed_tree.txt'),
    format: 'text',
    locale: 'en',
    truncated: trace.truncated,
    catalogMap,
    translations,
  });

  // Video samples: MP4, Alpha MOV, GIF (from custom standalone drawSpell script)
  const sparkTrace = await simulateWand(
    {
      actionsPerRound: 1,
      manaMax: 300,
      spells: [
        { id: 'LIGHT_BULLET_TRIGGER' },
        { id: 'DAMAGE' },
        { id: 'BURST_2' },
        { id: 'LIGHT_BULLET' },
      ],
    },
    {},
    { maxCasts: 1 },
  );
  const sparkTimeline = await buildSceneTimeline(
    async (ctx) => {
      await compileWandTrace(ctx, sparkTrace, {
        modules: ['deckFlow', 'evalTree', 'castState', 'projectiles'],
        pacing: 'fast',
      });
    },
    { modules: ['deckFlow', 'evalTree', 'castState', 'projectiles'], pacing: 'fast' },
  );
  await preloadSpritesForTimeline(sprites, sparkTimeline, catalogMap);

  await exportTimelineToVideo(sparkTimeline, {
    outputPath: path.join(videoDir, 'sample_spark_trigger.mp4'),
    format: 'mp4',
    fromStep: 1,
    toStep: sparkTimeline.totalSteps,
    renderConfig: {
      ...baseRender,
      modules: ['deckFlow', 'evalTree', 'castState', 'projectiles'],
      background: '#080a0f',
    },
    sprites,
    catalogMap,
    translations,
  });

  await exportTimelineToVideo(sparkTimeline, {
    outputPath: path.join(videoDir, 'sample_divide_alpha.mov'),
    format: 'mov',
    fromStep: 1,
    toStep: Math.min(12, sparkTimeline.totalSteps),
    renderConfig: {
      ...baseRender,
      width: 960,
      height: 540,
      modules: ['deckFlow', 'evalTree'],
      background: 'transparent',
    },
    sprites,
    catalogMap,
    translations,
  });

  const customTimeline = await buildSceneTimeline(customDrawScene, {
    modules: ['deckFlow', 'evalTree'],
    pacing: 'normal',
  });
  await preloadSpritesForTimeline(sprites, customTimeline, catalogMap);
  await exportTimelineToVideo(customTimeline, {
    outputPath: path.join(videoDir, 'sample_custom_draw.gif'),
    format: 'gif',
    fromStep: 1,
    toStep: customTimeline.totalSteps,
    renderConfig: {
      ...baseRender,
      width: 960,
      height: 540,
      fps: 24,
      modules: ['deckFlow', 'evalTree'],
      background: 'transparent',
    },
    sprites,
    catalogMap,
    translations,
  });

  console.log('Generated all module previews and video samples in Gemini Playground.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
