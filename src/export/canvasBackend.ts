import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas';
import {
  CONFUSION_FALLBACK_SPRITE,
  getBackgroundSpritePath,
  getProjectileIconCacheKey,
  NOLLA_FALLBACK_SPRITE,
  readSpriteBufferSync,
  resolveAssetPaths,
  resolveProjectileIconInfo,
  SpriteRegistry,
  type AssetPaths,
  type ProjectileIconInfo,
  type SpriteRectAnimation,
} from '../assets/index.js';
import { renderFrame, type FrameRenderContext } from '../engine/renderer.js';
import type { StepTimeline } from '../engine/stepTimeline.js';
import {
  measureCompressedTreeCanvas,
  renderFullCompressedTree,
  type FullTreeRenderOptions,
} from '../modules/EvalTreeModule.js';
import {
  SpellType,
  type CompressedTreeNode,
  type MaeCanvasContext,
  type MaeImageSource,
  type ProjectileGroup,
  type RenderConfig,
  type SpellDefinition,
  type SpriteLoader,
  type StepFrameSample,
} from '../types/index.js';

let fontsInitialized = false;
let resolvedDefaultFontFamily = '"HarmonyOS Sans Medium", "HarmonyOS Sans", "Microsoft YaHei", sans-serif';
let resolvedDefaultMonoFontFamily = '"Ubuntu Mono", "Consolas", monospace';

function getFontCandidates(): Array<{ path: string; family: string }> {
  const localFonts = path.join(
    process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
    'Microsoft',
    'Windows',
    'Fonts',
  );
  const winFonts = 'C:\\Windows\\Fonts';

  return [
    // HarmonyOS Sans (prefer Medium as default, plus Bold & Regular)
    { path: path.join(localFonts, 'HarmonyOS_Sans_SC_Medium.ttf'), family: 'HarmonyOS Sans Medium' },
    { path: path.join(winFonts, 'HarmonyOS_Sans_SC_Medium.ttf'), family: 'HarmonyOS Sans Medium' },
    { path: path.join(localFonts, 'HarmonyOS_Sans_SC_Bold.ttf'), family: 'HarmonyOS Sans Bold' },
    { path: path.join(winFonts, 'HarmonyOS_Sans_SC_Bold.ttf'), family: 'HarmonyOS Sans Bold' },
    { path: path.join(localFonts, 'HarmonyOS_Sans_SC_Regular.ttf'), family: 'HarmonyOS Sans' },
    { path: path.join(winFonts, 'HarmonyOS_Sans_SC_Regular.ttf'), family: 'HarmonyOS Sans' },
    // Ubuntu Mono (Regular + Bold)
    { path: path.join(winFonts, 'UbuntuMono-Regular.ttf'), family: 'Ubuntu Mono' },
    { path: path.join(localFonts, 'UbuntuMono-Regular.ttf'), family: 'Ubuntu Mono' },
    { path: path.join(winFonts, 'UbuntuMono-Bold.ttf'), family: 'Ubuntu Mono Bold' },
    { path: path.join(localFonts, 'UbuntuMono-Bold.ttf'), family: 'Ubuntu Mono Bold' },
    // Fallbacks
    { path: path.join(winFonts, 'msyh.ttc'), family: 'Microsoft YaHei' },
    { path: path.join(winFonts, 'consola.ttf'), family: 'Consolas' },
  ];
}

export function getDefaultMonoFontFamily(): string {
  ensureFontsRegistered();
  return resolvedDefaultMonoFontFamily;
}

export function ensureFontsRegistered(customFontPath?: string): string {
  if (customFontPath && fs.existsSync(customFontPath)) {
    const customAlias = 'NoitaMAE Custom Font';
    try {
      GlobalFonts.registerFromPath(customFontPath, customAlias);
      resolvedDefaultFontFamily = `"${customAlias}", "HarmonyOS Sans Medium", "HarmonyOS Sans", sans-serif`;
      fontsInitialized = true;
      return resolvedDefaultFontFamily;
    } catch {
      // Fall through to system font registration
    }
  }

  if (fontsInitialized) {
    return resolvedDefaultFontFamily;
  }

  const registeredUi: string[] = [];
  const registeredMono: string[] = [];

  for (const candidate of getFontCandidates()) {
    if (!fs.existsSync(candidate.path)) continue;
    try {
      GlobalFonts.registerFromPath(candidate.path, candidate.family);
      if (candidate.family.startsWith('Ubuntu Mono') || candidate.family === 'Consolas') {
        if (!registeredMono.includes(candidate.family)) registeredMono.push(candidate.family);
      } else if (!registeredUi.includes(candidate.family)) {
        registeredUi.push(candidate.family);
      }
    } catch {
      // Ignore unreadable font file
    }
  }

  if (registeredUi.length > 0) {
    resolvedDefaultFontFamily = registeredUi.map((f) => `"${f}"`).join(', ') + ', sans-serif';
  }
  if (registeredMono.length > 0) {
    resolvedDefaultMonoFontFamily = registeredMono.map((f) => `"${f}"`).join(', ') + ', monospace';
  }

  fontsInitialized = true;
  return resolvedDefaultFontFamily;
}

async function loadDirectSprite(
  virtualPath: string,
  paths: Pick<AssetPaths, 'dataDir' | 'modDirs'>,
): Promise<MaeImageSource | null> {
  const buf = readSpriteBufferSync(virtualPath, paths);
  if (!buf) return null;
  const img = await loadImage(buf);
  return img as unknown as MaeImageSource;
}

function orderAnimations(info: ProjectileIconInfo): SpriteRectAnimation[] {
  const all = info.animations ?? [];
  if (all.length === 0) return [];
  const byName = new Map(all.map((a) => [a.name, a]));
  const ordered: SpriteRectAnimation[] = [];
  const push = (anim?: SpriteRectAnimation) => {
    if (anim && !ordered.includes(anim)) ordered.push(anim);
  };

  const defAnim = info.defaultAnimation ? byName.get(info.defaultAnimation) : undefined;
  if (defAnim && defAnim.name === 'spawn' && defAnim.nextAnimation) {
    push(byName.get(defAnim.nextAnimation));
  }
  if (info.preferredAnimation) {
    push(byName.get(info.preferredAnimation));
  }
  if (defAnim) {
    push(defAnim);
  }
  for (const anim of all) {
    push(anim);
  }
  return ordered;
}

async function extractProjectileIcon(
  info: ProjectileIconInfo,
  paths: Pick<AssetPaths, 'dataDir' | 'modDirs'>,
): Promise<MaeImageSource | null> {
  const fallbackPath = info.isProjectile ? NOLLA_FALLBACK_SPRITE : CONFUSION_FALLBACK_SPRITE;
  const buf = readSpriteBufferSync(info.spritePath, paths);
  if (!buf) {
    return loadDirectSprite(fallbackPath, paths);
  }
  const rawImg = await loadImage(buf);
  if (!info.animations || info.animations.length === 0) {
    return rawImg as unknown as MaeImageSource;
  }

  for (const anim of orderAnimations(info)) {
    const shrink = anim.shrinkByOnePixel ? 1 : 0;
    const cw = Math.max(1, anim.frameWidth - shrink);
    const ch = Math.max(1, anim.frameHeight - shrink);
    for (let f = 0; f < anim.frameCount; f++) {
      const col = f % anim.framesPerRow;
      const row = Math.floor(f / anim.framesPerRow);
      const sx = Math.max(0, anim.posX + col * anim.frameWidth);
      const sy = Math.max(0, anim.posY + row * anim.frameHeight);
      if (sx + cw > rawImg.width || sy + ch > rawImg.height) continue;

      const frameCanvas = createCanvas(cw, ch);
      const fctx = frameCanvas.getContext('2d');
      fctx.imageSmoothingEnabled = false;
      fctx.drawImage(rawImg, sx, sy, cw, ch, 0, 0, cw, ch);

      const imgData = fctx.getImageData(0, 0, cw, ch);
      const data = imgData.data;
      let minX = cw;
      let minY = ch;
      let maxX = -1;
      let maxY = -1;

      for (let py = 0; py < ch; py++) {
        for (let px = 0; px < cw; px++) {
          const idx = (py * cw + px) * 4;
          if (data[idx + 3] > 10) {
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
          }
        }
      }

      if (maxX < minX || maxY < minY) continue;

      if (info.colorTint) {
        const { r, g, b } = info.colorTint;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] > 0) {
            data[i] = Math.min(255, Math.round(data[i] * r));
            data[i + 1] = Math.min(255, Math.round(data[i + 1] * g));
            data[i + 2] = Math.min(255, Math.round(data[i + 2] * b));
          }
        }
        fctx.putImageData(imgData, 0, 0);
      }

      const tw = maxX - minX + 1;
      const th = maxY - minY + 1;
      const trimmed = createCanvas(tw, th);
      const tctx = trimmed.getContext('2d');
      tctx.imageSmoothingEnabled = false;
      tctx.drawImage(frameCanvas, minX, minY, tw, th, 0, 0, tw, th);
      return trimmed as unknown as MaeImageSource;
    }
  }

  return loadDirectSprite(fallbackPath, paths);
}

export function createNodeSpriteLoader(
  paths: Pick<AssetPaths, 'dataDir' | 'modDirs'> = resolveAssetPaths(),
): SpriteRegistry {
  return new SpriteRegistry(async (virtualPath: string): Promise<MaeImageSource | null> => {
    if (virtualPath.startsWith('proj:')) {
      const entityPath = virtualPath.slice('proj:'.length);
      const info = resolveProjectileIconInfo(entityPath, paths);
      return extractProjectileIcon(info, paths);
    }
    return loadDirectSprite(virtualPath, paths);
  });
}

function collectSpritePathsFromTrees(
  trees: CompressedTreeNode[],
  catalogMap: Map<string, SpellDefinition> | undefined,
  out: Set<string>,
): void {
  for (const node of trees) {
    if (node.actionId && node.actionId !== 'CAST_ROOT') {
      const def = catalogMap?.get(node.actionId);
      if (def?.sprite) {
        out.add(def.sprite);
      } else {
        out.add(`data/ui_gfx/gun_actions/${node.actionId.toLowerCase()}.png`);
      }
    }
    collectSpritePathsFromTrees(node.children, catalogMap, out);
  }
}

export async function preloadSpritesForTrees(
  loader: SpriteLoader,
  trees: CompressedTreeNode[],
  catalogMap?: Map<string, SpellDefinition>,
): Promise<void> {
  const paths = new Set<string>();
  collectSpritePathsFromTrees(trees, catalogMap, paths);
  await Promise.all(Array.from(paths).map((p) => loader.load(p)));
}

export async function preloadSpritesForTimeline(
  loader: SpriteLoader,
  timeline: StepTimeline,
  catalogMap?: Map<string, SpellDefinition>,
): Promise<void> {
  const paths = new Set<string>();

  for (const typeVal of Object.values(SpellType)) {
    paths.add(getBackgroundSpritePath(typeVal));
  }
  paths.add(NOLLA_FALLBACK_SPRITE);
  paths.add(CONFUSION_FALLBACK_SPRITE);

  const collectProjPaths = (groups: ProjectileGroup[]) => {
    for (const g of groups) {
      if (g.parentProjectile) {
        paths.add(getProjectileIconCacheKey(g.parentProjectile));
      }
      for (const p of g.projectiles) {
        paths.add(getProjectileIconCacheKey(p));
      }
      collectProjPaths(g.children);
    }
  };

  const collectFromState = (state: ReturnType<StepTimeline['getInitialState']>) => {
    for (const card of [...state.deck, ...state.hand, ...state.discarded, ...state.alwaysCasts]) {
      if (card.sprite) {
        paths.add(card.sprite);
      } else if (card.actionId) {
        const def = catalogMap?.get(card.actionId);
        paths.add(def?.sprite || `data/ui_gfx/gun_actions/${card.actionId.toLowerCase()}.png`);
      }
      paths.add(getBackgroundSpritePath(card.type));
    }
    for (const frame of state.activeActionStack) {
      const def = catalogMap?.get(frame.actionId);
      paths.add(def?.sprite || `data/ui_gfx/gun_actions/${frame.actionId.toLowerCase()}.png`);
    }
    collectSpritePathsFromTrees(state.compressedTrees, catalogMap, paths);
    collectProjPaths(state.projectileGroups);
  };

  collectFromState(timeline.getInitialState());
  for (let s = 1; s <= timeline.totalSteps; s++) {
    collectFromState(timeline.getStepCompletedState(s));
  }

  await Promise.all(Array.from(paths).map((p) => loader.load(p)));
}

export function renderSampleToPngBuffer(
  sample: StepFrameSample,
  config: RenderConfig,
  extra: FrameRenderContext = {},
): Buffer {
  const defaultFont = ensureFontsRegistered();
  const defaultMono = getDefaultMonoFontFamily();
  const effectiveConfig: RenderConfig = {
    ...config,
    fontFamily: config.fontFamily ?? defaultFont,
    monoFontFamily: config.monoFontFamily ?? defaultMono,
  };
  const canvas = createCanvas(effectiveConfig.width, effectiveConfig.height);
  const ctx = canvas.getContext('2d') as unknown as MaeCanvasContext;
  renderFrame(ctx, sample, effectiveConfig, extra);
  return canvas.toBuffer('image/png');
}

export function renderCompressedTreeToPngBuffer(
  trees: CompressedTreeNode[],
  options: FullTreeRenderOptions = {},
): { buffer: Buffer; width: number; height: number } {
  const defaultFont = ensureFontsRegistered();
  const defaultMono = getDefaultMonoFontFamily();
  const effectiveOptions: FullTreeRenderOptions = {
    ...options,
    fontFamily: options.fontFamily ?? defaultFont,
    monoFontFamily: options.monoFontFamily ?? defaultMono,
  };
  const metrics = measureCompressedTreeCanvas(trees, effectiveOptions);
  const canvas = createCanvas(metrics.width, metrics.height);
  const ctx = canvas.getContext('2d') as unknown as MaeCanvasContext;
  renderFullCompressedTree(ctx, trees, effectiveOptions);
  return {
    buffer: canvas.toBuffer('image/png'),
    width: metrics.width,
    height: metrics.height,
  };
}
