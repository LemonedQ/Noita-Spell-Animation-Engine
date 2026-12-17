import {
  normalizeUnlimitedSpellsMode,
  type EnvConfig,
  type ModConfig,
  type SimulationMode,
  type SimulationOptions,
  type SpellSlot,
  type UnlimitedSpellsMode,
  type WandConfig,
} from '../types/index.js';
import { createDefaultWandConfig } from '../sim/simulator.js';
import { TranslationStore } from '../assets/translations.js';

export interface WetParseResult {
  wand: WandConfig;
  env: EnvConfig;
  mods?: ModConfig;
  sim: SimulationOptions;
}

function parseBoolArg(raw: string | undefined): boolean {
  if (raw === undefined) return true;
  const low = raw.toLowerCase();
  if (low === 'false' || low === '0' || low === 'no' || low === 'off') return false;
  return true;
}

function parseSpellToken(token: string, translations?: TranslationStore): SpellSlot {
  const colonIdx = token.lastIndexOf(':');
  let rawName = token;
  let usesRemaining: number | undefined;

  if (colonIdx > 0) {
    const maybeUses = Number(token.slice(colonIdx + 1));
    if (Number.isFinite(maybeUses)) {
      rawName = token.slice(0, colonIdx);
      usesRemaining = Math.floor(maybeUses);
    }
  }

  const id = translations ? translations.resolveSpellIdByName(rawName) : rawName.trim().toUpperCase();
  return usesRemaining !== undefined ? { id, usesRemaining } : { id };
}

/**
 * Parses wand_eval_tree-style CLI arguments into WandConfig, EnvConfig, ModConfig, and SimulationOptions.
 * Supported flags:
 *   -sc, --spells-per-cast <n>
 *   -u, --unlimited-spells [bool]
 *   -d, --drained [bool]            (sets maximizeUses = false, i.e. 0 uses)
 *   -e, --every-other [bool]        (sets initial GUN_ACTION_IF_HALF_STATUS)
 *   -m, --mana <n>
 *   -mc, --mana-charge <n>
 *   -cd, --cast-delay <frames>
 *   -rt, --reload-time <frames>
 *   -sp, --spread <deg>
 *   -sh, --shuffle [bool]
 *   -ac, --always-cast <SPELL_ID[,SPELL_ID]>
 *   -n, --casts <n>
 *   -ncd, --next-cast-delay <frames>
 *   --seed <n>
 *   --mod <lua-file>
 *   --max-steps <n>
 *   --mode <bounded|streaming>
 */
export function parseWetCliArgs(
  argv: string[],
  translations?: TranslationStore,
): WetParseResult {
  let actionsPerRound = 1;
  let shuffleDeckWhenEmpty = false;
  let reloadTime = 20;
  let castDelay = 10;
  let manaMax = 200;
  let manaChargeSpeed = 100;
  let spreadDegrees = 0;
  let unlimitedSpells: UnlimitedSpellsMode = 'normal';
  let maximizeUses: boolean | null = null;
  let everyOtherState = false;
  let nextCastDelay: number | undefined;
  let maxCasts: number | undefined;
  let randomSeed: number | undefined;
  let maxSteps: number | undefined;
  let mode: SimulationMode | undefined;
  const alwaysCasts: SpellSlot[] = [];
  const spells: SpellSlot[] = [];
  const luaAppendFiles: string[] = [];

  const readVal = (idx: number, flag: string): string => {
    if (idx + 1 >= argv.length) {
      throw new Error(`Missing value for flag ${flag}`);
    }
    return argv[idx + 1];
  };

  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (!tok.startsWith('-')) {
      spells.push(parseSpellToken(tok, translations));
      continue;
    }

    const eqIdx = tok.indexOf('=');
    const flag = eqIdx > 0 ? tok.slice(0, eqIdx) : tok;
    const inlineVal = eqIdx > 0 ? tok.slice(eqIdx + 1) : undefined;

    switch (flag) {
      case '-sc':
      case '--spells-per-cast': {
        const v = inlineVal ?? readVal(i++, flag);
        actionsPerRound = Math.max(1, Number(v));
        break;
      }
      case '-u':
      case '--unlimited-spells': {
        if (inlineVal !== undefined) {
          unlimitedSpells = normalizeUnlimitedSpellsMode(inlineVal);
        } else if (
          i + 1 < argv.length &&
          /^(none|normal|all|true_unlimited|full|perk|true|false|yes|no|on|off|0|1|2)$/i.test(
            argv[i + 1],
          )
        ) {
          unlimitedSpells = normalizeUnlimitedSpellsMode(argv[++i]);
        } else {
          unlimitedSpells = 'normal';
        }
        break;
      }
      case '-d':
      case '--drained': {
        let drained = true;
        if (inlineVal !== undefined) {
          drained = parseBoolArg(inlineVal);
        } else if (i + 1 < argv.length && /^(true|false|0|1)$/i.test(argv[i + 1])) {
          drained = parseBoolArg(argv[++i]);
        }
        maximizeUses = drained ? false : true;
        break;
      }
      case '-e':
      case '--every-other': {
        if (inlineVal !== undefined) {
          everyOtherState = parseBoolArg(inlineVal);
        } else if (i + 1 < argv.length && /^(true|false|0|1)$/i.test(argv[i + 1])) {
          everyOtherState = parseBoolArg(argv[++i]);
        } else {
          everyOtherState = true;
        }
        break;
      }
      case '-sh':
      case '--shuffle': {
        if (inlineVal !== undefined) {
          shuffleDeckWhenEmpty = parseBoolArg(inlineVal);
        } else if (i + 1 < argv.length && /^(true|false|0|1)$/i.test(argv[i + 1])) {
          shuffleDeckWhenEmpty = parseBoolArg(argv[++i]);
        } else {
          shuffleDeckWhenEmpty = true;
        }
        break;
      }
      case '-m':
      case '--mana': {
        manaMax = Number(inlineVal ?? readVal(i++, flag));
        break;
      }
      case '-mc':
      case '--mana-charge': {
        manaChargeSpeed = Number(inlineVal ?? readVal(i++, flag));
        break;
      }
      case '-cd':
      case '--cast-delay': {
        castDelay = Number(inlineVal ?? readVal(i++, flag));
        break;
      }
      case '-rt':
      case '--reload-time': {
        reloadTime = Number(inlineVal ?? readVal(i++, flag));
        break;
      }
      case '-sp':
      case '--spread': {
        spreadDegrees = Number(inlineVal ?? readVal(i++, flag));
        break;
      }
      case '-ac':
      case '--always-cast': {
        const raw = inlineVal ?? readVal(i++, flag);
        for (const part of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
          alwaysCasts.push({ ...parseSpellToken(part, translations), isAlwaysCast: true });
        }
        break;
      }
      case '-n':
      case '--casts': {
        maxCasts = Math.max(1, Number(inlineVal ?? readVal(i++, flag)));
        break;
      }
      case '-ncd':
      case '--next-cast-delay': {
        nextCastDelay = Math.max(0, Math.floor(Number(inlineVal ?? readVal(i++, flag)) || 0));
        break;
      }
      case '--seed': {
        randomSeed = Number(inlineVal ?? readVal(i++, flag));
        break;
      }
      case '--mod': {
        luaAppendFiles.push(inlineVal ?? readVal(i++, flag));
        break;
      }
      case '--max-steps': {
        maxSteps = Math.max(1, Number(inlineVal ?? readVal(i++, flag)));
        break;
      }
      case '--mode': {
        const m = (inlineVal ?? readVal(i++, flag)).toLowerCase();
        if (m !== 'bounded' && m !== 'streaming') {
          throw new Error(`Invalid simulation mode "${m}"; expected "bounded" or "streaming".`);
        }
        mode = m;
        break;
      }
      default:
        throw new Error(`Unknown wand_eval_tree flag: ${flag}`);
    }
  }

  const wand = createDefaultWandConfig({
    actionsPerRound,
    shuffleDeckWhenEmpty,
    reloadTime,
    castDelay,
    manaMax,
    manaChargeSpeed,
    capacity: Math.max(1, spells.length),
    spreadDegrees,
    spells,
    alwaysCasts,
  });

  const env: EnvConfig = {
    unlimitedSpells,
    maximizeUses,
    everyOtherState,
    nextCastDelay,
    randomSeed,
  };

  const mods: ModConfig | undefined =
    luaAppendFiles.length > 0 ? { luaAppendFiles } : undefined;

  const sim: SimulationOptions = {
    mode,
    maxSteps,
    maxCasts,
    mods,
  };

  return { wand, env, mods, sim };
}
