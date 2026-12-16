import { applyEasing, lerp } from '../engine/easing.js';
import type {
  CastStateSnapshot,
  ExtraEntityEntry,
  LayoutRect,
  MaeCanvasContext,
  RenderConfig,
  StepFrameSample,
} from '../types/index.js';
import {
  drawModulePanel,
  drawSharpRect,
  getFont,
  getMonoFont,
  localizeLabel,
  resolveTheme,
} from './drawUtils.js';

function getOrderedExtraEntities(cs: CastStateSnapshot | null): ExtraEntityEntry[] {
  if (!cs) return [];
  if (cs.extra_entities_list && cs.extra_entities_list.length > 0) {
    return cs.extra_entities_list;
  }
  return Object.entries(cs.extra_entities ?? {})
    .filter(([, count]) => Number(count) > 0)
    .map(([id, count]) => ({ id, count: Number(count) }));
}

function computeExtraScroll(
  entries: ExtraEntityEntry[],
  focusId: string | undefined,
  viewportH: number,
  rowH: number,
): number {
  const maxScroll = Math.max(0, entries.length * rowH - viewportH);
  if (maxScroll === 0 || entries.length === 0) return 0;

  let focusIdx = entries.length - 1;
  if (focusId) {
    const found = entries.findIndex((e) => e.id === focusId);
    if (found >= 0) focusIdx = found;
  }
  const target = focusIdx * rowH + rowH / 2 - viewportH / 2;
  return Math.max(0, Math.min(target, maxScroll));
}

function truncateTextToWidth(
  ctx: MaeCanvasContext,
  text: string,
  maxWidth: number,
): string {
  if (maxWidth <= 0) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = '...';
  const ellW = ctx.measureText(ellipsis).width;
  if (ellW >= maxWidth) {
    return ctx.measureText(ellipsis).width <= maxWidth ? ellipsis : '';
  }
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = text.slice(0, mid) + ellipsis;
    if (ctx.measureText(candidate).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return text.slice(0, lo) + ellipsis;
}

function buildScopeStats(
  cs: CastStateSnapshot,
  locale: RenderConfig['locale'],
): Array<[string, string]> {
  const rows: Array<[string, string]> = [
    [
      localizeLabel(locale, '施法延迟', 'Cast Delay'),
      `${cs.fire_rate_wait}f (${(cs.fire_rate_wait / 60).toFixed(2)}s)`,
    ],
    [localizeLabel(locale, '散射', 'Spread'), `${cs.spread_degrees.toFixed(1)}°`],
    [localizeLabel(locale, '速度倍率', 'Speed'), `${cs.speed_multiplier.toFixed(2)}x`],
  ];

  const pushNum = (val: number, zh: string, en: string, fmt?: (v: number) => string) => {
    if (Math.abs(val) > 1e-4) {
      rows.push([localizeLabel(locale, zh, en), fmt ? fmt(val) : val.toFixed(2)]);
    }
  };

  pushNum(cs.damage_projectile_add, '投射物+', 'Proj Dmg+');
  pushNum(cs.damage_explosion_add, '爆炸+', 'Expl Dmg+');
  pushNum(cs.damage_fire_add, '火焰+', 'Fire Dmg+');
  pushNum(cs.damage_electricity_add, '雷电+', 'Elec Dmg+');
  pushNum(cs.damage_ice_add, '冰冻+', 'Ice Dmg+');
  pushNum(cs.damage_slice_add, '切割+', 'Slice Dmg+');
  pushNum(cs.damage_melee_add, '近战+', 'Melee Dmg+');
  pushNum(cs.damage_drill_add, '挖掘+', 'Drill Dmg+');
  pushNum(cs.damage_healing_add, '治疗+', 'Heal Dmg+');
  pushNum(cs.damage_curse_add, '诅咒+', 'Curse Dmg+');
  pushNum(cs.damage_critical_chance, '暴击率+', 'Crit+', (v) => `${v}%`);
  pushNum(cs.damage_critical_multiplier, '暴击倍率+', 'Crit Mult', (v) => `${v.toFixed(2)}x`);
  pushNum(cs.bounces, '弹跳+', 'Bounces+', (v) => String(v));
  pushNum(cs.lifetime_add, '存在时间+', 'Lifetime', (v) => `${v > 0 ? '+' : ''}${v}f`);
  pushNum(cs.explosion_radius, '爆炸半径+', 'Expl Rad', (v) => v.toFixed(1));
  pushNum(cs.gravity, '重力+', 'Gravity', (v) => String(Math.round(v)));
  pushNum(cs.recoil, '后坐力+', 'Recoil', (v) => v.toFixed(1));
  pushNum(cs.light, '光照+', 'Light', (v) => v.toFixed(1));

  if (Math.abs(cs.child_speed_multiplier - 1) > 1e-4) {
    rows.push([
      localizeLabel(locale, '子投射物速', 'Child Spd'),
      `${cs.child_speed_multiplier.toFixed(2)}x`,
    ]);
  }
  if (cs.friendly_fire) {
    rows.push([localizeLabel(locale, '友伤', 'Friendly'), 'ON']);
  }
  if (cs.material) {
    rows.push([localizeLabel(locale, '材质', 'Material'), cs.material]);
  }
  if (cs.trail_material) {
    rows.push([localizeLabel(locale, '轨迹材质', 'Trail'), cs.trail_material]);
  }

  return rows;
}

function getShotAccent(shotType: string, config: RenderConfig): string {
  const theme = resolveTheme(config);
  if (shotType === 'timer') return theme.accentTimer;
  if (shotType === 'death_trigger') return theme.accentDeathTrigger;
  if (shotType === 'trigger') return theme.accentTrigger;
  return theme.accentDraw;
}

function getShotBadgeText(cs: CastStateSnapshot, locale: RenderConfig['locale']): string | null {
  if (cs.shot_type === 'timer') {
    return locale === 'zh-cn' ? `定时${cs.timer}f` : `TMR ${cs.timer}f`;
  }
  if (cs.shot_type === 'death_trigger') {
    return locale === 'zh-cn' ? '失效' : 'DTH';
  }
  if (cs.shot_type === 'trigger') {
    return locale === 'zh-cn' ? '触发' : 'TRG';
  }
  return null;
}

function renderScopeColumn(
  ctx: MaeCanvasContext,
  colRect: LayoutRect,
  kind: 'root' | 'current',
  castNumber: number,
  blockIndex: number,
  cs: CastStateSnapshot | null,
  preCs: CastStateSnapshot | null,
  isActiveScope: boolean,
  t: number,
  config: RenderConfig,
): void {
  const theme = resolveTheme(config);
  const headerH = 22;
  const accent =
    kind === 'root'
      ? theme.accentDraw
      : getShotAccent(cs?.shot_type ?? 'root', config);

  ctx.save();
  ctx.beginPath();
  ctx.rect(colRect.x, colRect.y, colRect.width, colRect.height);
  ctx.clip();

  // Flat column body (no extra interior border lines)
  drawSharpRect(ctx, colRect.x, colRect.y, colRect.width, colRect.height);
  ctx.fillStyle = '#0f1626';
  ctx.fill();

  // Scope header strip
  ctx.fillStyle = isActiveScope ? 'rgba(30, 41, 59, 0.98)' : '#141d30';
  ctx.fillRect(Math.round(colRect.x), Math.round(colRect.y), Math.round(colRect.width), headerH);

  // Subtle top indicator tint on active scope header
  if (isActiveScope) {
    ctx.fillStyle = accent;
    ctx.fillRect(Math.round(colRect.x), Math.round(colRect.y), Math.round(colRect.width), 2);
  }

  let hx = colRect.x + 8;
  const hy = colRect.y + headerH / 2 + 0.5;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  if (kind === 'root') {
    const label = localizeLabel(config.locale, '根施法', 'ROOT');
    ctx.fillStyle = theme.accentDraw;
    ctx.font = getFont(11, config, 'bold');
    ctx.fillText(label, hx, hy);
    hx += ctx.measureText(label).width + 5;

    ctx.fillStyle = theme.accentAlwaysCast;
    ctx.font = getMonoFont(11, config, 'bold');
    ctx.fillText(`@${castNumber}`, hx, hy);
  } else {
    const label = localizeLabel(config.locale, '当前', 'Current');
    ctx.fillStyle = theme.textPrimary;
    ctx.font = getFont(11, config, 'bold');
    ctx.fillText(`${label} (`, hx, hy);
    hx += ctx.measureText(`${label} (`).width;

    const blockTag = `#${blockIndex}`;
    ctx.fillStyle = '#fdba74';
    ctx.font = getMonoFont(11, config, 'bold');
    ctx.fillText(blockTag, hx, hy);
    hx += ctx.measureText(blockTag).width;

    ctx.fillStyle = theme.textPrimary;
    ctx.font = getFont(11, config, 'bold');
    ctx.fillText(')', hx, hy);

    if (cs) {
      const badge = getShotBadgeText(cs, config.locale);
      if (badge) {
        ctx.font = getMonoFont(10, config, 'bold');
        const bw = Math.max(26, ctx.measureText(badge).width + 8);
        const bx = colRect.x + colRect.width - bw - 6;
        drawSharpRect(ctx, bx, colRect.y + 3, bw, headerH - 6);
        ctx.fillStyle = '#1e293b';
        ctx.fill();
        ctx.fillStyle = accent;
        ctx.textAlign = 'center';
        ctx.fillText(badge, bx + bw / 2, hy);
      }
    }
  }

  const contentX = colRect.x + 8;
  const contentY = colRect.y + headerH + 6;
  const contentW = Math.max(40, colRect.width - 16);
  const contentH = Math.max(40, colRect.height - headerH - 12);

  if (!cs) {
    ctx.restore();
    return;
  }

  // Upper zone: compact 2-column modifier & state stats
  const statsH = Math.max(46, Math.floor(contentH * 0.52));
  const stats = buildScopeStats(cs, config.locale);
  const statCols = contentW >= 200 ? 2 : 1;
  const statColW = Math.floor(contentW / statCols);
  const statRowH = 17;

  ctx.save();
  ctx.beginPath();
  ctx.rect(contentX, contentY, contentW, statsH);
  ctx.clip();

  for (let i = 0; i < stats.length; i++) {
    const col = i % statCols;
    const row = Math.floor(i / statCols);
    const rx = contentX + col * statColW;
    const ry = contentY + row * statRowH;
    if (ry + statRowH > contentY + statsH) break;

    const rightEdge = col < statCols - 1 ? rx + statColW - 10 : rx + statColW;
    ctx.fillStyle = theme.textMuted;
    ctx.font = getFont(11, config);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(stats[i][0], rx, ry);

    ctx.fillStyle = theme.textPrimary;
    ctx.font = getMonoFont(11, config, 'bold');
    ctx.textAlign = 'right';
    ctx.fillText(stats[i][1], rightEdge, ry);
  }
  ctx.restore();

  // Lower zone: recessed scrolling c.extra_entities list
  const extraY = contentY + statsH + 4;
  const extraH = Math.max(34, contentY + contentH - extraY);
  const extraEntries = getOrderedExtraEntities(cs);
  const preExtraEntries = getOrderedExtraEntities(preCs);

  drawSharpRect(ctx, contentX, extraY, contentW, extraH);
  ctx.fillStyle = '#090e1a';
  ctx.fill();

  const extraLabelH = 16;
  ctx.fillStyle = theme.textMuted;
  ctx.font = getFont(10, config, 'bold');
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    localizeLabel(config.locale, '额外实体 (extra_entities)', 'Extra Entities'),
    contentX + 6,
    extraY + extraLabelH / 2,
  );

  if (extraEntries.length > 0) {
    ctx.fillStyle = '#64748b';
    ctx.font = getMonoFont(10, config);
    ctx.textAlign = 'right';
    ctx.fillText(String(extraEntries.length), contentX + contentW - 6, extraY + extraLabelH / 2);
  }

  const listY = extraY + extraLabelH;
  const listH = Math.max(16, extraH - extraLabelH - 2);
  const extraRowH = 16;

  ctx.save();
  ctx.beginPath();
  ctx.rect(contentX, listY, contentW, listH);
  ctx.clip();

  if (extraEntries.length > 0) {
    const preScroll = computeExtraScroll(
      preExtraEntries,
      preCs?.last_extra_entity,
      listH,
      extraRowH,
    );
    const postScroll = computeExtraScroll(
      extraEntries,
      cs.last_extra_entity,
      listH,
      extraRowH,
    );
    const scrollY = lerp(preScroll, postScroll, t);

    for (let i = 0; i < extraEntries.length; i++) {
      const entry = extraEntries[i];
      const ry = listY + i * extraRowH - scrollY;
      if (ry + extraRowH < listY || ry > listY + listH) continue;

      const midY = ry + extraRowH / 2;
      if (isActiveScope && cs.last_extra_entity && entry.id === cs.last_extra_entity) {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
        ctx.fillRect(Math.round(contentX + 2), Math.round(ry + 1), Math.round(contentW - 4), extraRowH - 2);
      }

      const countText = `× ${entry.count}`;
      ctx.font = getMonoFont(11, config, 'bold');
      const countW = Math.ceil(ctx.measureText(countText).width);
      ctx.fillStyle = theme.accentDivide;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(countText, contentX + contentW - 6, midY);

      ctx.font = getMonoFont(11, config);
      const maxIdW = Math.max(0, contentW - 12 - countW - 8);
      const displayId = truncateTextToWidth(ctx, entry.id, maxIdW);
      ctx.fillStyle = '#e2e8f0';
      ctx.textAlign = 'left';
      ctx.fillText(displayId, contentX + 6, midY);
    }
  }
  ctx.restore();

  ctx.restore();
}

export function renderCastStateModule(
  ctx: MaeCanvasContext,
  rect: LayoutRect,
  sample: StepFrameSample,
  config: RenderConfig,
): void {
  const title = localizeLabel(config.locale, '施法状态与数值面板', 'Cast State & Stats');
  const inner = drawModulePanel(ctx, rect, title, config, '#fb923c');
  const theme = resolveTheme(config);
  const state = sample.postState;

  ctx.save();
  ctx.beginPath();
  ctx.rect(inner.x, inner.y, inner.width, inner.height);
  ctx.clip();

  // Top strip: shortened MANA progress bar + Recharge readout on the same row
  const manaRejectActive =
    !sample.completed &&
    sample.progress < 1 &&
    sample.activeOps.some((op) => op.type === 'reject_card' && op.payload.reason === 'mana');
  const manaFlashOn = manaRejectActive && Math.floor(sample.progress * 6) % 2 === 0;

  const t = sample.completed ? 1 : applyEasing(sample.progress, sample.easing);
  const preMana = sample.preState.mana;
  const postMana = sample.postState.mana;
  const displayMana = sample.completed ? postMana : lerp(preMana, postMana, t);

  const manaMax = Math.max(1, state.manaMax || 200);
  const overcapSurge = !sample.completed && sample.progress < 1 && postMana > preMana && postMana > manaMax;
  const overcapWhite = overcapSurge ? Math.pow(Math.max(0, 1 - sample.progress), 1.6) : 0;

  const barH = 22;
  const topGap = 10;
  const manaW = Math.max(120, Math.floor((inner.width - topGap) * 0.64));
  const rechargeX = inner.x + manaW + topGap;
  const rechargeW = Math.max(80, inner.width - manaW - topGap);

  const manaRatio = Math.max(0, Math.min(1, displayMana / manaMax));
  drawSharpRect(ctx, inner.x, inner.y, manaW, barH);
  ctx.fillStyle = manaFlashOn ? '#dc2626' : '#162033';
  ctx.fill();

  const fillW = Math.max(0, Math.round(manaW * manaRatio));
  if (fillW > 0) {
    if (manaFlashOn) {
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(Math.round(inner.x), Math.round(inner.y), fillW, barH);
    } else {
      ctx.fillStyle = '#2563eb';
      ctx.fillRect(Math.round(inner.x), Math.round(inner.y), fillW, barH);
      if (overcapWhite > 0.01) {
        ctx.fillStyle = `rgba(255, 255, 255, ${overcapWhite.toFixed(3)})`;
        ctx.fillRect(Math.round(inner.x), Math.round(inner.y), fillW, barH);
      }
    }
  }

  ctx.fillStyle = overcapWhite > 0.45 && !manaFlashOn ? '#080a0f' : '#ffffff';
  ctx.font = getMonoFont(12, config, 'bold');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    `MANA: ${Math.round(displayMana)} / ${Math.round(manaMax)}`,
    inner.x + manaW / 2,
    inner.y + barH / 2,
  );

  // Same-row Recharge readout (overridden by blue Cast Delay or orange Recharge indicator during cast_wait)
  const activeWait = state.activeCastWait;
  drawSharpRect(ctx, rechargeX, inner.y, rechargeW, barH);
  if (activeWait) {
    ctx.fillStyle = activeWait.waitKind === 'cast_delay' ? '#2563eb' : '#ea580c';
  } else {
    ctx.fillStyle = state.reloading ? 'rgba(120, 53, 15, 0.5)' : '#111827';
  }
  ctx.fill();

  const waitMidY = inner.y + barH / 2;
  ctx.textBaseline = 'middle';

  if (activeWait) {
    const isCastDelayWait = activeWait.waitKind === 'cast_delay';
    const baseFrames = isCastDelayWait ? activeWait.castDelayFrames : activeWait.reloadFrames;
    const labelText = isCastDelayWait
      ? localizeLabel(config.locale, '施法延迟', 'Cast Delay')
      : localizeLabel(config.locale, '充能时间', 'Recharge');
    const valueText =
      activeWait.extraDelayFrames > 0
        ? `${baseFrames}f +${activeWait.extraDelayFrames}f (${(activeWait.totalWaitFrames / 60).toFixed(2)}s)`
        : `${baseFrames}f (${(baseFrames / 60).toFixed(2)}s)`;

    ctx.fillStyle = '#ffffff';
    ctx.font = getFont(11, config, 'bold');
    ctx.textAlign = 'left';
    ctx.fillText(labelText, rechargeX + 8, waitMidY);

    ctx.fillStyle = '#ffffff';
    ctx.font = getMonoFont(12, config, 'bold');
    ctx.textAlign = 'right';
    ctx.fillText(valueText, rechargeX + rechargeW - 8, waitMidY);
  } else {
    ctx.fillStyle = theme.textMuted;
    ctx.font = getFont(11, config, 'medium');
    ctx.textAlign = 'left';
    ctx.fillText(
      localizeLabel(config.locale, '充能时间', 'Recharge'),
      rechargeX + 8,
      waitMidY,
    );

    ctx.fillStyle = state.reloading ? theme.accentDivide : theme.textPrimary;
    ctx.font = getMonoFont(12, config, 'bold');
    ctx.textAlign = 'right';
    ctx.fillText(
      `${state.reloadTime}f (${(state.reloadTime / 60).toFixed(2)}s)`,
      rechargeX + rechargeW - 8,
      waitMidY,
    );
  }

  // Lower dual side-by-side columns: ROOT @n vs Current (#m)
  const colY = inner.y + barH + 10;
  const colH = Math.max(60, inner.height - barH - 10);
  const colGap = 10;
  const colW = Math.floor((inner.width - colGap) / 2);

  const rootRect: LayoutRect = { x: inner.x, y: colY, width: colW, height: colH };
  const curRect: LayoutRect = { x: inner.x + colW + colGap, y: colY, width: inner.width - colW - colGap, height: colH };

  const rootCs = state.rootCastState ?? state.castState;
  const preRootCs = sample.preState.rootCastState ?? sample.preState.castState;

  renderScopeColumn(
    ctx,
    rootRect,
    'root',
    state.castNumber,
    0,
    rootCs,
    preRootCs,
    state.currentBlockIndex === 0,
    t,
    config,
  );

  renderScopeColumn(
    ctx,
    curRect,
    'current',
    state.castNumber,
    state.currentBlockIndex,
    state.castState,
    sample.preState.castState,
    true,
    t,
    config,
  );

  ctx.restore();
}
