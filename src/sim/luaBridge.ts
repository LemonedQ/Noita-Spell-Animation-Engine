import fs from 'node:fs';
import path from 'node:path';
import { LuaFactory, type LuaEngine } from 'wasmoon';
import { resolveAssetPaths, resolveVirtualPath, type AssetPaths } from '../assets/paths.js';
import { resolveEffectiveModConfig } from '../mods/index.js';
import type { ModConfig } from '../types/index.js';

export interface LuaRuntime {
  engine: LuaEngine;
  paths: AssetPaths;
  dispose(): void;
}

/**
 * Normalizes Lua arrays returned by wasmoon (empty Lua tables `{}` come back as `{}` rather than `[]`).
 */
export function toJsArray<T>(val: unknown): T[] {
  if (Array.isArray(val)) return val as T[];
  if (val && typeof val === 'object') {
    const entries = Object.entries(val as Record<string, unknown>);
    if (entries.length === 0) return [];
    const numeric: Array<[number, T]> = [];
    for (const [k, v] of entries) {
      const idx = Number(k);
      if (!Number.isInteger(idx) || idx < 1) {
        return [];
      }
      numeric.push([idx, v as T]);
    }
    numeric.sort((a, b) => a[0] - b[0]);
    return numeric.map(([, v]) => v);
  }
  return [];
}

export async function createNoitaLuaRuntime(options?: {
  dataDir?: string;
  noitaDir?: string;
  mods?: ModConfig;
}): Promise<LuaRuntime> {
  const effectiveMods = resolveEffectiveModConfig(options?.mods);
  const paths = resolveAssetPaths({
    dataDir: options?.dataDir,
    noitaDir: options?.noitaDir,
    modDirs: effectiveMods.modDirs,
  });

  const factory = new LuaFactory();
  const engine = await factory.createEngine();

  engine.global.set('__mae_read_file', (virtualPath: string): string | null => {
    const resolved = resolveVirtualPath(virtualPath, paths);
    if (!resolved) return null;
    return fs.readFileSync(resolved, 'utf8');
  });

  const compatCode = fs.readFileSync(path.join(paths.luaDir, 'compat_shim.lua'), 'utf8');
  const fakeEngineCode = fs.readFileSync(path.join(paths.luaDir, 'fake_engine.lua'), 'utf8');
  const tracerCode = fs.readFileSync(path.join(paths.luaDir, 'tracer.lua'), 'utf8');

  await engine.doString(compatCode);
  await engine.doString(fakeEngineCode);
  await engine.doString(tracerCode);

  if (effectiveMods.luaAppendFiles && effectiveMods.luaAppendFiles.length > 0) {
    const registerCustomOrRun = engine.global.get('dofile') as (p: string) => void;
    for (const file of effectiveMods.luaAppendFiles) {
      const norm = file.replace(/\\/g, '/');
      if (fs.existsSync(norm)) {
        const code = fs.readFileSync(norm, 'utf8');
        await engine.doString(code);
      } else {
        registerCustomOrRun(norm);
      }
    }
    const refreshActions = engine.global.get('__mae_refresh_actions') as () => void;
    refreshActions();
  }

  if (effectiveMods.customSpells && effectiveMods.customSpells.length > 0) {
    const registerSpell = engine.global.get('__mae_register_custom_spell') as (def: unknown) => void;
    for (const custom of effectiveMods.customSpells) {
      registerSpell(custom);
    }
  }

  return {
    engine,
    paths,
    dispose() {
      engine.global.close();
    },
  };
}
