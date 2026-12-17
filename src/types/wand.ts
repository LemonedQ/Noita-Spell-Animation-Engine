export interface SpellSlot {
  id: string;
  usesRemaining?: number;
  isAlwaysCast?: boolean;
}

export interface WandConfig {
  /** Number of spells drawn per cast (actions_per_round). */
  actionsPerRound: number;
  /** Whether the deck is shuffled when reloaded. */
  shuffleDeckWhenEmpty: boolean;
  /** Base reload time in frames (60 frames = 1 second). */
  reloadTime: number;
  /** Base cast delay (fire_rate_wait) in frames (60 frames = 1 second). */
  castDelay: number;
  /** Maximum mana capacity. */
  manaMax: number;
  /** Mana recharge speed per second. */
  manaChargeSpeed: number;
  /** Wand capacity (number of regular slots). */
  capacity: number;
  /** Base spread in degrees. */
  spreadDegrees: number;
  /** Base projectile speed multiplier. */
  speedMultiplier: number;
  /** Regular spell slots on the wand. */
  spells: SpellSlot[];
  /** Permanently attached always-cast spells. */
  alwaysCasts?: SpellSlot[];
}

export type UnlimitedSpellsMode = 'none' | 'normal' | 'all';

export function normalizeUnlimitedSpellsMode(
  raw?: UnlimitedSpellsMode | boolean | string,
): UnlimitedSpellsMode {
  if (raw === undefined || raw === null) return 'normal';
  if (raw === false) return 'none';
  if (raw === true) return 'normal';
  const low = String(raw).trim().toLowerCase();
  if (low === 'none' || low === 'false' || low === '0' || low === 'no' || low === 'off') {
    return 'none';
  }
  if (low === 'all' || low === 'true_unlimited' || low === 'full' || low === '2') {
    return 'all';
  }
  if (low === 'normal' || low === 'true' || low === '1' || low === 'yes' || low === 'on' || low === 'perk') {
    return 'normal';
  }
  return 'normal';
}

export interface EnvConfig {
  /** Unlimited Spells mode: 'none' | 'normal' (default; never_unlimited stays finite) | 'all' (true unlimited). */
  unlimitedSpells?: UnlimitedSpellsMode | boolean;
  /** true = maximize uses, false = zero uses (0), null/undefined = use per-slot usesRemaining. */
  maximizeUses?: boolean | null;
  /** Initial state for GUN_ACTION_IF_HALF_STATUS ("every other" toggle). */
  everyOtherState?: boolean;
  /** Number of nearby enemies (homing_target tag). */
  nEnemies?: number;
  /** Number of nearby projectiles (projectile tag). */
  nProjectiles?: number;
  /** Number of nearby Giga/Omega black holes (black_hole_giga tag). */
  nOmegaBlackHoles?: number;
  /** Player gold amount (WalletComponent.money). */
  money?: number;
  /** Player HP (Noita internal scale: 1.0 = 25 HP; default 4 = 100 HP). */
  hp?: number;
  /** Player max HP (Noita internal scale: 1.0 = 25 HP; default 4 = 100 HP). */
  maxHp?: number;
  /** Number of Stainless Armour perks. */
  nStainless?: number;
  /** Whether Ambrosia stain protection is active. */
  ambrosia?: boolean;
  /** Per-damage-type multipliers on player DamageModelComponent. */
  damageMultipliers?: Record<string, number>;
  /** Action IDs placed on secondary wands for Zeta queries. */
  zetaOptions?: string[];
  /** Current game frame number (GameGetFrameNum). */
  frameNumber?: number;
  /** Extra wait frames after Cast Delay & Recharge finish before the next cast (default 0). */
  nextCastDelay?: number;
  /** Optional explicit random seed override for deterministic shuffle. */
  randomSeed?: number;
}

export interface CustomSpellDef {
  id: string;
  modId?: string;
  name?: string;
  nameZh?: string;
  aliases?: string[];
  description?: string;
  type: number;
  mana?: number;
  maxUses?: number;
  neverUnlimited?: boolean;
  recursive?: boolean;
  iterationLimit?: number;
  sprite?: string;
  sourceUrl?: string;
  relatedProjectiles?: string[];
  /** Lua function body or function(...) ... end code string executed for this spell. */
  luaActionCode?: string;
}

export interface ModSpellPack {
  modId: string;
  name?: string;
  sourceUrl?: string;
  modDir?: string;
  luaAppendFiles?: string[];
  spells?: CustomSpellDef[];
}

export interface ModConfig {
  /** Whether built-in and programmatically registered mod packs/spells are included (default true). */
  includeRegisteredMods?: boolean;
  /** Extra Lua files to append via ModLuaFileAppend or execute after gun.lua loads. */
  luaAppendFiles?: string[];
  /** Additional asset root directories for mod sprites and scripts. */
  modDirs?: string[];
  /** Inline custom virtual spell definitions. */
  customSpells?: CustomSpellDef[];
}

export type SimulationMode = 'bounded' | 'streaming';

export interface SimulationOptions {
  /** Mode A: 'bounded' (default) | Mode B: 'streaming' */
  mode?: SimulationMode;
  /** Default bounded step limit or Mode B export delta cap (default 1000). */
  maxSteps?: number;
  /** Engine hard ceiling for maxSteps (default 10000). */
  hardMaxSteps?: number;
  /** Maximum cast cycles to simulate before stopping (default 26). */
  maxCasts?: number;
  /** Stop once the wand finishes a full deck reload cycle (default true). Set false to continue up to maxCasts / maxSteps. */
  stopOnReload?: boolean;
  /** Mode B sliding window size in steps (default 2000). */
  historyWindowSize?: number;
  /** Mode B sparse checkpoint interval in steps (default 100). */
  checkpointInterval?: number;
  /** Override path to Noita_beta_data (read-only). */
  dataDir?: string;
  /** Override path to Noita installation symlink (read-only). */
  noitaDir?: string;
  /** Optional mod configuration. */
  mods?: ModConfig;
  /** @internal Coalesce consecutive spell-driven pure skips (default true). */
  coalesceSpellSkips?: boolean;
}
