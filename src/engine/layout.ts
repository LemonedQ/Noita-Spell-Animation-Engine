import type { LayoutRect, ModuleId, ModuleLayoutOverride } from '../types/index.js';

function parseMetric(val: number | string | undefined, total: number, fallback: number): number {
  if (val === undefined) return fallback;
  if (typeof val === 'number') return val;
  const trimmed = val.trim();
  if (trimmed.endsWith('%')) {
    const pct = Number(trimmed.slice(0, -1));
    if (Number.isFinite(pct)) return (pct / 100) * total;
  }
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : fallback;
}

/**
 * Automatically computes responsive layout rects for 1..5 active modules,
 * applying any per-module manual coordinate/size overrides afterwards.
 */
export function computeModuleLayouts(
  width: number,
  height: number,
  visibleModules: ModuleId[],
  overrides?: Partial<Record<ModuleId, ModuleLayoutOverride>>,
): Partial<Record<ModuleId, LayoutRect>> {
  const result: Partial<Record<ModuleId, LayoutRect>> = {};
  if (visibleModules.length === 0) return result;

  const pad = Math.max(12, Math.round(Math.min(width, height) * 0.02));
  const gap = Math.max(10, Math.round(Math.min(width, height) * 0.015));
  const topHeaderH = 38;
  const safeX = pad;
  const safeY = pad + topHeaderH;
  const safeW = Math.max(100, width - pad * 2);
  const safeH = Math.max(100, height - pad * 2 - topHeaderH);

  const count = visibleModules.length;

  const assignRect = (id: ModuleId, rect: LayoutRect) => {
    const ov = overrides?.[id];
    if (!ov) {
      result[id] = rect;
      return;
    }
    result[id] = {
      x: parseMetric(ov.x, width, rect.x),
      y: parseMetric(ov.y, height, rect.y),
      width: parseMetric(ov.width, width, rect.width),
      height: parseMetric(ov.height, height, rect.height),
    };
  };

  if (count === 1) {
    assignRect(visibleModules[0], { x: safeX, y: safeY, width: safeW, height: safeH });
    return result;
  }

  const hasEvalStackPair =
    visibleModules.includes('evalTree') && visibleModules.includes('evalStack');

  if (count === 2) {
    const hasDeck = visibleModules.includes('deckFlow');
    const hasTree = visibleModules.includes('evalTree');
    if (hasEvalStackPair) {
      const stackW = Math.max(104, Math.min(148, Math.round(safeW * 0.14)));
      const treeW = safeW - stackW - gap;
      assignRect('evalTree', { x: safeX, y: safeY, width: treeW, height: safeH });
      assignRect('evalStack', { x: safeX + treeW + gap, y: safeY, width: stackW, height: safeH });
    } else if (hasDeck && !hasTree) {
      const topH = Math.round(safeH * 0.44);
      assignRect(visibleModules[0], { x: safeX, y: safeY, width: safeW, height: topH });
      assignRect(visibleModules[1], {
        x: safeX,
        y: safeY + topH + gap,
        width: safeW,
        height: safeH - topH - gap,
      });
    } else {
      const leftW = Math.round(safeW * 0.5);
      assignRect(visibleModules[0], { x: safeX, y: safeY, width: leftW, height: safeH });
      assignRect(visibleModules[1], {
        x: safeX + leftW + gap,
        y: safeY,
        width: safeW - leftW - gap,
        height: safeH,
      });
    }
    return result;
  }

  if (count === 3) {
    if (hasEvalStackPair) {
      const stackW = Math.max(96, Math.min(136, Math.round(safeW * 0.1)));
      const other = visibleModules.find((m) => m !== 'evalTree' && m !== 'evalStack')!;
      if (other === 'deckFlow') {
        const topH = Math.round(safeH * 0.36);
        const botY = safeY + topH + gap;
        const botH = safeH - topH - gap;
        const treeW = safeW - stackW - gap;
        assignRect('deckFlow', { x: safeX, y: safeY, width: safeW, height: topH });
        assignRect('evalTree', { x: safeX, y: botY, width: treeW, height: botH });
        assignRect('evalStack', { x: safeX + treeW + gap, y: botY, width: stackW, height: botH });
      } else {
        const availW = safeW - stackW - gap * 2;
        const treeW = Math.round(availW * 0.52);
        const rightW = availW - treeW;
        assignRect('evalTree', { x: safeX, y: safeY, width: treeW, height: safeH });
        assignRect('evalStack', { x: safeX + treeW + gap, y: safeY, width: stackW, height: safeH });
        assignRect(other, { x: safeX + treeW + gap + stackW + gap, y: safeY, width: rightW, height: safeH });
      }
      return result;
    }

    const leftW = Math.round(safeW * 0.52);
    const rightW = safeW - leftW - gap;
    const topRightH = Math.round((safeH - gap) * 0.52);
    assignRect(visibleModules[0], { x: safeX, y: safeY, width: leftW, height: safeH });
    assignRect(visibleModules[1], { x: safeX + leftW + gap, y: safeY, width: rightW, height: topRightH });
    assignRect(visibleModules[2], {
      x: safeX + leftW + gap,
      y: safeY + topRightH + gap,
      width: rightW,
      height: safeH - topRightH - gap,
    });
    return result;
  }

  // 4 or more modules: structured dashboard layout prioritizing semantic roles if present
  const envVisible = visibleModules.includes('envParams');
  const envBarH = envVisible ? 44 : 0;
  const mainY = envVisible ? safeY + envBarH + gap : safeY;
  const mainH = envVisible ? safeH - envBarH - gap : safeH;

  if (envVisible) {
    assignRect('envParams', { x: safeX, y: safeY, width: safeW, height: envBarH });
  }

  const remaining: ModuleId[] = visibleModules.filter((m) => m !== 'envParams');

  // Dedicated 3-column bottom band [evalTree | evalStack | rightStack] under deckFlow when evalStack + evalTree are active
  if (hasEvalStackPair && remaining.length >= 4) {
    const hasDeck = remaining.includes('deckFlow');
    const stackW = Math.max(92, Math.min(114, Math.round(safeW * 0.058)));
    const rightMods = remaining.filter(
      (m) => m !== 'deckFlow' && m !== 'evalTree' && m !== 'evalStack',
    );

    const bandY = hasDeck ? mainY + Math.round(mainH * 0.34) + gap : mainY;
    const bandH = hasDeck ? mainH - Math.round(mainH * 0.34) - gap : mainH;

    if (hasDeck) {
      assignRect('deckFlow', {
        x: safeX,
        y: mainY,
        width: safeW,
        height: Math.round(mainH * 0.34),
      });
    }

    const availW = safeW - stackW - gap * 2;
    const leftW = Math.round(availW * 0.42);
    const rightW = Math.max(100, availW - leftW);
    const rightX = safeX + leftW + gap + stackW + gap;

    assignRect('evalTree', { x: safeX, y: bandY, width: leftW, height: bandH });
    assignRect('evalStack', { x: safeX + leftW + gap, y: bandY, width: stackW, height: bandH });

    if (rightMods.length === 1) {
      assignRect(rightMods[0], { x: rightX, y: bandY, width: rightW, height: bandH });
    } else if (rightMods.length >= 2) {
      const rightTopH = Math.round((bandH - gap) * 0.54);
      const rightBotH = bandH - rightTopH - gap;
      const orderedRight: ModuleId[] = [
        ...(['castState', 'projectiles'] as const).filter((m) => rightMods.includes(m)),
        ...rightMods.filter((m) => m !== 'castState' && m !== 'projectiles'),
      ];
      assignRect(orderedRight[0], { x: rightX, y: bandY, width: rightW, height: rightTopH });
      assignRect(orderedRight[1], {
        x: rightX,
        y: bandY + rightTopH + gap,
        width: rightW,
        height: rightBotH,
      });
    }
    return result;
  }

  if (remaining.length === 3) {
    if (hasEvalStackPair) {
      const stackW = Math.max(96, Math.min(132, Math.round(safeW * 0.09)));
      const other = remaining.find((m) => m !== 'evalTree' && m !== 'evalStack')!;
      if (other === 'deckFlow') {
        const topH = Math.round(mainH * 0.36);
        const botH = mainH - topH - gap;
        const treeW = safeW - stackW - gap;
        assignRect('deckFlow', { x: safeX, y: mainY, width: safeW, height: topH });
        assignRect('evalTree', { x: safeX, y: mainY + topH + gap, width: treeW, height: botH });
        assignRect('evalStack', { x: safeX + treeW + gap, y: mainY + topH + gap, width: stackW, height: botH });
      } else {
        const availW = safeW - stackW - gap * 2;
        const treeW = Math.round(availW * 0.48);
        assignRect('evalTree', { x: safeX, y: mainY, width: treeW, height: mainH });
        assignRect('evalStack', { x: safeX + treeW + gap, y: mainY, width: stackW, height: mainH });
        assignRect(other, {
          x: safeX + treeW + gap + stackW + gap,
          y: mainY,
          width: availW - treeW,
          height: mainH,
        });
      }
      return result;
    }

    const topH = Math.round(mainH * 0.36);
    const botH = mainH - topH - gap;
    const leftW = Math.round(safeW * 0.54);
    assignRect(remaining[0], { x: safeX, y: mainY, width: safeW, height: topH });
    assignRect(remaining[1], { x: safeX, y: mainY + topH + gap, width: leftW, height: botH });
    assignRect(remaining[2], {
      x: safeX + leftW + gap,
      y: mainY + topH + gap,
      width: safeW - leftW - gap,
      height: botH,
    });
    return result;
  }

  // 4 main modules: DeckFlow across top (34%), EvalTree bottom-left (46%), CastState + Projectiles stacked bottom-right
  const topH = Math.round(mainH * 0.34);
  const botY = mainY + topH + gap;
  const botH = mainH - topH - gap;
  const leftW = Math.round(safeW * 0.46);
  const rightW = safeW - leftW - gap;
  const rightTopH = Math.round((botH - gap) * 0.54);
  const rightBotH = botH - rightTopH - gap;

  const slotRects: LayoutRect[] = [
    { x: safeX, y: mainY, width: safeW, height: topH },
    { x: safeX, y: botY, width: leftW, height: botH },
    { x: safeX + leftW + gap, y: botY, width: rightW, height: rightTopH },
    { x: safeX + leftW + gap, y: botY + rightTopH + gap, width: rightW, height: rightBotH },
  ];

  // Prefer canonical slot ordering when standard module IDs are active
  const preferredOrder: ModuleId[] = ['deckFlow', 'evalTree', 'castState', 'projectiles'];
  const ordered: ModuleId[] = [
    ...preferredOrder.filter((m) => remaining.includes(m)),
    ...remaining.filter((m) => !preferredOrder.includes(m)),
  ];

  for (let i = 0; i < ordered.length; i++) {
    assignRect(ordered[i], slotRects[i] ?? slotRects[slotRects.length - 1]);
  }

  return result;
}
