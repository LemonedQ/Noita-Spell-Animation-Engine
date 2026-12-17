import { TranslationStore } from '../assets/translations.js';
import { createDefaultWandConfig } from '../sim/simulator.js';
import type { SpellSlot, WandConfig } from '../types/index.js';

function parseBoolYesNo(raw: string | undefined): boolean {
  if (!raw) return false;
  const low = raw.trim().toLowerCase();
  return low === 'yes' || low === 'true' || low === '1';
}

function parseSecondsToFrames(raw: string | undefined, defaultFrames: number): number {
  if (!raw) return defaultFrames;
  const cleaned = raw.trim().replace(/s$/i, '');
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return defaultFrames;
  return Math.round(num * 60);
}

function parseSpellList(raw: string | undefined, translations: TranslationStore, isAlwaysCast = false): SpellSlot[] {
  if (!raw) return [];
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return parts.map((item) => {
    const id = translations.resolveSpellIdByName(item);
    return isAlwaysCast ? { id, isAlwaysCast: true } : { id };
  });
}

/**
 * Collects numbered fields such as spell1..spellN or alwaysCast1..alwaysCastN sorted by numeric suffix.
 */
function collectNumberedSpells(
  fields: Map<string, string>,
  pattern: RegExp,
  translations: TranslationStore,
  isAlwaysCast: boolean,
): SpellSlot[] {
  const indexed: Array<{ idx: number; val: string }> = [];
  for (const [key, val] of fields.entries()) {
    const m = key.match(pattern);
    if (m && val.trim().length > 0) {
      indexed.push({ idx: Number(m[1]), val: val.trim() });
    }
  }
  indexed.sort((a, b) => a.idx - b.idx);
  return indexed.map(({ val }) => {
    const id = translations.resolveSpellIdByName(val);
    return isAlwaysCast ? { id, isAlwaysCast: true } : { id };
  });
}

/**
 * Parses a Noita Wiki {{Wand|...}}, {{Wand2|...}}, {{Wand3|...}}, or {{Wand_Card|...}} MediaWiki template string into a WandConfig.
 * Supports both comma-separated `| spells = ...` and numbered `| spell1 = ... | spell2 = ...` formats.
 */
export function parseWikiWand2(
  template: string,
  translations = new TranslationStore(),
): WandConfig {
  const trimmed = template.trim();
  const match = trimmed.match(/\{\{\s*Wand(?:[23]|_Card|\s+Card)?\b([\s\S]*?)\}\}/i);
  const body = match ? match[1] : trimmed;

  const fields = new Map<string, string>();
  // Split on '|' at top level (Wiki Wand/Wand2 fields rarely nest templates, but preserve simple safety)
  const segments = body.split('|');
  for (const seg of segments) {
    const eqIdx = seg.indexOf('=');
    if (eqIdx < 0) continue;
    const key = seg.slice(0, eqIdx).trim().toLowerCase();
    const val = seg.slice(eqIdx + 1).trim();
    if (key) {
      fields.set(key, val);
    }
  }

  let spells = parseSpellList(fields.get('spells'), translations, false);
  if (spells.length === 0) {
    spells = collectNumberedSpells(fields, /^spell(\d+)$/, translations, false);
  }

  let alwaysCasts = parseSpellList(
    fields.get('alwayscasts') ?? fields.get('always_casts') ?? fields.get('alwayscast'),
    translations,
    true,
  );
  if (alwaysCasts.length === 0) {
    alwaysCasts = collectNumberedSpells(fields, /^always_?cast(\d+)$/, translations, true);
  }

  const actionsPerRound = Math.max(
    1,
    Number(fields.get('spellscast') ?? fields.get('spells_cast') ?? fields.get('actionsperround') ?? 1) || 1,
  );

  const capacityRaw = Number(fields.get('capacity'));
  const capacity = Number.isFinite(capacityRaw) && capacityRaw > 0
    ? Math.floor(capacityRaw)
    : Math.max(1, spells.length);

  // Default to high mana (10000) when omitted so spell-list-only {{Wand}} templates evaluate high-cost spells
  const manaMaxRaw = fields.get('manamax') ?? fields.get('mana_max');
  const manaMax = manaMaxRaw !== undefined && Number.isFinite(Number(manaMaxRaw))
    ? Number(manaMaxRaw)
    : 10000;

  const manaChargeRaw = fields.get('manacharge') ?? fields.get('mana_charge') ?? fields.get('manachargespeed');
  const manaChargeSpeed = manaChargeRaw !== undefined && Number.isFinite(Number(manaChargeRaw))
    ? Number(manaChargeRaw)
    : 10000;

  return createDefaultWandConfig({
    shuffleDeckWhenEmpty: parseBoolYesNo(fields.get('shuffle')),
    actionsPerRound,
    castDelay: parseSecondsToFrames(fields.get('castdelay') ?? fields.get('cast_delay'), 10),
    reloadTime: parseSecondsToFrames(fields.get('rechargetime') ?? fields.get('recharge_time') ?? fields.get('reloadtime'), 20),
    manaMax,
    manaChargeSpeed,
    capacity,
    spreadDegrees: Number(fields.get('spread') ?? fields.get('spreaddegrees') ?? 0) || 0,
    speedMultiplier: Number(fields.get('speed') ?? fields.get('speedmultiplier') ?? 1) || 1,
    spells,
    alwaysCasts,
  });
}
