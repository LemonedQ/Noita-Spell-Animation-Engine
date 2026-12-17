import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import ffmpegStaticImport from 'ffmpeg-static';
import type { TranslationStore } from '../assets/translations.js';
import { renderFrame } from '../engine/renderer.js';
import type { StepTimeline } from '../engine/stepTimeline.js';
import type { FullTreeRenderOptions } from '../modules/EvalTreeModule.js';
import { clampMaxSteps } from '../sim/simulator.js';
import { formatCompressedTreeText } from '../sim/treeCompressor.js';
import type {
  CompressedTreeNode,
  ExportFormat,
  MaeCanvasContext,
  RenderConfig,
  SpellDefinition,
  SpriteLoader,
} from '../types/index.js';
import {
  ensureFontsRegistered,
  getDefaultMonoFontFamily,
  renderCompressedTreeToPngBuffer,
} from './canvasBackend.js';

const ffmpegStaticPath = ffmpegStaticImport as unknown as string | null;

export function resolveFfmpegPath(explicitPath?: string): string {
  if (explicitPath) return explicitPath;
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  if (ffmpegStaticPath && fs.existsSync(ffmpegStaticPath)) return ffmpegStaticPath;
  return 'ffmpeg';
}

export interface VideoExportProgress {
  frameIndex: number;
  totalFrames: number;
  stepIndex: number;
  percent: number;
}

export interface VideoExportOptions {
  outputPath: string;
  format?: ExportFormat;
  fromStep?: number;
  toStep?: number;
  maxSteps?: number;
  hardMaxSteps?: number;
  renderConfig: RenderConfig;
  sprites?: SpriteLoader;
  catalogMap?: Map<string, SpellDefinition>;
  translations?: TranslationStore;
  ffmpegPath?: string;
  onProgress?: (progress: VideoExportProgress) => void;
}

export interface VideoExportResult {
  outputPath: string;
  format: ExportFormat;
  width: number;
  height: number;
  fps: number;
  fromStep: number;
  toStep: number;
  totalFrames: number;
  bytes: number;
}

function inferExportFormat(outputPath: string, explicit?: ExportFormat): ExportFormat {
  if (explicit) return explicit;
  const ext = path.extname(outputPath).toLowerCase();
  if (ext === '.mov') return 'mov';
  if (ext === '.gif') return 'gif';
  return 'mp4';
}

function buildFfmpegArgs(
  format: ExportFormat,
  width: number,
  height: number,
  fps: number,
  outputPath: string,
): string[] {
  const baseInput = [
    '-y',
    '-f', 'rawvideo',
    '-pixel_format', 'rgba',
    '-video_size', `${width}x${height}`,
    '-framerate', String(fps),
    '-i', 'pipe:0',
  ];

  if (format === 'mov') {
    return [
      ...baseInput,
      '-c:v', 'prores_ks',
      '-profile:v', '4444',
      '-pix_fmt', 'yuva444p10le',
      '-alpha_bits', '16',
      outputPath,
    ];
  }

  if (format === 'gif') {
    return [
      ...baseInput,
      '-filter_complex',
      '[0:v]split[s0][s1];[s0]palettegen=reserve_transparent=1:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3',
      '-loop', '0',
      outputPath,
    ];
  }

  // Default MP4 (H.264)
  return [
    ...baseInput,
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-crf', '18',
    '-preset', 'medium',
    '-movflags', '+faststart',
    outputPath,
  ];
}

export async function exportTimelineToVideo(
  timeline: StepTimeline,
  options: VideoExportOptions,
): Promise<VideoExportResult> {
  if (timeline.totalSteps === 0) {
    throw new Error('Cannot export video from an empty timeline (0 steps).');
  }

  const format = inferExportFormat(options.outputPath, options.format);
  const fromStep = Math.max(1, Math.round(options.fromStep ?? 1));
  const toStep = Math.min(timeline.totalSteps, Math.round(options.toStep ?? timeline.totalSteps));

  if (toStep < fromStep) {
    throw new Error(`Invalid step range: fromStep (${fromStep}) > toStep (${toStep}).`);
  }

  const maxStepSpan = clampMaxSteps(options.maxSteps, options.hardMaxSteps);
  const stepSpan = toStep - fromStep + 1;
  if (stepSpan > maxStepSpan) {
    throw new Error(
      `Export step range [${fromStep}, ${toStep}] (${stepSpan} steps) exceeds maxSteps cap (${maxStepSpan}).`,
    );
  }

  const defaultFont = ensureFontsRegistered();
  const defaultMono = getDefaultMonoFontFamily();
  const baseCfg = options.renderConfig;
  const width = Math.max(16, Math.round(baseCfg.width));
  const height = Math.max(16, Math.round(baseCfg.height));
  // H.264 yuv420p requires even dimensions
  const evenW = format === 'mp4' && width % 2 !== 0 ? width + 1 : width;
  const evenH = format === 'mp4' && height % 2 !== 0 ? height + 1 : height;

  const effectiveBackground =
    format === 'mp4' && baseCfg.background === 'transparent'
      ? '#080a0f'
      : baseCfg.background;

  const effectiveRenderConfig: RenderConfig = {
    ...baseCfg,
    width: evenW,
    height: evenH,
    background: effectiveBackground,
    format,
    fontFamily: baseCfg.fontFamily ?? defaultFont,
    monoFontFamily: baseCfg.monoFontFamily ?? defaultMono,
  };

  const framePlan = timeline.getFramePlanForRange(fromStep, toStep, effectiveRenderConfig.fps);
  const outputDir = path.dirname(path.resolve(options.outputPath));
  fs.mkdirSync(outputDir, { recursive: true });

  const ffmpegBin = resolveFfmpegPath(options.ffmpegPath);
  const args = buildFfmpegArgs(format, evenW, evenH, effectiveRenderConfig.fps, options.outputPath);

  const proc = spawn(ffmpegBin, args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderrText = '';
  proc.stderr.on('data', (chunk: Buffer) => {
    stderrText += chunk.toString('utf8');
  });

  const exitPromise = new Promise<number | null>((resolve, reject) => {
    proc.on('error', reject);
    proc.on('close', (code) => resolve(code));
  });

  const canvas = createCanvas(evenW, evenH);
  const ctx = canvas.getContext('2d');
  const maeCtx = ctx as unknown as MaeCanvasContext;

  for (let i = 0; i < framePlan.length; i++) {
    const item = framePlan[i];
    const sample = timeline.evaluateStepFrame(item.stepIndex, item.progress);
    renderFrame(maeCtx, sample, effectiveRenderConfig, {
      sprites: options.sprites,
      catalogMap: options.catalogMap,
      translations: options.translations,
      totalSteps: timeline.totalSteps,
    });

    const imgData = ctx.getImageData(0, 0, evenW, evenH);
    const rawBuf = Buffer.from(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength);
    if (!proc.stdin.write(rawBuf)) {
      await once(proc.stdin, 'drain');
    }

    if (options.onProgress) {
      options.onProgress({
        frameIndex: i + 1,
        totalFrames: framePlan.length,
        stepIndex: item.stepIndex,
        percent: Math.round(((i + 1) / framePlan.length) * 100),
      });
    }
  }

  proc.stdin.end();
  const exitCode = await exitPromise;
  if (exitCode !== 0) {
    throw new Error(`FFmpeg exited with code ${exitCode}:\n${stderrText.slice(-1500)}`);
  }

  const stat = fs.statSync(options.outputPath);
  return {
    outputPath: options.outputPath,
    format,
    width: evenW,
    height: evenH,
    fps: effectiveRenderConfig.fps,
    fromStep,
    toStep,
    totalFrames: framePlan.length,
    bytes: stat.size,
  };
}

export interface TreeFileExportOptions extends FullTreeRenderOptions {
  outputPath: string;
  format: 'png' | 'text';
  showIds?: boolean;
}

export interface TreeFileExportResult {
  outputPath: string;
  format: 'png' | 'text';
  width?: number;
  height?: number;
  bytes: number;
}

export function exportCompressedTreeToFile(
  trees: CompressedTreeNode[],
  options: TreeFileExportOptions,
): TreeFileExportResult {
  const outputDir = path.dirname(path.resolve(options.outputPath));
  fs.mkdirSync(outputDir, { recursive: true });

  if (options.format === 'text') {
    const text = formatCompressedTreeText(trees, {
      locale: options.locale,
      translations: options.translations,
      catalogMap: options.catalogMap,
      truncated: options.truncated,
      showIds: options.showIds,
      detailed: options.detailed,
    });
    fs.writeFileSync(options.outputPath, text, 'utf8');
    const stat = fs.statSync(options.outputPath);
    return {
      outputPath: options.outputPath,
      format: 'text',
      bytes: stat.size,
    };
  }

  const { buffer, width, height } = renderCompressedTreeToPngBuffer(trees, options);
  fs.writeFileSync(options.outputPath, buffer);
  return {
    outputPath: options.outputPath,
    format: 'png',
    width,
    height,
    bytes: buffer.length,
  };
}
