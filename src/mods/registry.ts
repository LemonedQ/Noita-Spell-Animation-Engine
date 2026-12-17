import type { CustomSpellDef, ModConfig, ModSpellPack } from '../types/index.js';

const registeredSpells = new Map<string, CustomSpellDef>();
const registeredPacks = new Map<string, ModSpellPack>();

function normalizeSpellDef(spell: CustomSpellDef): CustomSpellDef {
  return {
    ...spell,
    aliases: spell.aliases ? [...spell.aliases] : undefined,
    relatedProjectiles: spell.relatedProjectiles ? [...spell.relatedProjectiles] : undefined,
  };
}

/**
 * Registers or updates a programmatic mod spell in the global NoitaMAE registry.
 */
export function registerModSpell(spell: CustomSpellDef): void {
  registeredSpells.set(spell.id, normalizeSpellDef(spell));
}

/**
 * Registers multiple programmatic mod spells in order.
 */
export function registerModSpells(spells: CustomSpellDef[]): void {
  for (const spell of spells) {
    registerModSpell(spell);
  }
}

/**
 * Registers a mod pack (metadata, optional asset dir / append files, and tagged custom spells).
 */
export function registerModPack(pack: ModSpellPack): void {
  const normalizedSpells = (pack.spells ?? []).map((spell) =>
    normalizeSpellDef({
      ...spell,
      modId: spell.modId ?? pack.modId,
      sourceUrl: spell.sourceUrl ?? pack.sourceUrl,
    }),
  );
  registeredPacks.set(pack.modId, {
    ...pack,
    luaAppendFiles: pack.luaAppendFiles ? [...pack.luaAppendFiles] : undefined,
    spells: normalizedSpells,
  });
  for (const spell of normalizedSpells) {
    registeredSpells.set(spell.id, spell);
  }
}

/**
 * Removes a registered mod spell by action ID.
 */
export function unregisterModSpell(id: string): boolean {
  return registeredSpells.delete(id);
}

/**
 * Looks up a registered mod spell by action ID.
 */
export function getRegisteredModSpell(id: string): CustomSpellDef | undefined {
  return registeredSpells.get(id);
}

/**
 * Returns all currently registered mod spells.
 */
export function getRegisteredModSpells(): CustomSpellDef[] {
  return Array.from(registeredSpells.values());
}

/**
 * Returns all currently registered mod packs.
 */
export function getRegisteredModPacks(): ModSpellPack[] {
  return Array.from(registeredPacks.values());
}

/**
 * Collects unique asset directories declared across registered mod packs.
 */
export function getRegisteredModDirs(): string[] {
  const dirs = new Set<string>();
  for (const pack of registeredPacks.values()) {
    if (pack.modDir) {
      dirs.add(pack.modDir);
    }
  }
  return Array.from(dirs);
}

/**
 * Merges registered mod packs/spells with explicit per-call ModConfig unless
 * `explicitMods.includeRegisteredMods === false`. Explicit values win on conflict.
 */
export function resolveEffectiveModConfig(explicitMods?: ModConfig): ModConfig {
  if (explicitMods?.includeRegisteredMods === false) {
    return {
      includeRegisteredMods: false,
      luaAppendFiles: explicitMods.luaAppendFiles ? [...explicitMods.luaAppendFiles] : undefined,
      modDirs: explicitMods.modDirs ? [...explicitMods.modDirs] : undefined,
      customSpells: explicitMods.customSpells ? [...explicitMods.customSpells] : undefined,
    };
  }

  const modDirSet = new Set<string>();
  const luaAppendSet = new Set<string>();
  const mergedSpells = new Map<string, CustomSpellDef>();

  for (const pack of registeredPacks.values()) {
    if (pack.modDir) modDirSet.add(pack.modDir);
    for (const f of pack.luaAppendFiles ?? []) {
      luaAppendSet.add(f);
    }
  }
  for (const spell of registeredSpells.values()) {
    mergedSpells.set(spell.id, spell);
  }

  for (const d of explicitMods?.modDirs ?? []) {
    modDirSet.add(d);
  }
  for (const f of explicitMods?.luaAppendFiles ?? []) {
    luaAppendSet.add(f);
  }
  for (const spell of explicitMods?.customSpells ?? []) {
    mergedSpells.set(spell.id, normalizeSpellDef(spell));
  }

  return {
    includeRegisteredMods: true,
    modDirs: Array.from(modDirSet),
    luaAppendFiles: Array.from(luaAppendSet),
    customSpells: Array.from(mergedSpells.values()),
  };
}
