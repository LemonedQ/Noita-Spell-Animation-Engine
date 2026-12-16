import fs from 'node:fs';
import { resolveVirtualPath, type AssetPaths } from './paths.js';

export const NOLLA_FALLBACK_SPRITE = 'data/ui_gfx/gun_actions/nolla.png';
export const CONFUSION_FALLBACK_SPRITE = 'data/ui_gfx/status_indicators/confusion.png';

export interface SpriteRectAnimation {
  name: string;
  posX: number;
  posY: number;
  frameWidth: number;
  frameHeight: number;
  frameCount: number;
  framesPerRow: number;
  shrinkByOnePixel: boolean;
  nextAnimation?: string;
}

export interface ProjectileIconInfo {
  entityPath: string;
  cacheKey: string;
  isProjectile: boolean;
  spritePath: string;
  animations?: SpriteRectAnimation[];
  defaultAnimation?: string;
  preferredAnimation?: string;
  colorTint?: { r: number; g: number; b: number };
}

export function getProjectileIconCacheKey(entityVirtualPath: string): string {
  const normalized = entityVirtualPath.replace(/\\/g, '/').replace(/^\/+/, '');
  return `proj:${normalized}`;
}

function readXmlText(
  virtualPath: string,
  paths: Pick<AssetPaths, 'dataDir' | 'modDirs'>,
): string | null {
  const resolved = resolveVirtualPath(virtualPath, paths);
  if (!resolved) return null;
  try {
    return fs.readFileSync(resolved, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  } catch {
    return null;
  }
}

function getAttr(tagBody: string, attrName: string): string | undefined {
  const re = new RegExp(`(?:^|\\s)${attrName}\\s*=\\s*"([^"]*)"`, 'i');
  const m = tagBody.match(re);
  return m ? m[1] : undefined;
}

interface ParsedEntityInspection {
  exists: boolean;
  isProjectile: boolean;
  enabledSprite?: { imageFile: string; rectAnimation?: string };
  anySprite?: { imageFile: string; rectAnimation?: string };
  physicsImage?: string;
}

function inspectEntityXml(
  virtualPath: string,
  paths: Pick<AssetPaths, 'dataDir' | 'modDirs'>,
  depth = 0,
): ParsedEntityInspection {
  if (depth > 5) {
    return { exists: false, isProjectile: false };
  }
  const clean = readXmlText(virtualPath, paths);
  if (!clean) {
    return { exists: false, isProjectile: false };
  }

  let isProjectile = /<ProjectileComponent\b/i.test(clean);
  if (!isProjectile) {
    const entityTag = clean.match(/<Entity\b([^>]*)>/i);
    if (entityTag) {
      const tagsRaw = getAttr(entityTag[1], 'tags') ?? '';
      const tagTokens = tagsRaw
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (tagTokens.includes('projectile') || tagTokens.includes('projectile_player')) {
        isProjectile = true;
      }
    }
  }
  const normalized = virtualPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!isProjectile && normalized.includes('entities/projectiles/')) {
    isProjectile = true;
  }

  let enabledSprite: { imageFile: string; rectAnimation?: string } | undefined;
  let anySprite: { imageFile: string; rectAnimation?: string } | undefined;
  let physicsImage: string | undefined;

  for (const m of clean.matchAll(/<SpriteComponent\b([\s\S]*?)>/gi)) {
    const body = m[1];
    const imageFile = getAttr(body, 'image_file')?.trim();
    if (!imageFile || /(?:^|\/)dummy\.(?:xml|png)$/i.test(imageFile)) continue;
    const rectAnimation = getAttr(body, 'rect_animation')?.trim() || undefined;
    const enabled = getAttr(body, '_enabled')?.trim();
    if (!anySprite) {
      anySprite = { imageFile, rectAnimation };
    }
    if (enabled !== '0' && !enabledSprite) {
      enabledSprite = { imageFile, rectAnimation };
    }
  }

  for (const m of clean.matchAll(/<PhysicsImageShapeComponent\b([\s\S]*?)>/gi)) {
    const imageFile = getAttr(m[1], 'image_file')?.trim();
    if (imageFile) {
      physicsImage = imageFile;
      break;
    }
  }

  for (const m of clean.matchAll(/<Base\b([^>]*)>/gi)) {
    const baseFile = getAttr(m[1], 'file')?.trim();
    if (!baseFile) continue;
    const baseInfo = inspectEntityXml(baseFile, paths, depth + 1);
    if (baseInfo.isProjectile) isProjectile = true;
    if (!enabledSprite && baseInfo.enabledSprite) enabledSprite = baseInfo.enabledSprite;
    if (!anySprite && baseInfo.anySprite) anySprite = baseInfo.anySprite;
    if (!physicsImage && baseInfo.physicsImage) physicsImage = baseInfo.physicsImage;
  }

  return {
    exists: true,
    isProjectile,
    enabledSprite,
    anySprite,
    physicsImage,
  };
}

function parseSpriteXml(
  spriteXmlPath: string,
  paths: Pick<AssetPaths, 'dataDir' | 'modDirs'>,
  preferredAnimation?: string,
): Omit<ProjectileIconInfo, 'entityPath' | 'cacheKey' | 'isProjectile'> | null {
  const clean = readXmlText(spriteXmlPath, paths);
  if (!clean) return null;

  const spriteMatch = clean.match(/<Sprite\b([^>]*)>/i);
  if (!spriteMatch) return null;
  const spriteAttrs = spriteMatch[1];
  const filename = getAttr(spriteAttrs, 'filename')?.trim();
  if (!filename || !resolveVirtualPath(filename, paths)) return null;

  const defaultAnimation = getAttr(spriteAttrs, 'default_animation')?.trim() || undefined;
  const cr = Number(getAttr(spriteAttrs, 'color_r') ?? '1');
  const cg = Number(getAttr(spriteAttrs, 'color_g') ?? '1');
  const cb = Number(getAttr(spriteAttrs, 'color_b') ?? '1');
  const colorTint =
    Number.isFinite(cr) &&
    Number.isFinite(cg) &&
    Number.isFinite(cb) &&
    (Math.abs(cr - 1) > 0.01 || Math.abs(cg - 1) > 0.01 || Math.abs(cb - 1) > 0.01)
      ? {
          r: Math.max(0, Math.min(1, cr)),
          g: Math.max(0, Math.min(1, cg)),
          b: Math.max(0, Math.min(1, cb)),
        }
      : undefined;

  const animations: SpriteRectAnimation[] = [];
  for (const m of clean.matchAll(/<RectAnimation\b([\s\S]*?)>/gi)) {
    const attrs = m[1];
    const fw = Number(getAttr(attrs, 'frame_width') ?? 0);
    const fh = Number(getAttr(attrs, 'frame_height') ?? 0);
    if (!Number.isFinite(fw) || !Number.isFinite(fh) || fw <= 0 || fh <= 0) continue;
    const frameCount = Math.max(1, Number(getAttr(attrs, 'frame_count') ?? 1) || 1);
    const framesPerRow = Math.max(1, Number(getAttr(attrs, 'frames_per_row') ?? frameCount) || frameCount);
    animations.push({
      name: getAttr(attrs, 'name')?.trim() ?? 'default',
      posX: Number(getAttr(attrs, 'pos_x') ?? 0) || 0,
      posY: Number(getAttr(attrs, 'pos_y') ?? 0) || 0,
      frameWidth: fw,
      frameHeight: fh,
      frameCount,
      framesPerRow,
      shrinkByOnePixel: getAttr(attrs, 'shrink_by_one_pixel') === '1',
      nextAnimation: getAttr(attrs, 'next_animation')?.trim() || undefined,
    });
  }

  return {
    spritePath: filename,
    animations: animations.length > 0 ? animations : undefined,
    defaultAnimation,
    preferredAnimation,
    colorTint,
  };
}

/**
 * Inspects a Noita spawned entity XML (recursing into `<Base>` ancestors) to extract
 * its projectile sprite image or fall back to `nolla.png` (projectile without sprite)
 * or `confusion.png` (non-projectile entity).
 */
export function resolveProjectileIconInfo(
  entityVirtualPath: string,
  paths: Pick<AssetPaths, 'dataDir' | 'modDirs'>,
): ProjectileIconInfo {
  const cacheKey = getProjectileIconCacheKey(entityVirtualPath);
  const inspected = inspectEntityXml(entityVirtualPath, paths);

  if (!inspected.exists || !inspected.isProjectile) {
    return {
      entityPath: entityVirtualPath,
      cacheKey,
      isProjectile: false,
      spritePath: CONFUSION_FALLBACK_SPRITE,
    };
  }

  const chosenSprite = inspected.enabledSprite ?? inspected.anySprite;
  if (chosenSprite) {
    const fileLower = chosenSprite.imageFile.toLowerCase();
    if (fileLower.endsWith('.xml')) {
      const parsed = parseSpriteXml(chosenSprite.imageFile, paths, chosenSprite.rectAnimation);
      if (parsed) {
        return {
          entityPath: entityVirtualPath,
          cacheKey,
          isProjectile: true,
          ...parsed,
        };
      }
    } else if (resolveVirtualPath(chosenSprite.imageFile, paths)) {
      return {
        entityPath: entityVirtualPath,
        cacheKey,
        isProjectile: true,
        spritePath: chosenSprite.imageFile,
      };
    }
  }

  if (inspected.physicsImage && resolveVirtualPath(inspected.physicsImage, paths)) {
    return {
      entityPath: entityVirtualPath,
      cacheKey,
      isProjectile: true,
      spritePath: inspected.physicsImage,
    };
  }

  return {
    entityPath: entityVirtualPath,
    cacheKey,
    isProjectile: true,
    spritePath: NOLLA_FALLBACK_SPRITE,
  };
}
