import fs from 'node:fs';
import path from 'node:path';
import { getRegisteredModSpell, getRegisteredModSpells } from '../mods/index.js';
import type { Locale, SpellDefinition } from '../types/index.js';

interface TranslationEntry {
  en: string;
  zhCn: string;
}

/**
 * Fallback alias map from common Noita Wiki English names or abbreviations to internal action IDs.
 * Used when Noita/data/translations/common.csv is unavailable (e.g. sandboxed environments).
 */
const BUILTIN_NAME_ALIASES: Record<string, string> = {
  'spark bolt': 'LIGHT_BULLET',
  'spark bolt with trigger': 'LIGHT_BULLET_TRIGGER',
  'spark bolt with double trigger': 'LIGHT_BULLET_TRIGGER_2',
  'spark bolt with timer': 'LIGHT_BULLET_TIMER',
  'spitter bolt': 'SPITTER',
  'spitter bolt with timer': 'SPITTER_TIMER',
  'burst of air': 'AIR_BULLET',
  'magic arrow': 'ARROW',
  'magic bolt': 'BULLET',
  'magic bolt with trigger': 'BULLET_TRIGGER',
  'magic bolt with timer': 'BULLET_TIMER',
  'energy sphere': 'SLOW_BULLET',
  'energy sphere with timer': 'SLOW_BULLET_TIMER',
  'bouncing burst': 'RUBBER_BALL',
  'bubble spark': 'BOUNCY_ORB',
  'bubble spark with trigger': 'BOUNCY_ORB_TIMER',
  'triplicate bolt': 'BUCKSHOT',
  'chainsaw': 'CHAINSAW',
  'luminous drill': 'LUMINOUS_DRILL',
  'luminous drill with timer': 'LUMINOUS_DRILL_TIMER',
  'digging bolt': 'DIGGER',
  'digging blast': 'POWERDIGGER',
  'nuke': 'NUKE',
  'giga nuke': 'NUKE_GIGA',
  'orbit nukes': 'ORBIT_NUKES',
  'all nukes': 'ALL_NUKES',
  'exploding deer': 'EXPLODING_DEER',
  'megalaser': 'MEGALASER',
  'phasing arc': 'PHASING_ARC',
  'line arc': 'LINE_ARC',
  'swapper projectile': 'SWAPPER_PROJECTILE',
  'giga disc projectile': 'DISC_BULLET_BIG',
  'omega sawblade': 'DISC_BULLET_BIGGER',
  'black hole': 'BLACK_HOLE',
  'giga black hole': 'BLACK_HOLE_BIG',
  'omega black hole': 'BLACK_HOLE_GIGA',
  'pollen': 'POLLEN',
  'firebolt': 'FIREBOMB',
  'acid ball': 'ACIDSHOT',
  'magic missile': 'ROCKET',
  'large magic missile': 'ROCKET_TIER_2',
  'giant magic missile': 'ROCKET_TIER_3',
  'death cross': 'DEATH_CROSS',
  'giga death cross': 'DEATH_CROSS_BIG',
  'lightning bolt': 'LIGHTNING',
  'music note': 'KANTELE_A',
  'double spell': 'BURST_2',
  'triple spell': 'BURST_3',
  'quadruple spell': 'BURST_4',
  'octuple spell': 'BURST_8',
  'myriad spell': 'BURST_X',
  'double scatter spell': 'SCATTER_2',
  'triple scatter spell': 'SCATTER_3',
  'quadruple scatter spell': 'SCATTER_4',
  'formation - behind your back': 'I_SHAPE',
  'formation - bifurcated': 'Y_SHAPE',
  'formation - trifurcated': 'T_SHAPE',
  'formation - pentagon': 'PENTAGRAM_SHAPE',
  'formation - hexagon': 'CIRCLE_SHAPE',
  'add mana': 'MANA_REDUCE',
  'reduce recharge time': 'RECHARGE',
  'damage plus': 'DAMAGE',
  'heavy shot': 'HEAVY_SHOT',
  'light shot': 'LIGHT_SHOT',
  'speed up': 'SPEED',
  'accelerating shot': 'ACCELERATING_SHOT',
  'homing': 'HOMING',
  'short-range homing': 'HOMING_SHORT',
  'piercing shot': 'PIERCING_SHOT',
  'drilling shot': 'CLIPPING_SHOT',
  'bloodlust': 'BLOODLUST',
  'critical plus': 'CRITICAL_HIT',
  'spells to power': 'SPELLS_TO_POWER',
  'gold to power': 'GOLD_TO_POWER',
  'blood magic': 'BLOOD_MAGIC',
  'increase lifetime': 'LIFETIME',
  'reduce lifetime': 'LIFETIME_DOWN',
  'nolla': 'NOLLA',
  'ping-pong path': 'PINGPONG_PATH',
  'spiral arc': 'SPIRALING_SHOT',
  'orbit larpa': 'ORBIT_SHOT',
  'larpa explosion': 'LARPA_CHAOS_2',
  'add trigger': 'ADD_TRIGGER',
  'add timer': 'ADD_TIMER',
  'add expiration trigger': 'ADD_DEATH_TRIGGER',
  'alpha': 'ALPHA',
  'beta': 'BETA',
  'gamma': 'GAMMA',
  'delta': 'DELTA',
  'mu': 'MU',
  'phi': 'PHI',
  'sigma': 'SIGMA',
  'tau': 'TAU',
  'omega': 'OMEGA',
  'zeta': 'ZETA',
  'divide by 2': 'DIVIDE_2',
  'divide by 3': 'DIVIDE_3',
  'divide by 4': 'DIVIDE_4',
  'divide by 10': 'DIVIDE_10',
  'spell duplication': 'DUPLICATE',
  'wand refresh': 'RESET',
  'requirement - enemies': 'IF_ENEMY',
  'requirement - projectile': 'IF_PROJECTILE',
  'requirement - low health': 'IF_HP',
  'requirement - every other': 'IF_HALF',
  'requirement - otherwise': 'IF_ELSE',
  'requirement - endpoint': 'IF_END',
  'circle of vigour': 'REGENERATION_FIELD',
  'healing bolt': 'HEAL_BULLET',
  'teleport bolt': 'TELEPORT_PROJECTILE',
  'small teleport bolt': 'TELEPORT_PROJECTILE_SHORT',
  'return': 'TELEPORT_PROJECTILE_STATIC',
};

const BUILTIN_ZH_LABELS: Record<string, string> = {
  LIGHT_BULLET: '火花弹',
  LIGHT_BULLET_TRIGGER: '火花弹（触发）',
  LIGHT_BULLET_TRIGGER_2: '火花弹（双重触发）',
  LIGHT_BULLET_TIMER: '火花弹（定时）',
  SPITTER: '分裂弹',
  SPITTER_TIMER: '分裂弹（定时）',
  AIR_BULLET: '气爆',
  ARROW: '魔法箭',
  BULLET: '魔法弹',
  BULLET_TRIGGER: '魔法弹（触发）',
  BULLET_TIMER: '魔法弹（定时）',
  RUBBER_BALL: '弹跳爆发',
  BOUNCY_ORB: '泡泡火花',
  BUCKSHOT: '三联弹',
  CHAINSAW: '链锯',
  LUMINOUS_DRILL: '光明穿凿',
  LUMINOUS_DRILL_TIMER: '光明穿凿（定时）',
  DIGGER: '挖掘弹',
  POWERDIGGER: '挖掘爆破',
  BLACK_HOLE: '黑洞',
  BLACK_HOLE_GIGA: '欧米茄黑洞',
  NUKE: '核弹',
  NUKE_GIGA: '巨型核弹',
  ACIDSHOT: '强酸球',
  POLLEN: '花粉',
  BURST_2: '双重施法',
  BURST_3: '三重施法',
  BURST_4: '四重施法',
  BURST_8: '八重施法',
  BURST_X: '万象施法',
  SCATTER_2: '双重散射',
  SCATTER_3: '三重散射',
  SCATTER_4: '四重散射',
  MANA_REDUCE: '追加法力',
  RECHARGE: '减少充能时间',
  DAMAGE: '伤害增强',
  HEAVY_SHOT: '沉重一击',
  LIGHT_SHOT: '轻盈一击',
  SPEED: '加速',
  HOMING: '追踪',
  PIERCING_SHOT: '穿透射击',
  CRITICAL_HIT: '暴击增强',
  BLOODLUST: '嗜血',
  NOLLA: '归零',
  PINGPONG_PATH: '乒乓轨迹',
  LIFETIME: '延长存在时间',
  LIFETIME_DOWN: '缩短存在时间',
  ADD_TRIGGER: '追加触发',
  ADD_TIMER: '追加定时',
  ADD_DEATH_TRIGGER: '追加失效触发',
  ALPHA: '阿尔法',
  BETA: '贝塔',
  GAMMA: '伽马',
  DELTA: '德尔塔',
  MU: '缪',
  PHI: '斐',
  SIGMA: '西格玛',
  TAU: '陶',
  OMEGA: '欧米茄',
  ZETA: '泽塔',
  DIVIDE_2: '一分为二',
  DIVIDE_3: '一分为三',
  DIVIDE_4: '一分为四',
  DIVIDE_10: '一分为十',
  DUPLICATE: '法术复制',
  RESET: '法杖刷新',
  IF_ENEMY: '条件：敌人',
  IF_PROJECTILE: '条件：投射物',
  IF_HP: '条件：低生命值',
  IF_HALF: '条件：每隔一次',
  IF_ELSE: '条件：否则',
  IF_END: '条件：终点',
  SPELLS_TO_POWER: '法术聚能',
  GOLD_TO_POWER: '点金之力',
  BLOOD_MAGIC: '鲜血魔法',
  REGENERATION_FIELD: '活力之环',
  HEAL_BULLET: '治疗弹',
  TELEPORT_PROJECTILE: '传送弹',
  TELEPORT_PROJECTILE_SHORT: '小型传送弹',
};

export function prettifyActionId(actionId: string): string {
  return actionId
    .toLowerCase()
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

/**
 * Parses an RFC-4180 CSV line/document into rows of fields.
 */
export function parseCsvRows(content: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (inQuotes) {
      if (ch === '"') {
        if (content[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r') {
      if (content[i + 1] === '\n') {
        i++;
      }
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows;
}

export class TranslationStore {
  private readonly entries = new Map<string, TranslationEntry>();
  private readonly nameToActionId = new Map<string, string>();
  public readonly csvLoaded: boolean;

  constructor(noitaDir?: string) {
    // Seed built-in aliases first so common Wiki names always resolve
    for (const [alias, id] of Object.entries(BUILTIN_NAME_ALIASES)) {
      this.nameToActionId.set(this.normalizeLookup(alias), id);
      this.nameToActionId.set(this.normalizeLookup(id), id);
    }
    for (const [id, zhName] of Object.entries(BUILTIN_ZH_LABELS)) {
      this.nameToActionId.set(this.normalizeLookup(zhName), id);
    }

    let loaded = false;
    if (noitaDir) {
      const csvPath = path.join(noitaDir, 'data', 'translations', 'common.csv');
      try {
        if (fs.existsSync(csvPath)) {
          const raw = fs.readFileSync(csvPath, 'utf8');
          this.loadCsv(raw);
          loaded = true;
        }
      } catch {
        // Gracefully degrade when Noita symlink is outside sandbox or unreadable
        loaded = false;
      }
    }
    this.csvLoaded = loaded;
  }

  private normalizeLookup(value: string): string {
    return value
      .trim()
      .toLowerCase()
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ');
  }

  private loadCsv(raw: string): void {
    const rows = parseCsvRows(raw);
    if (rows.length === 0) return;

    const header = rows[0].map((h) => h.trim().toLowerCase());
    const enCol = header.indexOf('en');
    const zhCol = header.indexOf('zh-cn') >= 0 ? header.indexOf('zh-cn') : header.indexOf('zh_cn');
    if (enCol < 0) return;

    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const key = row[0]?.trim();
      if (!key) continue;
      const en = (row[enCol] ?? '').trim();
      const zhCn = zhCol >= 0 ? (row[zhCol] ?? '').trim() : '';
      this.entries.set(key, { en, zhCn });
    }
  }

  public registerCatalog(spells: Pick<SpellDefinition, 'id' | 'nameKey' | 'nameEn' | 'nameZh'>[]): void {
    for (const spell of spells) {
      this.nameToActionId.set(this.normalizeLookup(spell.id), spell.id);
      if (spell.nameEn) {
        this.nameToActionId.set(this.normalizeLookup(spell.nameEn), spell.id);
      }
      if (spell.nameZh) {
        this.nameToActionId.set(this.normalizeLookup(spell.nameZh), spell.id);
      }
      if (spell.nameKey?.startsWith('$')) {
        const key = spell.nameKey.slice(1);
        const entry = this.entries.get(key);
        if (entry?.en) {
          this.nameToActionId.set(this.normalizeLookup(entry.en), spell.id);
        }
        if (entry?.zhCn) {
          this.nameToActionId.set(this.normalizeLookup(entry.zhCn), spell.id);
        }
      }
    }
  }

  public get(keyOrRaw: string, locale: Locale): string {
    if (!keyOrRaw) return '';
    if (!keyOrRaw.startsWith('$')) return keyOrRaw;
    const key = keyOrRaw.slice(1);
    const entry = this.entries.get(key);
    if (entry) {
      if (locale === 'zh-cn' && entry.zhCn) return entry.zhCn;
      if (entry.en) return entry.en;
    }
    return key;
  }

  public resolveSpellName(actionId: string, nameKey: string, locale: Locale): string {
    if (nameKey?.startsWith('$')) {
      const key = nameKey.slice(1);
      const entry = this.entries.get(key);
      if (entry) {
        if (locale === 'zh-cn' && entry.zhCn) return entry.zhCn;
        if (entry.en) return entry.en;
      }
    } else if (nameKey) {
      return nameKey;
    }

    const modSpell = getRegisteredModSpell(actionId);
    if (modSpell) {
      if (locale === 'zh-cn' && modSpell.nameZh) return modSpell.nameZh;
      if (modSpell.name) return modSpell.name;
    }

    if (locale === 'zh-cn' && BUILTIN_ZH_LABELS[actionId]) {
      return BUILTIN_ZH_LABELS[actionId];
    }

    // Reverse lookup in built-in English aliases
    for (const [alias, id] of Object.entries(BUILTIN_NAME_ALIASES)) {
      if (id === actionId) {
        return alias
          .split(' ')
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(' ');
      }
    }

    return prettifyActionId(actionId);
  }

  public resolveSpellIdByName(nameOrId: string): string {
    const trimmed = nameOrId.trim();
    if (!trimmed) return trimmed;
    const upper = trimmed.toUpperCase().replace(/\s+/g, '_');
    const normalized = this.normalizeLookup(trimmed);
    const direct =
      this.nameToActionId.get(normalized) ??
      this.nameToActionId.get(this.normalizeLookup(upper));
    if (direct) return direct;

    // Fallback for reversed two-word Wiki names (e.g. "Giga Nuke" -> "nuke giga" -> NUKE_GIGA)
    const parts = normalized.split(' ').filter(Boolean);
    if (parts.length === 2) {
      const reversed = `${parts[1]} ${parts[0]}`;
      const revHit = this.nameToActionId.get(reversed);
      if (revHit) return revHit;
    }

    // Fallback for dynamically registered mod spells & aliases
    for (const modSpell of getRegisteredModSpells()) {
      if (
        this.normalizeLookup(modSpell.id) === normalized ||
        (modSpell.name && this.normalizeLookup(modSpell.name) === normalized) ||
        (modSpell.nameZh && this.normalizeLookup(modSpell.nameZh) === normalized) ||
        (modSpell.aliases?.some((a) => this.normalizeLookup(a) === normalized) ?? false)
      ) {
        return modSpell.id;
      }
    }

    return upper;
  }
}
