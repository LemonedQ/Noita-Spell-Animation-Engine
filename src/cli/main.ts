#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Command } from 'commander';
import {
  resolveAssetPaths,
  TranslationStore,
} from '../assets/index.js';
import { compileWandTrace } from '../compiler/wandCompiler.js';
import { buildSceneTimeline } from '../engine/scene.js';
import type { StepTimeline } from '../engine/stepTimeline.js';
import {
  createNodeSpriteLoader,
  preloadSpritesForTimeline,
  preloadSpritesForTrees,
  renderSampleToPngBuffer,
} from '../export/canvasBackend.js';
import {
  exportCompressedTreeToFile,
  exportTimelineToVideo,
} from '../export/videoExporter.js';
import {
  createDefaultRenderConfig,
  parseProjectConfig,
  parseWetCliArgs,
  parseWikiWand2,
} from '../parsers/index.js';
import {
  createStreamingSession,
  getSpellCatalog,
  simulateWand,
} from '../sim/simulator.js';
import { formatCompressedTreeText } from '../sim/treeCompressor.js';
import {
  normalizeUnlimitedSpellsMode,
  type EnvConfig,
  type ExportFormat,
  type Locale,
  type ModConfig,
  type ModuleId,
  type PacingPreset,
  type RenderConfig,
  type SceneBuilder,
  type SimulationOptions,
  type SimulationTrace,
  type SpellDefinition,
  type SpotlightMode,
  type SpotlightNodeSpec,
  type WandConfig,
} from '../types/index.js';

function collectRepeatableOption(val: string, prev: string[]): string[] {
  return [...prev, val];
}

function buildCliSpotlightSpecs(opts: Record<string, unknown>): SpotlightNodeSpec[] | undefined {
  const rawList = Array.isArray(opts.spotlight) ? (opts.spotlight as string[]) : [];
  if (rawList.length === 0) return undefined;
  const mode: SpotlightMode = String(opts.spotlightMode ?? 'once').toLowerCase() === 'all' ? 'all' : 'once';
  const specs: SpotlightNodeSpec[] = [];
  for (const item of rawList) {
    for (const part of String(item).split(',')) {
      const trimmed = part.trim();
      if (trimmed) specs.push({ target: trimmed, mode });
    }
  }
  return specs.length > 0 ? specs : undefined;
}

function parseModulesOption(raw?: string): ModuleId[] | undefined {
  if (!raw) return undefined;
  const valid: ModuleId[] = ['deckFlow', 'evalTree', 'evalStack', 'castState', 'projectiles', 'envParams'];
  const list = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is ModuleId => (valid as string[]).includes(s));
  return list.length > 0 ? list : undefined;
}

function buildCatalogMap(catalog: SpellDefinition[]): Map<string, SpellDefinition> {
  return new Map(catalog.map((s) => [s.id, s]));
}

function applyRenderFlags(base: RenderConfig, opts: Record<string, unknown>): RenderConfig {
  const modules = parseModulesOption(opts.modules as string | undefined) ?? base.modules;
  const format = (opts.format as ExportFormat | undefined) ?? base.format;
  const background =
    (opts.bg as string | undefined) ??
    (format === 'mov' && base.background === '#080a0f' ? 'transparent' : base.background);

  return {
    ...base,
    width: opts.width ? Number(opts.width) : base.width,
    height: opts.height ? Number(opts.height) : base.height,
    fps: opts.fps ? Number(opts.fps) : base.fps,
    background,
    format,
    locale: (opts.locale as Locale | undefined) ?? base.locale,
    modules,
    pacing: (opts.pacing as PacingPreset | undefined) ?? base.pacing,
    speed: opts.speed ? Number(opts.speed) : base.speed,
  };
}

async function loadCatalogAndTranslations(simOpts?: SimulationOptions, mods?: ModConfig) {
  const paths = resolveAssetPaths({
    dataDir: simOpts?.dataDir,
    noitaDir: simOpts?.noitaDir,
    modDirs: mods?.modDirs,
  });
  const translations = new TranslationStore(paths.noitaDir);
  const catalog = await getSpellCatalog({ ...simOpts, mods });
  translations.registerCatalog(catalog);
  const catalogMap = buildCatalogMap(catalog);
  const sprites = createNodeSpriteLoader(paths);
  return { paths, translations, catalog, catalogMap, sprites };
}

async function simulateTraceWithMode(
  wand: WandConfig,
  env: EnvConfig,
  simOpts: SimulationOptions,
  fromStep?: number,
  toStep?: number,
): Promise<SimulationTrace> {
  if (simOpts.mode === 'streaming' && (fromStep !== undefined || toStep !== undefined)) {
    const session = await createStreamingSession(wand, env, simOpts);
    try {
      const start = fromStep ?? 1;
      const end = toStep ?? start + (simOpts.maxSteps ?? 1000) - 1;
      return await session.extractRange(start, end);
    } finally {
      session.dispose();
    }
  }
  return simulateWand(wand, env, simOpts);
}

async function executeExportFromTimeline(
  timeline: StepTimeline,
  renderCfg: RenderConfig,
  opts: Record<string, unknown>,
  sprites: ReturnType<typeof createNodeSpriteLoader>,
  catalogMap: Map<string, SpellDefinition>,
  translations: TranslationStore,
  simOpts?: SimulationOptions,
): Promise<void> {
  await preloadSpritesForTimeline(sprites, timeline, catalogMap);

  const outPath = String(opts.out ?? 'output.mp4');
  const isPngOut = opts.screenshotStep !== undefined || path.extname(outPath).toLowerCase() === '.png';

  if (isPngOut) {
    const stepIdx = opts.screenshotStep !== undefined ? Number(opts.screenshotStep) : timeline.totalSteps;
    const clamped = Math.max(0, Math.min(Math.round(stepIdx), timeline.totalSteps));
    const sample = timeline.evaluateStepFrame(clamped, 1);
    const buf = renderSampleToPngBuffer(sample, renderCfg, {
      sprites,
      catalogMap,
      translations,
      totalSteps: timeline.totalSteps,
    });
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, buf);
    console.log(`PNG saved: ${outPath} (step ${clamped}/${timeline.totalSteps}, ${buf.length} bytes)`);
    return;
  }

  const fromStep = opts.fromStep !== undefined ? Number(opts.fromStep) : 1;
  const toStep = opts.toStep !== undefined ? Number(opts.toStep) : timeline.totalSteps;

  const result = await exportTimelineToVideo(timeline, {
    outputPath: outPath,
    format: renderCfg.format,
    fromStep,
    toStep,
    maxSteps: simOpts?.maxSteps,
    hardMaxSteps: simOpts?.hardMaxSteps,
    renderConfig: renderCfg,
    sprites,
    catalogMap,
    translations,
  });

  console.log(
    `Video exported: ${result.outputPath} [${result.format.toUpperCase()} ${result.width}x${result.height} @ ${result.fps}fps, steps ${result.fromStep}-${result.toStep}, ${result.totalFrames} frames, ${result.bytes} bytes]`,
  );
}

const program = new Command();

program
  .name('noita-mae')
  .description('Noita Magic Animation Engine (NoitaMAE) CLI')
  .version('0.1.0');

program
  .command('render <input>')
  .description('Render a JSON/YAML wand config or custom TS/JS defineScene script to video or PNG')
  .option('-o, --out <path>', 'Output file path (.mp4, .mov, .gif, or .png)', 'output.mp4')
  .option('-f, --format <format>', 'Video export format: mp4 | mov | gif')
  .option('--bg <color>', 'Background hex color or "transparent"')
  .option('--width <n>', 'Canvas width in pixels')
  .option('--height <n>', 'Canvas height in pixels')
  .option('--fps <n>', 'Frames per second')
  .option('--modules <list>', 'Comma-separated active modules: deckFlow,evalTree,evalStack,castState,projectiles,envParams')
  .option('--pacing <preset>', 'Animation pacing preset: detailed | normal | fast')
  .option('--speed <n>', 'Playback speed multiplier')
  .option('--locale <locale>', 'UI locale: zh-cn | en')
  .option('--from-step <n>', 'Start step index (inclusive)')
  .option('--to-step <n>', 'End step index (inclusive)')
  .option('--max-steps <n>', 'Max simulation / step range cap')
  .option('--mode <mode>', 'Simulation mode: bounded | streaming')
  .option('-u, --unlimited <mode>', 'Unlimited Spells mode: none | normal | all')
  .option('--spotlight <target>', 'EvalTree node target to spotlight (rowId or semantic path, repeatable)', collectRepeatableOption, [])
  .option('--spotlight-mode <mode>', 'Spotlight trigger mode: once | all', 'once')
  .option('--screenshot-step <n>', 'Export single completed integer step as PNG')
  .option('--data-dir <dir>', 'Read-only path to Noita_beta_data')
  .option('--noita-dir <dir>', 'Read-only path to Noita installation')
  .action(async (input: string, opts: Record<string, unknown>) => {
    const absInput = path.resolve(input);
    const ext = path.extname(absInput).toLowerCase();

    if (ext === '.ts' || ext === '.js' || ext === '.mjs') {
      const mod = (await import(pathToFileURL(absInput).href)) as { default?: SceneBuilder };
      if (typeof mod.default !== 'function') {
        throw new Error(`Scene script "${input}" must default-export a defineScene(...) builder.`);
      }
      const simOpts: SimulationOptions = {
        dataDir: opts.dataDir as string | undefined,
        noitaDir: opts.noitaDir as string | undefined,
        maxSteps: opts.maxSteps ? Number(opts.maxSteps) : undefined,
      };
      const { translations, catalogMap, sprites } = await loadCatalogAndTranslations(simOpts);
      const renderCfg = applyRenderFlags(createDefaultRenderConfig(), opts);
      const timeline = await buildSceneTimeline(mod.default, {
        modules: renderCfg.modules,
        pacing: renderCfg.pacing,
        speed: renderCfg.speed,
        simulationOptions: simOpts,
      });
      await executeExportFromTimeline(timeline, renderCfg, opts, sprites, catalogMap, translations, simOpts);
      return;
    }

    const raw = fs.readFileSync(absInput, 'utf8');
    const cfg = parseProjectConfig(raw, ext === '.json' ? 'json' : 'yaml');
    const simOpts: SimulationOptions = {
      ...cfg.sim,
      mode: (opts.mode as SimulationOptions['mode']) ?? cfg.sim.mode,
      maxSteps: opts.maxSteps ? Number(opts.maxSteps) : cfg.sim.maxSteps,
      dataDir: (opts.dataDir as string | undefined) ?? cfg.sim.dataDir,
      noitaDir: (opts.noitaDir as string | undefined) ?? cfg.sim.noitaDir,
      mods: cfg.mods,
    };

    const { translations, catalogMap, sprites } = await loadCatalogAndTranslations(simOpts, cfg.mods);
    const fromStep = opts.fromStep !== undefined ? Number(opts.fromStep) : undefined;
    const toStep = opts.toStep !== undefined ? Number(opts.toStep) : undefined;
    const env: EnvConfig = opts.unlimited !== undefined
      ? { ...cfg.env, unlimitedSpells: normalizeUnlimitedSpellsMode(opts.unlimited as string) }
      : cfg.env;
    const trace = await simulateTraceWithMode(cfg.wand, env, simOpts, fromStep, toStep);

    const renderCfg = applyRenderFlags(cfg.render, opts);
    const cliSpotlights = buildCliSpotlightSpecs(opts);
    const spotlightNodes = [...(cfg.spotlightNodes ?? []), ...(cliSpotlights ?? [])];
    const timeline = await buildSceneTimeline(
      async (ctx) => {
        await compileWandTrace(ctx, trace, {
          modules: renderCfg.modules,
          pacing: renderCfg.pacing,
          speed: renderCfg.speed,
          layoutOverrides: renderCfg.layoutOverrides,
          treeFocusCues: cfg.treeFocusCues,
          spotlightNodes: spotlightNodes.length > 0 ? spotlightNodes : undefined,
        });
      },
      {
        modules: renderCfg.modules,
        pacing: renderCfg.pacing,
        speed: renderCfg.speed,
        simulationOptions: simOpts,
      },
    );

    const adjustedOpts = {
      ...opts,
      // When streaming extractRange extracted [fromStep..toStep], timeline steps are 1..trace.totalSteps
      fromStep: simOpts.mode === 'streaming' && fromStep !== undefined ? 1 : opts.fromStep,
      toStep: simOpts.mode === 'streaming' && toStep !== undefined ? timeline.totalSteps : opts.toStep,
    };
    await executeExportFromTimeline(timeline, renderCfg, adjustedOpts, sprites, catalogMap, translations, simOpts);
  });

program
  .command('eval')
  .description('Evaluate or render a wand using wand_eval_tree-style CLI arguments')
  .allowUnknownOption(true)
  .argument('[args...]', 'wand_eval_tree flags and spell IDs')
  .option('-o, --out <path>', 'Optional output video or PNG path (prints compressed tree if omitted)')
  .option('-f, --format <format>', 'Video export format: mp4 | mov | gif')
  .option('--bg <color>', 'Background color or "transparent"')
  .option('--width <n>', 'Canvas width')
  .option('--height <n>', 'Canvas height')
  .option('--fps <n>', 'Frames per second')
  .option('--modules <list>', 'Comma-separated active modules')
  .option('--pacing <preset>', 'Pacing preset: detailed | normal | fast')
  .option('--speed <n>', 'Speed multiplier')
  .option('--locale <locale>', 'Locale: zh-cn | en')
  .option('--show-ids', 'Include node rowIds in printed compressed tree text')
  .option('--spotlight <target>', 'EvalTree node target to spotlight (rowId or semantic path, repeatable)', collectRepeatableOption, [])
  .option('--spotlight-mode <mode>', 'Spotlight trigger mode: once | all', 'once')
  .option('--from-step <n>', 'Start step')
  .option('--to-step <n>', 'End step')
  .option('--data-dir <dir>', 'Read-only path to Noita_beta_data')
  .option('--noita-dir <dir>', 'Read-only path to Noita installation')
  .action(async (args: string[], opts: Record<string, unknown>, cmd: Command) => {
    const rawEvalTokens = cmd.args.length > 0 ? cmd.args : args;
    const paths = resolveAssetPaths({
      dataDir: opts.dataDir as string | undefined,
      noitaDir: opts.noitaDir as string | undefined,
    });
    const translations = new TranslationStore(paths.noitaDir);
    const parsed = parseWetCliArgs(rawEvalTokens, translations);
    const simOpts: SimulationOptions = {
      ...parsed.sim,
      dataDir: opts.dataDir as string | undefined,
      noitaDir: opts.noitaDir as string | undefined,
      mods: parsed.mods,
    };

    const { catalog, catalogMap, sprites } = await loadCatalogAndTranslations(simOpts, parsed.mods);
    translations.registerCatalog(catalog);

    const fromStep = opts.fromStep !== undefined ? Number(opts.fromStep) : undefined;
    const toStep = opts.toStep !== undefined ? Number(opts.toStep) : undefined;
    const trace = await simulateTraceWithMode(parsed.wand, parsed.env, simOpts, fromStep, toStep);

    const locale = (opts.locale as Locale | undefined) ?? 'en';
    if (!opts.out) {
      console.log(
        formatCompressedTreeText(trace.compressedTrees, {
          locale,
          translations,
          catalogMap,
          truncated: trace.truncated,
          showIds: Boolean(opts.showIds),
        }),
      );
      return;
    }

    const renderCfg = applyRenderFlags(createDefaultRenderConfig({ locale }), opts);
    const spotlightNodes = buildCliSpotlightSpecs(opts);
    const timeline = await buildSceneTimeline(
      async (ctx) => {
        await compileWandTrace(ctx, trace, {
          modules: renderCfg.modules,
          pacing: renderCfg.pacing,
          speed: renderCfg.speed,
          spotlightNodes,
        });
      },
      {
        modules: renderCfg.modules,
        pacing: renderCfg.pacing,
        speed: renderCfg.speed,
        simulationOptions: simOpts,
      },
    );

    await executeExportFromTimeline(timeline, renderCfg, opts, sprites, catalogMap, translations, simOpts);
  });

program
  .command('wiki <template>')
  .description('Parse a Noita Wiki {{Wand|...}} or {{Wand2|...}} template string or file and print or render it')
  .option('-o, --out <path>', 'Optional output video or PNG path')
  .option('-f, --format <format>', 'Video export format: mp4 | mov | gif')
  .option('--bg <color>', 'Background color or "transparent"')
  .option('--width <n>', 'Canvas width')
  .option('--height <n>', 'Canvas height')
  .option('--fps <n>', 'Frames per second')
  .option('--modules <list>', 'Comma-separated active modules')
  .option('--pacing <preset>', 'Pacing preset: detailed | normal | fast')
  .option('--speed <n>', 'Speed multiplier')
  .option('--locale <locale>', 'Locale: zh-cn | en')
  .option('--show-ids', 'Include node rowIds in printed compressed tree text')
  .option('-n, --casts <n>', 'Maximum number of casts to simulate')
  .option('--from-step <n>', 'Start step')
  .option('--to-step <n>', 'End step')
  .option('--max-steps <n>', 'Max simulation steps')
  .option('-u, --unlimited <mode>', 'Unlimited Spells mode: none | normal | all')
  .option('--spotlight <target>', 'EvalTree node target to spotlight (rowId or semantic path, repeatable)', collectRepeatableOption, [])
  .option('--spotlight-mode <mode>', 'Spotlight trigger mode: once | all', 'once')
  .option('--data-dir <dir>', 'Read-only path to Noita_beta_data')
  .option('--noita-dir <dir>', 'Read-only path to Noita installation')
  .action(async (templateInput: string, opts: Record<string, unknown>) => {
    const rawTemplate = fs.existsSync(templateInput) && fs.statSync(templateInput).isFile()
      ? fs.readFileSync(templateInput, 'utf8')
      : templateInput;

    const simOpts: SimulationOptions = {
      maxCasts: opts.casts ? Number(opts.casts) : undefined,
      maxSteps: opts.maxSteps ? Number(opts.maxSteps) : undefined,
      dataDir: opts.dataDir as string | undefined,
      noitaDir: opts.noitaDir as string | undefined,
    };
    const { translations, catalogMap, sprites } = await loadCatalogAndTranslations(simOpts);
    const wand = parseWikiWand2(rawTemplate, translations);
    const env: EnvConfig = opts.unlimited !== undefined
      ? { unlimitedSpells: normalizeUnlimitedSpellsMode(opts.unlimited as string) }
      : {};
    const trace = await simulateWand(wand, env, simOpts);
    const locale = (opts.locale as Locale | undefined) ?? 'en';

    if (!opts.out) {
      console.log(
        formatCompressedTreeText(trace.compressedTrees, {
          locale,
          translations,
          catalogMap,
          truncated: trace.truncated,
          showIds: Boolean(opts.showIds),
        }),
      );
      return;
    }

    const renderCfg = applyRenderFlags(createDefaultRenderConfig({ locale }), opts);
    const spotlightNodes = buildCliSpotlightSpecs(opts);
    const timeline = await buildSceneTimeline(
      async (ctx) => {
        await compileWandTrace(ctx, trace, {
          modules: renderCfg.modules,
          pacing: renderCfg.pacing,
          speed: renderCfg.speed,
          spotlightNodes,
        });
      },
      {
        modules: renderCfg.modules,
        pacing: renderCfg.pacing,
        speed: renderCfg.speed,
        simulationOptions: simOpts,
      },
    );

    await executeExportFromTimeline(timeline, renderCfg, opts, sprites, catalogMap, translations, simOpts);
  });

program
  .command('tree <input>')
  .description('Export the compressed evaluation tree as transparent/colored PNG or text')
  .requiredOption('-o, --out <path>', 'Output file path (.png or .txt)')
  .option('-f, --format <format>', 'Tree output format: png | text')
  .option('--bg <color>', 'Background color or "transparent"', 'transparent')
  .option('--locale <locale>', 'Locale: zh-cn | en', 'en')
  .option('--show-ids', 'Include node rowIds when exporting text tree')
  .option('-d, --detailed', 'Show all r: N recursion and i: M iteration depth badges')
  .option('-n, --casts <n>', 'Maximum number of casts to simulate')
  .option('--max-steps <n>', 'Max simulation steps')
  .option('-u, --unlimited <mode>', 'Unlimited Spells mode: none | normal | all')
  .option('--spotlight <target>', 'EvalTree node target to spotlight (rowId or semantic path, repeatable)', collectRepeatableOption, [])
  .option('--spotlight-mode <mode>', 'Spotlight trigger mode: once | all', 'once')
  .option('--data-dir <dir>', 'Read-only path to Noita_beta_data')
  .option('--noita-dir <dir>', 'Read-only path to Noita installation')
  .action(async (input: string, opts: Record<string, unknown>) => {
    const requestedMaxSteps = opts.maxSteps ? Number(opts.maxSteps) : undefined;
    const simOpts: SimulationOptions = {
      maxCasts: opts.casts ? Number(opts.casts) : undefined,
      maxSteps: requestedMaxSteps,
      hardMaxSteps: requestedMaxSteps ? Math.max(10000, requestedMaxSteps) : undefined,
      dataDir: opts.dataDir as string | undefined,
      noitaDir: opts.noitaDir as string | undefined,
    };

    let wand: WandConfig;
    let env: EnvConfig = {};
    let mods: ModConfig | undefined;

    if (fs.existsSync(input) && fs.statSync(input).isFile()) {
      const ext = path.extname(input).toLowerCase();
      const raw = fs.readFileSync(input, 'utf8');
      if (/\{\{\s*Wand(?:[23]|_Card|\s+Card)?\b/i.test(raw)) {
        const preTrans = new TranslationStore(resolveAssetPaths(simOpts).noitaDir);
        wand = parseWikiWand2(raw, preTrans);
      } else {
        const cfg = parseProjectConfig(raw, ext === '.json' ? 'json' : 'yaml');
        wand = cfg.wand;
        env = cfg.env;
        mods = cfg.mods;
        const cfgMax = opts.maxSteps ? Number(opts.maxSteps) : cfg.sim.maxSteps;
        simOpts.maxSteps = cfgMax;
        if (cfgMax) {
          simOpts.hardMaxSteps = Math.max(10000, cfgMax);
        }
      }
    } else {
      const preTrans = new TranslationStore(resolveAssetPaths(simOpts).noitaDir);
      wand = parseWikiWand2(input, preTrans);
    }

    if (opts.unlimited !== undefined) {
      env = {
        ...env,
        unlimitedSpells: normalizeUnlimitedSpellsMode(opts.unlimited as string),
      };
    }

    const { translations, catalogMap, sprites } = await loadCatalogAndTranslations(simOpts, mods);
    const trace = await simulateWand(wand, env, { ...simOpts, mods });
    const outPath = String(opts.out);
    const fmt = (opts.format as 'png' | 'text' | undefined) ??
      (path.extname(outPath).toLowerCase() === '.txt' ? 'text' : 'png');

    if (fmt === 'png') {
      await preloadSpritesForTrees(sprites, trace.compressedTrees, catalogMap);
    }

    const res = exportCompressedTreeToFile(trace.compressedTrees, {
      outputPath: outPath,
      format: fmt,
      background: String(opts.bg ?? 'transparent'),
      locale: (opts.locale as Locale) ?? 'en',
      truncated: trace.truncated,
      showIds: Boolean(opts.showIds),
      detailed: Boolean(opts.detailed),
      sprites,
      catalogMap,
      translations,
    });
    console.log(
      `Compressed evaluation tree exported: ${res.outputPath} (${res.format}${res.width ? ` ${res.width}x${res.height}` : ''}, ${res.bytes} bytes)`,
    );
  });

program
  .command('spells')
  .description('List and search available Noita spells (including loaded Mod spells)')
  .option('-s, --search <query>', 'Filter spells by ID, English name, or Chinese name')
  .option('--locale <locale>', 'Display locale: zh-cn | en', 'en')
  .option('--limit <n>', 'Maximum rows to print', '30')
  .option('--mod <luaFile...>', 'Additional Mod Lua spell files')
  .option('--data-dir <dir>', 'Read-only path to Noita_beta_data')
  .option('--noita-dir <dir>', 'Read-only path to Noita installation')
  .action(async (opts: Record<string, unknown>) => {
    const mods: ModConfig | undefined = Array.isArray(opts.mod) && opts.mod.length > 0
      ? { luaAppendFiles: opts.mod as string[] }
      : undefined;
    const catalog = await getSpellCatalog({
      dataDir: opts.dataDir as string | undefined,
      noitaDir: opts.noitaDir as string | undefined,
      mods,
    });

    const query = typeof opts.search === 'string' ? opts.search.trim().toLowerCase() : '';
    const filtered = query
      ? catalog.filter(
          (s) =>
            s.id.toLowerCase().includes(query) ||
            s.nameEn.toLowerCase().includes(query) ||
            s.nameZh.toLowerCase().includes(query),
        )
      : catalog;

    const limit = Math.max(1, Number(opts.limit ?? 30));
    const shown = filtered.slice(0, limit);
    for (const s of shown) {
      const modSuffix = s.modId ? ` | mod=${s.modId}` : '';
      console.log(`${s.id.padEnd(28)} | ${s.nameZh.padEnd(18)} | ${s.nameEn.padEnd(28)} | mana=${s.mana} | uses=${s.maxUses}${modSuffix}`);
    }
    console.log(`Total matched: ${filtered.length} (showing ${shown.length})`);
  });

program
  .command('gui')
  .description('Launch the companion Web GUI studio (Phase 4)')
  .action(() => {
    console.log('NoitaMAE Web GUI is scheduled for Phase 4. Use CLI commands (render, eval, wiki, tree, spells) for now.');
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
