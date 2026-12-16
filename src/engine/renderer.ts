import type { TranslationStore } from '../assets/translations.js';
import {
  getFont,
  getMonoFont,
  localizeLabel,
  renderCastStateModule,
  renderDeckFlowModule,
  renderEnvParamsModule,
  renderEvalStackModule,
  renderEvalTreeModule,
  renderProjectileModule,
  resolveTheme,
} from '../modules/index.js';
import type {
  MaeCanvasContext,
  RenderConfig,
  SpellDefinition,
  SpriteLoader,
  StepFrameSample,
} from '../types/index.js';
import { computeModuleLayouts } from './layout.js';

export interface FrameRenderContext {
  sprites?: SpriteLoader;
  catalogMap?: Map<string, SpellDefinition>;
  translations?: TranslationStore;
  totalSteps?: number;
}

/**
 * Renders one frame deterministically for a StepFrameSample using the unified Canvas 2D pipeline.
 */
export function renderFrame(
  ctx: MaeCanvasContext,
  sample: StepFrameSample,
  config: RenderConfig,
  extra: FrameRenderContext = {},
): void {
  const { width, height, background } = config;
  const theme = resolveTheme(config);
  const state = sample.postState;

  ctx.save();
  if (background === 'transparent') {
    ctx.clearRect(0, 0, width, height);
  } else {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
  }

  const activeModules = state.visibleModules.length > 0 ? state.visibleModules : config.modules;
  const layouts = computeModuleLayouts(width, height, activeModules, {
    ...config.layoutOverrides,
    ...state.layoutOverrides,
  });

  if (state.camera.focusModule && state.camera.scale !== 1) {
    const focusRect = layouts[state.camera.focusModule];
    if (focusRect) {
      const cx = focusRect.x + focusRect.width / 2;
      const cy = focusRect.y + focusRect.height / 2;
      ctx.translate(width / 2, height / 2);
      ctx.scale(state.camera.scale, state.camera.scale);
      ctx.translate(-cx, -cy);
    }
  }

  // High-contrast top header bar using HarmonyOS Sans + Ubuntu Mono for step/cast/action tokens
  let hx = 16;
  const hy = 26;
  const stepLabel = `${localizeLabel(config.locale, '步数', 'STEP')} `;
  const stepNum =
    extra.totalSteps !== undefined
      ? `${sample.stepIndex}/${extra.totalSteps}`
      : `${sample.stepIndex}`;
  const castLabel = `  |  ${localizeLabel(config.locale, '轮次', 'CAST')} `;
  const castNum = `@${state.castNumber}`;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = theme.textMuted;
  ctx.font = getFont(13, config, 'bold');
  ctx.fillText(stepLabel, hx, hy);
  hx += ctx.measureText(stepLabel).width;

  ctx.fillStyle = theme.textPrimary;
  ctx.font = getMonoFont(14, config, 'bold');
  ctx.fillText(stepNum, hx, hy);
  hx += ctx.measureText(stepNum).width;

  ctx.fillStyle = theme.textMuted;
  ctx.font = getFont(13, config, 'bold');
  ctx.fillText(castLabel, hx, hy);
  hx += ctx.measureText(castLabel).width;

  ctx.fillStyle = theme.accentAlwaysCast;
  ctx.font = getMonoFont(14, config, 'bold');
  ctx.fillText(castNum, hx, hy);
  hx += ctx.measureText(castNum).width;

  if (state.statusBanner) {
    ctx.fillStyle = '#475569';
    ctx.font = getMonoFont(13, config);
    const sep = '  //  ';
    ctx.fillText(sep, hx, hy);
    hx += ctx.measureText(sep).width;

    ctx.fillStyle = theme.accentDivide;
    ctx.font = getMonoFont(13, config, 'bold');
    ctx.fillText(state.statusBanner, hx, hy);
  }

  const overlays: Array<() => void> = [];

  for (const modId of activeModules) {
    const rect = layouts[modId];
    if (!rect) continue;
    switch (modId) {
      case 'deckFlow':
        renderDeckFlowModule(ctx, rect, sample, config, extra.sprites, overlays);
        break;
      case 'evalTree':
        renderEvalTreeModule(
          ctx,
          rect,
          sample,
          config,
          extra.sprites,
          extra.catalogMap,
          extra.translations,
        );
        break;
      case 'evalStack':
        renderEvalStackModule(
          ctx,
          rect,
          sample,
          config,
          extra.sprites,
          extra.catalogMap,
          extra.translations,
        );
        break;
      case 'castState':
        renderCastStateModule(ctx, rect, sample, config);
        break;
      case 'projectiles':
        renderProjectileModule(ctx, rect, sample, config, extra.sprites);
        break;
      case 'envParams':
        renderEnvParamsModule(ctx, rect, sample, config);
        break;
    }
  }

  for (const drawOverlay of overlays) {
    drawOverlay();
  }

  ctx.restore();
}
