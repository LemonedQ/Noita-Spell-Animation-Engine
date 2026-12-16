import fs from 'node:fs';
import { SpellType, type MaeImageSource, type SpriteLoader } from '../types/index.js';
import { resolveVirtualPath, type AssetPaths } from './paths.js';

export function getBackgroundSpritePath(type: SpellType): string {
  switch (type) {
    case SpellType.PROJECTILE:
      return 'data/ui_gfx/inventory/item_bg_projectile.png';
    case SpellType.STATIC_PROJECTILE:
      return 'data/ui_gfx/inventory/item_bg_static_projectile.png';
    case SpellType.MODIFIER:
      return 'data/ui_gfx/inventory/item_bg_modifier.png';
    case SpellType.DRAW_MANY:
      return 'data/ui_gfx/inventory/item_bg_draw_many.png';
    case SpellType.MATERIAL:
      return 'data/ui_gfx/inventory/item_bg_material.png';
    case SpellType.OTHER:
      return 'data/ui_gfx/inventory/item_bg_other.png';
    case SpellType.UTILITY:
      return 'data/ui_gfx/inventory/item_bg_utility.png';
    case SpellType.PASSIVE:
      return 'data/ui_gfx/inventory/item_bg_passive.png';
    default:
      return 'data/ui_gfx/inventory/item_bg_other.png';
  }
}

export function getSpellTypeAccentColor(type: SpellType): string {
  switch (type) {
    case SpellType.PROJECTILE:
      return '#f6ad55';
    case SpellType.STATIC_PROJECTILE:
      return '#ed8936';
    case SpellType.MODIFIER:
      return '#63b3ed';
    case SpellType.DRAW_MANY:
      return '#68d391';
    case SpellType.MATERIAL:
      return '#b794f4';
    case SpellType.OTHER:
      return '#fbd38d';
    case SpellType.UTILITY:
      return '#4fd1c5';
    case SpellType.PASSIVE:
      return '#f687b3';
    default:
      return '#a0aec0';
  }
}

export class SpriteRegistry implements SpriteLoader {
  private readonly cache = new Map<string, MaeImageSource | null>();
  private readonly pending = new Map<string, Promise<MaeImageSource | null>>();

  constructor(
    private readonly decoder?: (virtualPath: string) => Promise<MaeImageSource | null>,
  ) {}

  public async load(virtualPath: string): Promise<MaeImageSource | null> {
    if (!virtualPath) return null;
    if (this.cache.has(virtualPath)) {
      return this.cache.get(virtualPath) ?? null;
    }
    const existing = this.pending.get(virtualPath);
    if (existing) return existing;

    const promise = (async () => {
      if (!this.decoder) {
        this.cache.set(virtualPath, null);
        return null;
      }
      try {
        const img = await this.decoder(virtualPath);
        this.cache.set(virtualPath, img);
        return img;
      } catch {
        this.cache.set(virtualPath, null);
        return null;
      } finally {
        this.pending.delete(virtualPath);
      }
    })();

    this.pending.set(virtualPath, promise);
    return promise;
  }

  public getSync(virtualPath: string): MaeImageSource | null {
    return this.cache.get(virtualPath) ?? null;
  }

  public setSync(virtualPath: string, image: MaeImageSource | null): void {
    this.cache.set(virtualPath, image);
  }
}

export function readSpriteBufferSync(
  virtualPath: string,
  paths: Pick<AssetPaths, 'dataDir' | 'modDirs'>,
): Buffer | null {
  const resolved = resolveVirtualPath(virtualPath, paths);
  if (!resolved) return null;
  return fs.readFileSync(resolved);
}
