import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
  const modDirs = (options?.modDirs ?? []).map((dir) => path.resolve(dir));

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
    const candidateMod = path.resolve(modDir, normalized);
    if (candidateMod.startsWith(modDir) && fs.existsSync(candidateMod) && fs.statSync(candidateMod).isFile()) {
      return candidateMod;
    }
    if (normalized.startsWith('data/')) {
      const stripped = normalized.slice('data/'.length);
      const candidateOverride = path.resolve(modDir, stripped);
      if (
        candidateOverride.startsWith(modDir) &&
        fs.existsSync(candidateOverride) &&
        fs.statSync(candidateOverride).isFile()
      ) {
        return candidateOverride;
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
