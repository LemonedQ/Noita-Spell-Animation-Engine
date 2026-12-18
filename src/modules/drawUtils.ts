import { lerp } from '../engine/easing.js';
import { getBackgroundSpritePath, getSpellTypeAccentColor } from '../assets/sprites.js';
import type {
  CardInstance,
  LayoutRect,
  Locale,
  MaeCanvasContext,
  RenderConfig,
  SpriteLoader,
  ThemeConfig,
} from '../types/index.js';

export function lerpHexColor(fromHex: string, toHex: string, t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped <= 0) return fromHex;
  if (clamped >= 1) return toHex;
  if (fromHex.toLowerCase() === toHex.toLowerCase()) return toHex;

  const parse = (hex: string): [number, number, number] | null => {
    const m = hex.trim().match(/^#([0-9a-f]{6})$/i);
    if (!m) return null;
    const val = parseInt(m[1], 16);
    return [(val >> 16) & 0xff, (val >> 8) & 0xff, val & 0xff];
  };

  const a = parse(fromHex);
  const b = parse(toHex);
  if (!a || !b) return clamped < 0.5 ? fromHex : toHex;

  const r = Math.max(0, Math.min(255, Math.round(lerp(a[0], b[0], clamped))));
  const g = Math.max(0, Math.min(255, Math.round(lerp(a[1], b[1], clamped))));
  const bl = Math.max(0, Math.min(255, Math.round(lerp(a[2], b[2], clamped))));
  return `#${((1 << 24) + (r << 16) + (g << 8) + bl).toString(16).slice(1)}`;
}

export const DEFAULT_THEME: ThemeConfig = {
  panelBg: 'rgba(14, 19, 31, 0.94)',
  panelBorder: '#475569',
  textPrimary: '#ffffff',
  textMuted: '#cbd5e1',
  accentDraw: '#4ade80',
  accentTrigger: '#38bdf8',
  accentTimer: '#fb923c',
  accentDeathTrigger: '#f472b6',
  accentCopy: '#c084fc',
  accentDivide: '#fde047',
  accentAlwaysCast: '#2dd4bf',
  accentWarning: '#fbbf24',
  accentDanger: '#f87171',
};

export function resolveTheme(config: Pick<RenderConfig, 'theme'>): ThemeConfig {
  return { ...DEFAULT_THEME, ...(config.theme ?? {}) };
}

/**
 * Primary UI font: HarmonyOS Sans with Medium (500) default weight.
 */
export function getFont(
  size: number,
  config: Pick<RenderConfig, 'fontFamily'>,
  weight: 'medium' | 'bold' = 'medium',
): string {
  if (weight === 'bold') {
    const family =
      config.fontFamily ??
      '"HarmonyOS Sans Bold", "HarmonyOS Sans", "Microsoft YaHei", sans-serif';
    return `700 ${size}px ${family}`;
  }
  const family =
    config.fontFamily ??
    '"HarmonyOS Sans Medium", "HarmonyOS Sans", "Microsoft YaHei", sans-serif';
  return `500 ${size}px ${family}`;
}

/**
 * Technical / numeric / identifier font: Ubuntu Mono.
 */
export function getMonoFont(
  size: number,
  config: Pick<RenderConfig, 'monoFontFamily'>,
  weight: 'normal' | 'bold' = 'normal',
): string {
  if (weight === 'bold') {
    const family = config.monoFontFamily ?? '"Ubuntu Mono Bold", "Ubuntu Mono", "Consolas", monospace';
    return `700 ${size}px ${family}`;
  }
  const family = config.monoFontFamily ?? '"Ubuntu Mono", "Consolas", monospace';
  return `400 ${size}px ${family}`;
}

/**
 * Sharp 90-degree rectangular path (kept under drawSharpRect + drawRoundedRect alias for compatibility).
 */
export function drawSharpRect(
  ctx: MaeCanvasContext,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  ctx.beginPath();
  ctx.rect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

export function drawRoundedRect(
  ctx: MaeCanvasContext,
  x: number,
  y: number,
  w: number,
  h: number,
  _r = 0,
): void {
  drawSharpRect(ctx, x, y, w, h);
}

export function drawModulePanel(
  ctx: MaeCanvasContext,
  rect: LayoutRect,
  title: string,
  config: Pick<RenderConfig, 'fontFamily' | 'monoFontFamily' | 'theme'>,
  highlightBorder?: string,
): LayoutRect {
  const theme = resolveTheme(config);
  ctx.save();
  drawSharpRect(ctx, rect.x, rect.y, rect.width, rect.height);
  ctx.fillStyle = theme.panelBg;
  ctx.fill();

  // Sharp high-contrast header strip without interior bars or divider strokes
  const headerH = 28;
  ctx.fillStyle = 'rgba(30, 41, 59, 0.9)';
  ctx.fillRect(Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), headerH);

  ctx.fillStyle = theme.textPrimary;
  ctx.font = getFont(12, config, 'bold');
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, rect.x + 10, rect.y + headerH / 2);

  // Draw the single uniform outer module border on top so all 4 sides stay clean and unbroken
  drawSharpRect(ctx, rect.x, rect.y, rect.width, rect.height);
  ctx.lineWidth = highlightBorder ? 2 : 1.5;
  ctx.strokeStyle = highlightBorder ?? theme.panelBorder;
  ctx.stroke();
  ctx.restore();

  return {
    x: rect.x + 10,
    y: rect.y + headerH + 8,
    width: Math.max(20, rect.width - 20),
    height: Math.max(20, rect.height - headerH - 16),
  };
}

export function drawCrispPixelIcon(
  ctx: MaeCanvasContext,
  sprites: SpriteLoader | undefined,
  virtualPath: string,
  x: number,
  y: number,
  size: number,
  fallbackColor = '#64748b',
  fallbackLabel = '',
  config?: Pick<RenderConfig, 'monoFontFamily'>,
): void {
  const img = sprites?.getSync(virtualPath);
  ctx.save();
  if (img && img.width > 0 && img.height > 0) {
    const maxDim = Math.max(img.width, img.height);
    ctx.imageSmoothingEnabled = false;
    if (maxDim <= size) {
      const intScale = Math.max(1, Math.floor(size / maxDim));
      const drawW = img.width * intScale;
      const drawH = img.height * intScale;
      const drawX = Math.round(x + (size - drawW) / 2);
      const drawY = Math.round(y + (size - drawH) / 2);
      ctx.drawImage(img, drawX, drawY, drawW, drawH);
    } else {
      const fitScale = size / maxDim;
      const drawW = Math.max(1, Math.round(img.width * fitScale));
      const drawH = Math.max(1, Math.round(img.height * fitScale));
      const drawX = Math.round(x + (size - drawW) / 2);
      const drawY = Math.round(y + (size - drawH) / 2);
      ctx.drawImage(img, drawX, drawY, drawW, drawH);
    }
  } else {
    drawSharpRect(ctx, x, y, size, size);
    ctx.fillStyle = fallbackColor;
    ctx.fill();
    if (fallbackLabel) {
      ctx.fillStyle = '#080a0f';
      ctx.font = getMonoFont(Math.max(9, Math.floor(size * 0.4)), config ?? {}, 'bold');
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(fallbackLabel.slice(0, 3), x + size / 2, y + size / 2);
    }
  }
  ctx.restore();
}

export function drawSpellCard(
  ctx: MaeCanvasContext,
  card: CardInstance,
  x: number,
  y: number,
  size: number,
  sprites: SpriteLoader | undefined,
  config: Pick<RenderConfig, 'fontFamily' | 'monoFontFamily' | 'theme' | 'locale'>,
  options?: {
    highlightColor?: string;
    highlightAlpha?: number;
    highlightLineWidth?: number;
    highlightDashed?: boolean;
    alpha?: number;
    scale?: number;
    flashUsesRed?: number;
    showAlwaysCastBadge?: boolean;
    showUsesBadge?: boolean;
    dimAmount?: number;
  },
): void {
  const theme = resolveTheme(config);
  const accent = getSpellTypeAccentColor(card.type);
  const bgPath = getBackgroundSpritePath(card.type);

  // Snap to exact integer multiple of Noita's native 20x20 frame (16x16 icon + 2px border)
  const baseScale = Math.max(1, Math.floor(size / 20));
  const extraIntScale = options?.scale ? Math.max(1, Math.round(options.scale)) : 1;
  const intScale = baseScale * extraIntScale;
  const cardPx = 20 * intScale;
  const iconPx = 16 * intScale;
  const padPx = 2 * intScale;
  const ox = Math.round(x + (size - cardPx) / 2);
  const oy = Math.round(y + (size - cardPx) / 2);

  const baseAlpha = options?.alpha !== undefined ? Math.max(0, Math.min(1, options.alpha)) : 1;
  const isDepleted = card.usesRemaining === 0;

  ctx.save();
  ctx.globalAlpha = baseAlpha;

  // Dim only the card frame & spell icon to 50% brightness when usesRemaining === 0, keeping the '0' counter full brightness
  ctx.save();
  ctx.globalAlpha = isDepleted ? baseAlpha * 0.5 : baseAlpha;

  const bgImg = sprites?.getSync(bgPath);
  if (bgImg && bgImg.width > 0 && bgImg.height > 0) {
    ctx.imageSmoothingEnabled = false;
    if (bgImg.width === 20 && bgImg.height === 20) {
      ctx.drawImage(bgImg, ox, oy, cardPx, cardPx);
    } else {
      const bgScale = Math.max(1, Math.floor(cardPx / Math.max(bgImg.width, bgImg.height)));
      const bgW = bgImg.width * bgScale;
      const bgH = bgImg.height * bgScale;
      ctx.drawImage(bgImg, Math.round(ox + (cardPx - bgW) / 2), Math.round(oy + (cardPx - bgH) / 2), bgW, bgH);
    }
  } else {
    drawSharpRect(ctx, ox, oy, cardPx, cardPx);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = card.isAlwaysCast ? theme.accentAlwaysCast : accent;
    ctx.stroke();
  }

  drawCrispPixelIcon(
    ctx,
    sprites,
    card.sprite || `data/ui_gfx/gun_actions/${card.actionId.toLowerCase()}.png`,
    ox + padPx,
    oy + padPx,
    iconPx,
    accent,
    card.actionId,
    config,
  );
  ctx.restore();

  // Sharp highlight outline anchored to exact integer cardPx rect
  if (options?.highlightColor) {
    const hlAlpha = options.highlightAlpha !== undefined ? Math.max(0, Math.min(1, options.highlightAlpha)) : 1;
    ctx.save();
    ctx.globalAlpha = baseAlpha * hlAlpha;
    if (options.highlightDashed) {
      ctx.setLineDash([5, 3]);
    }
    drawSharpRect(ctx, ox - 2, oy - 2, cardPx + 4, cardPx + 4);
    ctx.lineWidth = options.highlightLineWidth ?? 2.5;
    ctx.strokeStyle = options.highlightColor;
    ctx.stroke();
    ctx.restore();
  }

  // Top-left AC badge (matching Always Cast lane accent) when outside the Always Cast lane
  if (card.isAlwaysCast && options?.showAlwaysCastBadge !== false) {
    const acFontSize = cardPx >= 60 ? 11 : cardPx >= 40 ? 9 : 8;
    const bh = cardPx >= 60 ? 13 : cardPx >= 40 ? 11 : 9;
    ctx.font = getMonoFont(acFontSize, config, 'bold');
    const bw = Math.max(
      cardPx >= 60 ? 18 : cardPx >= 40 ? 16 : 13,
      Math.ceil(ctx.measureText('AC').width + 4),
    );
    drawSharpRect(ctx, ox, oy, bw, bh);
    ctx.fillStyle = theme.accentAlwaysCast;
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('AC', ox + bw / 2, oy + bh / 2);
  }

  // Uses remaining badge in sharp rect + Ubuntu Mono (0 uses stays full-brightness red)
  if (card.usesRemaining >= 0 && options?.showUsesBadge !== false) {
    const text = String(card.usesRemaining);
    ctx.font = getMonoFont(10, config, 'bold');
    const bw = Math.max(12, Math.ceil(text.length * 6 + 4));
    const flash = options?.flashUsesRed ?? 0;
    drawSharpRect(ctx, ox + cardPx - bw, oy + cardPx - 12, bw, 12);
    if (flash > 0) {
      ctx.fillStyle = flash > 0.5 ? '#ef4444' : '#080a0f';
    } else {
      ctx.fillStyle = '#080a0f';
    }
    ctx.fill();

    if (flash > 0) {
      ctx.fillStyle = flash > 0.5 ? '#ffffff' : '#ff3b3b';
    } else {
      ctx.fillStyle = isDepleted ? '#ff3b3b' : '#ffffff';
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, ox + cardPx - bw / 2, oy + cardPx - 6);
  }

  const dim = options?.dimAmount ?? 0;
  if (dim > 0.005) {
    ctx.save();
    ctx.globalAlpha = baseAlpha * Math.max(0, Math.min(0.85, dim));
    drawSharpRect(ctx, ox, oy, cardPx, cardPx);
    ctx.fillStyle = '#080a0f';
    ctx.fill();
    ctx.restore();
  }

  ctx.restore();
}

export function drawSpotlightTargetIcon(
  ctx: MaeCanvasContext,
  cx: number,
  cy: number,
  radius: number,
  color: string,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1.2, radius * 0.28);
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(1.2, radius * 0.34), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function localizeLabel(locale: Locale, zh: string, en: string): string {
  return locale === 'zh-cn' ? zh : en;
}
