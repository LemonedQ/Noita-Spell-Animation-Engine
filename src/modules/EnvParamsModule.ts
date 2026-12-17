import {
  normalizeUnlimitedSpellsMode,
  type LayoutRect,
  type MaeCanvasContext,
  type RenderConfig,
  type StepFrameSample,
} from '../types/index.js';
import {
  drawModulePanel,
  drawSharpRect,
  getFont,
  getMonoFont,
  localizeLabel,
  resolveTheme,
} from './drawUtils.js';

export function renderEnvParamsModule(
  ctx: MaeCanvasContext,
  rect: LayoutRect,
  sample: StepFrameSample,
  config: RenderConfig,
): void {
  const theme = resolveTheme(config);
  const env = sample.postState.envParams;

  const unlimitedMode = normalizeUnlimitedSpellsMode(env.unlimitedSpells);
  const unlimitedLabel =
    unlimitedMode === 'none'
      ? localizeLabel(config.locale, '无', 'NONE')
      : unlimitedMode === 'all'
        ? localizeLabel(config.locale, '真无限', 'ALL')
        : localizeLabel(config.locale, '正常', 'NORMAL');

  const items: Array<[string, string]> = [
    [localizeLabel(config.locale, '无限法术', 'Unlimited'), unlimitedLabel],
    [
      localizeLabel(config.locale, '每隔一次', 'EveryOther'),
      env.everyOtherState ? '1' : '0',
    ],
    [localizeLabel(config.locale, '敌人', 'Enemies'), String(env.nEnemies ?? 0)],
    [localizeLabel(config.locale, '投射物', 'Proj'), String(env.nProjectiles ?? 0)],
    [localizeLabel(config.locale, '黑洞', 'OmegaBH'), String(env.nOmegaBlackHoles ?? 0)],
    ['HP', `${(env.hp ?? 4) * 25}/${(env.maxHp ?? 4) * 25}`],
    [localizeLabel(config.locale, '金币', 'Gold'), String(env.money ?? 0)],
    [localizeLabel(config.locale, '帧号', 'Frame'), String(env.frameNumber ?? 0)],
    [localizeLabel(config.locale, '施法间隔', 'NextCast'), `${Math.max(0, Math.floor(env.nextCastDelay ?? 0))}f`],
  ];

  if (env.ambrosia) items.push([localizeLabel(config.locale, '神佑', 'Ambrosia'), 'ON']);
  if ((env.nStainless ?? 0) > 0) items.push([localizeLabel(config.locale, '不锈', 'Stainless'), String(env.nStainless)]);
  if (env.zetaOptions && env.zetaOptions.length > 0) {
    items.push(['Zeta', env.zetaOptions.join(', ')]);
  }

  const drawEnvChip = (x: number, y: number, h: number, k: string, v: string, maxW?: number): number => {
    const keyPart = `${k}: `;
    ctx.font = getFont(11, config);
    const kw = ctx.measureText(keyPart).width;
    ctx.font = getMonoFont(12, config, 'bold');
    const vw = ctx.measureText(v).width;
    const totalW = Math.min(maxW ?? 9999, kw + vw + 16);

    drawSharpRect(ctx, x, y, totalW, h);
    ctx.fillStyle = '#162033';
    ctx.fill();

    ctx.fillStyle = theme.textMuted;
    ctx.font = getFont(11, config);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(keyPart, x + 8, y + h / 2);

    ctx.fillStyle = theme.textPrimary;
    ctx.font = getMonoFont(12, config, 'bold');
    ctx.fillText(v, x + 8 + kw, y + h / 2, Math.max(10, totalW - kw - 12));
    return totalW;
  };

  ctx.save();

  if (rect.height <= 64) {
    drawSharpRect(ctx, rect.x, rect.y, rect.width, rect.height);
    ctx.fillStyle = theme.panelBg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = theme.accentAlwaysCast;
    ctx.stroke();

    let cx = rect.x + 12;
    const cy = rect.y + rect.height / 2;
    const chipH = Math.min(26, Math.max(18, rect.height - 14));
    const chipY = cy - chipH / 2;

    ctx.fillStyle = theme.accentAlwaysCast;
    ctx.font = getFont(11, config, 'bold');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const header = localizeLabel(config.locale, '环境:', 'ENV:');
    ctx.fillText(header, cx, cy);
    cx += ctx.measureText(header).width + 10;

    for (const [k, v] of items) {
      ctx.font = getFont(11, config);
      const kw = ctx.measureText(`${k}: `).width;
      ctx.font = getMonoFont(12, config, 'bold');
      const vw = ctx.measureText(v).width;
      const estW = kw + vw + 16;
      if (cx + estW > rect.x + rect.width - 10) break;

      const drawnW = drawEnvChip(cx, chipY, chipH, k, v);
      cx += drawnW + 6;
    }

    ctx.restore();
    return;
  }

  const title = localizeLabel(config.locale, '环境参数面板 (Environment)', 'Environment Parameters');
  const inner = drawModulePanel(ctx, rect, title, config, '#2dd4bf');
  const chipH = 28;
  const gapX = 8;
  const gapY = 8;
  let cx = inner.x;
  let cy = inner.y;

  for (const [k, v] of items) {
    ctx.font = getFont(11, config);
    const kw = ctx.measureText(`${k}: `).width;
    ctx.font = getMonoFont(12, config, 'bold');
    const vw = ctx.measureText(v).width;
    const estW = Math.min(inner.width, kw + vw + 16);

    if (cx + estW > inner.x + inner.width) {
      cx = inner.x;
      cy += chipH + gapY;
    }
    if (cy + chipH > inner.y + inner.height) break;

    const drawnW = drawEnvChip(cx, cy, chipH, k, v, inner.width);
    cx += drawnW + gapX;
  }

  ctx.restore();
}
