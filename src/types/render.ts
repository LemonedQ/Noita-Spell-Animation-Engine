import type { ModuleId, ModuleLayoutOverride, PacingPreset } from './animation.js';

export type Locale = 'zh-cn' | 'en';
export type ExportFormat = 'mp4' | 'mov' | 'gif';

export interface ThemeConfig {
  panelBg: string;
  panelBorder: string;
  textPrimary: string;
  textMuted: string;
  accentDraw: string;
  accentTrigger: string;
  accentTimer: string;
  accentDeathTrigger: string;
  accentCopy: string;
  accentDivide: string;
  accentAlwaysCast: string;
  accentWarning: string;
  accentDanger: string;
}

export interface RenderConfig {
  width: number;
  height: number;
  fps: number;
  background: string;
  format?: ExportFormat;
  locale: Locale;
  modules: ModuleId[];
  pacing: PacingPreset;
  speed: number;
  fontFamily?: string;
  monoFontFamily?: string;
  layoutOverrides?: Partial<Record<ModuleId, ModuleLayoutOverride>>;
  theme?: Partial<ThemeConfig>;
}

export interface MaeImageSource {
  readonly width: number;
  readonly height: number;
}

export interface SpriteLoader {
  load(virtualPath: string): Promise<MaeImageSource | null>;
  getSync(virtualPath: string): MaeImageSource | null;
}

export interface MaeTextMetrics {
  width: number;
}

export interface MaeCanvasContext {
  canvas?: { width: number; height: number };
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineCap?: CanvasLineCap;
  lineJoin?: CanvasLineJoin;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  globalAlpha: number;
  imageSmoothingEnabled: boolean;
  setLineDash(segments: number[]): void;
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  rotate?(angle: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number, counterclockwise?: boolean): void;
  rect(x: number, y: number, w: number, h: number): void;
  roundRect?(x: number, y: number, w: number, h: number, radii?: number | number[]): void;
  clip(): void;
  fill(): void;
  stroke(): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number, maxWidth?: number): void;
  measureText(text: string): MaeTextMetrics;
  drawImage(
    image: MaeImageSource,
    dx: number,
    dy: number,
    dw?: number,
    dh?: number,
  ): void;
}
