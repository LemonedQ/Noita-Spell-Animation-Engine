import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRegisteredModDirs } from '../mods/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Root directory of the NoitaMAE package (NoitaMAE/). */
export function getPackageRoot(): string {
  // Works both from src/assets/ (dev/tsx) and dist/assets/ (compiled)
  return path.resolve(__dirname, '..', '..');
}

/** Root directory of the parent workspace (containing NoitaMAE, Noita_beta_data, Noita, etc.). */
export function getWorkspaceRoot(): string {
  return path.resolve(getPackageRoot(), '..');
}

export interface AssetPaths {
  packageRoot: string;
  luaDir: string;
  dataDir: string;
  noitaDir: string;
  modDirs: string[];
}

export function resolveAssetPaths(options?: {
  dataDir?: string;
  noitaDir?: string;
  modDirs?: string[];
}): AssetPaths {
  const packageRoot = getPackageRoot();
  const workspaceRoot = getWorkspaceRoot();

  const dataDir = path.resolve(
    options?.dataDir ?? process.env.NOITA_DATA_DIR ?? path.join(workspaceRoot, 'Noita_beta_data'),
  );
  const noitaDir = path.resolve(
    options?.noitaDir ?? process.env.NOITA_DIR ?? path.join(workspaceRoot, 'Noita'),
  );
  const luaDir = path.join(packageRoot, 'lua');
  const modDirSet = new Set<string>();
  for (const dir of options?.modDirs ?? []) {
    modDirSet.add(path.resolve(dir));
  }
  for (const dir of getRegisteredModDirs()) {
    modDirSet.add(path.resolve(dir));
  }
  const builtinModsDir = path.join(packageRoot, 'mods');
  if (fs.existsSync(builtinModsDir) && fs.statSync(builtinModsDir).isDirectory()) {
    modDirSet.add(builtinModsDir);
  }
  const modDirs = Array.from(modDirSet);

  return {
    packageRoot,
    luaDir,
    dataDir,
    noitaDir,
    modDirs,
  };
}

/**
 * Resolves a Noita virtual path (e.g. "data/scripts/gun/gun.lua" or "mods/foo/bar.lua")
 * strictly for read-only access against Noita_beta_data or configured mod directories.
 */
export function resolveVirtualPath(
  virtualPath: string,
  paths: Pick<AssetPaths, 'dataDir' | 'modDirs'>,
): string | null {
  const normalized = virtualPath.replace(/\\/g, '/').replace(/^\/+/, '');

  // Check mod directories first if path does not start with data/ or if mod overrides data/
  for (const modDir of paths.modDirs) {
    const candidates: string[] = [path.resolve(modDir, normalized)];
    if (normalized.startsWith('data/')) {
      candidates.push(path.resolve(modDir, normalized.slice('data/'.length)));
    }
    if (normalized.startsWith('mods/')) {
      candidates.push(path.resolve(modDir, normalized.slice('mods/'.length)));
      const modPrefix = `mods/${path.basename(modDir)}/`;
      if (normalized.startsWith(modPrefix)) {
        candidates.push(path.resolve(modDir, normalized.slice(modPrefix.length)));
      }
    }
    for (const candidate of candidates) {
      if (candidate.startsWith(modDir) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
  }

  if (normalized.startsWith('data/')) {
    const rel = normalized.slice('data/'.length);
    const candidate = path.resolve(paths.dataDir, rel);
    if (candidate.startsWith(paths.dataDir) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  } else {
    const candidate = path.resolve(paths.dataDir, normalized);
    if (candidate.startsWith(paths.dataDir) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }

  // Fallback: direct relative path if inside modDirs
  if (path.isAbsolute(virtualPath) && fs.existsSync(virtualPath) && fs.statSync(virtualPath).isFile()) {
    return virtualPath;
  }

  return null;
}
