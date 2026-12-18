import YAML from 'yaml';
import {
  normalizeUnlimitedSpellsMode,
  type EnvConfig,
  type ModConfig,
  type RenderConfig,
  type SimulationOptions,
  type SpellSlot,
  type SpotlightMode,
  type SpotlightNodeSpec,
  type TreeFocusCue,
  type WandConfig,
} from '../types/index.js';
import { createDefaultWandConfig } from '../sim/simulator.js';

export interface MaeProjectConfig {
  wand: WandConfig;
  env: EnvConfig;
  mods?: ModConfig;
  sim: SimulationOptions;
  render: RenderConfig;
  treeFocusCues?: TreeFocusCue[];
  spotlightNodes?: SpotlightNodeSpec[];
}

function normalizeSpellSlots(raw: unknown): SpellSlot[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    if (typeof item === 'string') {
      return { id: item.trim() };
    }
    if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      return {
        id: String(obj.id ?? '').trim(),
        usesRemaining: typeof obj.usesRemaining === 'number' ? obj.usesRemaining : undefined,
        isAlwaysCast: typeof obj.isAlwaysCast === 'boolean' ? obj.isAlwaysCast : undefined,
      };
    }
    throw new Error(`Invalid spell slot entry: ${JSON.stringify(item)}`);
  });
}

export function createDefaultRenderConfig(overrides?: Partial<RenderConfig>): RenderConfig {
  return {
    width: overrides?.width ?? 1280,
    height: overrides?.height ?? 720,
    fps: overrides?.fps ?? 60,
    background: overrides?.background ?? '#080a0f',
    format: overrides?.format ?? 'mp4',
    locale: overrides?.locale ?? 'en',
    modules: overrides?.modules ?? ['deckFlow', 'evalTree', 'evalStack', 'castState', 'projectiles'],
    pacing: overrides?.pacing ?? 'normal',
    speed: overrides?.speed ?? 1.0,
    fontFamily: overrides?.fontFamily,
    layoutOverrides: overrides?.layoutOverrides,
    theme: overrides?.theme,
  };
}

export function parseProjectConfig(rawInput: string | Record<string, unknown>, formatHint?: 'json' | 'yaml'): MaeProjectConfig {
  let parsed: unknown;
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (formatHint === 'json' || (!formatHint && (trimmed.startsWith('{') || trimmed.startsWith('[')))) {
      parsed = JSON.parse(trimmed);
    } else {
      parsed = YAML.parse(trimmed);
    }
  } else {
    parsed = rawInput;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Project configuration must be a JSON/YAML object.');
  }

  const obj = parsed as Record<string, unknown>;
  const rawWand = (obj.wand && typeof obj.wand === 'object' ? obj.wand : obj) as Record<string, unknown>;
  const spells = normalizeSpellSlots(rawWand.spells);
  const alwaysCasts = normalizeSpellSlots(rawWand.alwaysCasts);

  if (spells.length === 0 && alwaysCasts.length === 0) {
    throw new Error('Wand configuration must specify at least one spell in "spells" or "alwaysCasts".');
  }

  const wand = createDefaultWandConfig({
    actionsPerRound: typeof rawWand.actionsPerRound === 'number' ? rawWand.actionsPerRound : undefined,
    shuffleDeckWhenEmpty: typeof rawWand.shuffleDeckWhenEmpty === 'boolean' ? rawWand.shuffleDeckWhenEmpty : undefined,
    reloadTime: typeof rawWand.reloadTime === 'number' ? rawWand.reloadTime : undefined,
    castDelay: typeof rawWand.castDelay === 'number' ? rawWand.castDelay : undefined,
    manaMax: typeof rawWand.manaMax === 'number' ? rawWand.manaMax : undefined,
    manaChargeSpeed: typeof rawWand.manaChargeSpeed === 'number' ? rawWand.manaChargeSpeed : undefined,
    capacity: typeof rawWand.capacity === 'number' ? rawWand.capacity : Math.max(spells.length, 10),
    spreadDegrees: typeof rawWand.spreadDegrees === 'number' ? rawWand.spreadDegrees : undefined,
    speedMultiplier: typeof rawWand.speedMultiplier === 'number' ? rawWand.speedMultiplier : undefined,
    spells,
    alwaysCasts,
  });

  const rawEnv = (obj.env && typeof obj.env === 'object' ? obj.env : {}) as Record<string, unknown>;
  const env: EnvConfig = {
    ...(rawEnv as EnvConfig),
    unlimitedSpells: normalizeUnlimitedSpellsMode(
      rawEnv.unlimitedSpells as EnvConfig['unlimitedSpells'],
    ),
  };
  const mods = (obj.mods && typeof obj.mods === 'object' ? obj.mods : undefined) as ModConfig | undefined;
  const sim = (obj.sim && typeof obj.sim === 'object' ? obj.sim : {}) as SimulationOptions;
  const render = createDefaultRenderConfig(
    obj.render && typeof obj.render === 'object' ? (obj.render as Partial<RenderConfig>) : undefined,
  );
  let treeFocusCues: TreeFocusCue[] | undefined;
  if (Array.isArray(obj.treeFocusCues)) {
    const parsedCues: TreeFocusCue[] = [];
    for (const item of obj.treeFocusCues) {
      if (!item || typeof item !== 'object') continue;
      const cueObj = item as Record<string, unknown>;
      if (typeof cueObj.step === 'number' && Number.isFinite(cueObj.step)) {
        const target =
          cueObj.target === null
            ? null
            : typeof cueObj.target === 'string'
              ? cueObj.target
              : null;
        parsedCues.push({ step: cueObj.step, target });
      }
    }
    if (parsedCues.length > 0) {
      treeFocusCues = parsedCues;
    }
  }

  let spotlightNodes: SpotlightNodeSpec[] | undefined;
  if (Array.isArray(obj.spotlightNodes)) {
    const parsedSpotlights: SpotlightNodeSpec[] = [];
    for (const item of obj.spotlightNodes) {
      if (typeof item === 'string') {
        const trimmed = item.trim();
        if (trimmed) parsedSpotlights.push({ target: trimmed, mode: 'once' });
      } else if (item && typeof item === 'object') {
        const spotObj = item as Record<string, unknown>;
        if (typeof spotObj.target === 'string' && spotObj.target.trim()) {
          const mode: SpotlightMode = spotObj.mode === 'all' ? 'all' : 'once';
          parsedSpotlights.push({ target: spotObj.target.trim(), mode });
        }
      }
    }
    if (parsedSpotlights.length > 0) {
      spotlightNodes = parsedSpotlights;
    }
  }

  return { wand, env, mods, sim, render, treeFocusCues, spotlightNodes };
}

export function serializeConfigToJson(config: MaeProjectConfig): string {
  return JSON.stringify(config, null, 2);
}
