import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  buildSceneTimeline,
  compileWandTrace,
  createDefaultRenderConfig,
  createNodeSpriteLoader,
  defineScene,
  exportCompressedTreeToFile,
  exportTimelineToVideo,
  getPackageRoot,
  getWorkspaceRoot,
  preloadSpritesForTimeline,
  renderSampleToPngBuffer,
  resolveFfmpegPath,
  simulateWand,
} from '../src/index.js';

const execFileAsync = promisify(execFile);

async function probeMediaInfo(filePath: string): Promise<string> {
  const ffmpeg = resolveFfmpegPath();
  try {
    const res = await execFileAsync(ffmpeg, ['-i', filePath]);
    return `${res.stdout}\n${res.stderr}`;
  } catch (err: unknown) {
    // `ffmpeg -i <file>` exits with code 1 when no output file is provided; stderr holds stream info
    const e = err as { stdout?: string; stderr?: string };
    return `${e.stdout ?? ''}\n${e.stderr ?? ''}`;
  }
}

describe('NoitaMAE Phase 3 Export & CLI Pipeline', () => {
  const outRoot = path.join(getWorkspaceRoot(), 'Gemini Playground', 'test_exports');

  it('renders single-frame PNG and compressed eval tree PNG/text cleanly', async () => {
    fs.mkdirSync(outRoot, { recursive: true });
    const trace = await simulateWand(
      {
        actionsPerRound: 1,
        manaMax: 500,
        spells: [{ id: 'DIVIDE_4' }, { id: 'LIGHT_BULLET' }],
      },
      {},
      { maxCasts: 1 },
    );

    const timeline = await buildSceneTimeline(async (ctx) => {
      await compileWandTrace(ctx, trace, { pacing: 'fast' });
    });

    const sprites = createNodeSpriteLoader();
    await preloadSpritesForTimeline(sprites, timeline);

    const pngBuf = renderSampleToPngBuffer(
      timeline.evaluateStepFrame(timeline.totalSteps, 1),
      createDefaultRenderConfig({ width: 800, height: 450 }),
      { sprites, totalSteps: timeline.totalSteps },
    );
    // PNG magic bytes: 89 50 4E 47
    expect(pngBuf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(true);

    const treePngPath = path.join(outRoot, 'test_tree_transparent.png');
    const treeRes = exportCompressedTreeToFile(trace.compressedTrees, {
      outputPath: treePngPath,
      format: 'png',
      background: 'transparent',
      locale: 'zh-cn',
      sprites,
    });
    expect(fs.existsSync(treePngPath)).toBe(true);
    expect(treeRes.bytes).toBeGreaterThan(500);

    const treeTxtPath = path.join(outRoot, 'test_tree.txt');
    exportCompressedTreeToFile(trace.compressedTrees, {
      outputPath: treeTxtPath,
      format: 'text',
      locale: 'zh-cn',
    });
    const txt = fs.readFileSync(treeTxtPath, 'utf8');
    expect(txt).toContain('× 4');
  });

  it('exports MP4 (H.264), Alpha MOV (ProRes 4444 yuva444p10le), and GIF via FFmpeg', async () => {
    fs.mkdirSync(outRoot, { recursive: true });
    const scene = defineScene(async (ctx) => {
      ctx.stage.setVisibleModules(['deckFlow', 'evalTree']);
      ctx.stage.initDeck(['BURST_2', 'LIGHT_BULLET']);
      await ctx.anim.drawSpell({ fromIndex: 0, duration: 0.2 });
      await ctx.anim.growTreeNode({
        rowId: 'r1',
        parentRowId: null,
        actionId: 'BURST_2',
        edgeType: 'draw',
        duration: 0.2,
      });
    });

    const timeline = await buildSceneTimeline(scene, { pacing: 'fast' });
    const sprites = createNodeSpriteLoader();
    await preloadSpritesForTimeline(sprites, timeline);

    const mp4Path = path.join(outRoot, 'test_out.mp4');
    const mp4Res = await exportTimelineToVideo(timeline, {
      outputPath: mp4Path,
      format: 'mp4',
      fromStep: 1,
      toStep: 2,
      renderConfig: createDefaultRenderConfig({
        width: 640,
        height: 360,
        fps: 15,
        background: '#111827',
        modules: ['deckFlow', 'evalTree'],
      }),
      sprites,
    });
    expect(mp4Res.totalFrames).toBeGreaterThan(0);
    expect(mp4Res.bytes).toBeGreaterThan(1000);
    const mp4Info = await probeMediaInfo(mp4Path);
    expect(mp4Info.toLowerCase()).toContain('h264');
    expect(mp4Info.toLowerCase()).toContain('yuv420p');

    const movPath = path.join(outRoot, 'test_alpha.mov');
    const movRes = await exportTimelineToVideo(timeline, {
      outputPath: movPath,
      format: 'mov',
      fromStep: 1,
      toStep: 2,
      renderConfig: createDefaultRenderConfig({
        width: 640,
        height: 360,
        fps: 15,
        background: 'transparent',
        modules: ['deckFlow', 'evalTree'],
      }),
      sprites,
    });
    expect(movRes.bytes).toBeGreaterThan(1000);
    const movInfo = await probeMediaInfo(movPath);
    expect(movInfo.toLowerCase()).toContain('prores (4444)');
    expect(movInfo.toLowerCase()).toContain('yuva444p');

    const gifPath = path.join(outRoot, 'test_out.gif');
    const gifRes = await exportTimelineToVideo(timeline, {
      outputPath: gifPath,
      format: 'gif',
      fromStep: 1,
      toStep: 2,
      renderConfig: createDefaultRenderConfig({
        width: 480,
        height: 270,
        fps: 12,
        background: 'transparent',
        modules: ['deckFlow', 'evalTree'],
      }),
      sprites,
    });
    expect(gifRes.bytes).toBeGreaterThan(1000);
    const gifHeader = fs.readFileSync(gifPath).subarray(0, 6).toString('ascii');
    expect(gifHeader).toBe('GIF89a');
  });

  it('executes compiled CLI commands (spells, eval, wiki, tree, render)', async () => {
    fs.mkdirSync(outRoot, { recursive: true });
    const pkgRoot = getPackageRoot();
    const cliEntry = path.join(pkgRoot, 'dist', 'cli', 'main.js');

    // 1. spells search
    const spellsOut = await execFileAsync(process.execPath, [
      cliEntry,
      'spells',
      '--search',
      'LIGHT_BULLET',
      '--limit',
      '5',
    ]);
    expect(spellsOut.stdout).toContain('LIGHT_BULLET');

    // 2. eval text output
    const evalOut = await execFileAsync(process.execPath, [
      cliEntry,
      'eval',
      '-sc',
      '1',
      '-n',
      '1',
      'DIVIDE_3',
      'LIGHT_BULLET',
    ]);
    expect(evalOut.stdout).toContain('× 3');

    // 3. wiki text output (default locale: English)
    const wikiOut = await execFileAsync(process.execPath, [
      cliEntry,
      'wiki',
      '{{Wand2|shuffle=No|spellsCast=1|manaMax=300|spells=Double Spell, Spark Bolt, Spitter Bolt}}',
    ]);
    expect(wikiOut.stdout).toContain('Double Spell');

    // 4. tree PNG export from example JSON
    const cliTreePng = path.join(outRoot, 'cli_tree.png');
    await execFileAsync(process.execPath, [
      cliEntry,
      'tree',
      path.join(pkgRoot, 'examples', 'wand-divide-wrap.json'),
      '-o',
      cliTreePng,
      '--bg',
      'transparent',
    ]);
    expect(fs.existsSync(cliTreePng)).toBe(true);
    expect(fs.statSync(cliTreePng).size).toBeGreaterThan(500);

    // 5. render custom TS scene script directly via CLI
    const cliCustomGif = path.join(outRoot, 'cli_custom.gif');
    await execFileAsync(process.execPath, [
      cliEntry,
      'render',
      path.join(pkgRoot, 'examples', 'custom-draw-demo.ts'),
      '-o',
      cliCustomGif,
      '--format',
      'gif',
      '--fps',
      '12',
      '--width',
      '640',
      '--height',
      '360',
    ]);
    expect(fs.existsSync(cliCustomGif)).toBe(true);
    expect(fs.statSync(cliCustomGif).size).toBeGreaterThan(1000);
  });
});
