import type {
  SpellStatMicroOp,
  SpotlightLogEntry,
  StepAnimationOp,
} from '../types/index.js';

interface StatFieldMeta {
  en: string;
  zh: string;
  unit: string;
}

const STAT_FIELD_META: Record<string, StatFieldMeta> = {
  fire_rate_wait: { en: 'Cast Delay', zh: '施法延迟', unit: 'f' },
  reload_time: { en: 'Recharge', zh: '充能时间', unit: 'f' },
  current_reload_time: { en: 'Recharge', zh: '充能时间', unit: 'f' },
  recoil_knockback: { en: 'Recoil Knockback', zh: '后坐力击退', unit: '' },
  recoil: { en: 'Recoil', zh: '后坐力', unit: '' },
  spread_degrees: { en: 'Spread', zh: '散射', unit: '°' },
  pattern_degrees: { en: 'Pattern Angle', zh: '散射角', unit: '°' },
  speed_multiplier: { en: 'Speed', zh: '速度倍率', unit: 'x' },
  child_speed_multiplier: { en: 'Child Speed', zh: '子投射物速', unit: 'x' },
  dampening: { en: 'Dampening', zh: '阻尼', unit: 'x' },
  damage_projectile_add: { en: 'Proj Dmg', zh: '投射物伤害', unit: '' },
  damage_explosion_add: { en: 'Expl Dmg', zh: '爆炸伤害', unit: '' },
  damage_fire_add: { en: 'Fire Dmg', zh: '火焰伤害', unit: '' },
  damage_electricity_add: { en: 'Elec Dmg', zh: '雷电伤害', unit: '' },
  damage_ice_add: { en: 'Ice Dmg', zh: '冰冻伤害', unit: '' },
  damage_slice_add: { en: 'Slice Dmg', zh: '切割伤害', unit: '' },
  damage_melee_add: { en: 'Melee Dmg', zh: '近战伤害', unit: '' },
  damage_healing_add: { en: 'Heal Dmg', zh: '治疗量', unit: '' },
  damage_curse_add: { en: 'Curse Dmg', zh: '诅咒伤害', unit: '' },
  damage_drill_add: { en: 'Drill Dmg', zh: '挖掘伤害', unit: '' },
  damage_null_all: { en: 'Null Dmg', zh: '归零伤害', unit: '' },
  damage_critical_chance: { en: 'Crit Chance', zh: '暴击率', unit: '%' },
  damage_critical_multiplier: { en: 'Crit Mult', zh: '暴击倍率', unit: 'x' },
  explosion_radius: { en: 'Expl Radius', zh: '爆炸半径', unit: '' },
  explosion_damage_to_materials: { en: 'Mat Damage', zh: '地形破坏', unit: '' },
  knockback_force: { en: 'Knockback', zh: '击退', unit: '' },
  lightning_count: { en: 'Lightning', zh: '闪电数', unit: '' },
  bounces: { en: 'Bounces', zh: '弹跳', unit: '' },
  gravity: { en: 'Gravity', zh: '重力', unit: '' },
  light: { en: 'Light', zh: '光照', unit: '' },
  screenshake: { en: 'Screenshake', zh: '震动', unit: '' },
  lifetime_add: { en: 'Lifetime', zh: '存在时间', unit: 'f' },
  blood_count_multiplier: { en: 'Blood Mult', zh: '流血倍率', unit: 'x' },
  gore_particles: { en: 'Gore', zh: '血肉粒子', unit: '' },
  ragdoll_fx: { en: 'Ragdoll FX', zh: '布娃娃特效', unit: '' },
  friendly_fire: { en: 'Friendly Fire', zh: '友军伤害', unit: '' },
  physics_impulse_coeff: { en: 'Physics Impulse', zh: '物理冲量', unit: '' },
  material: { en: 'Material', zh: '材质', unit: '' },
  material_amount: { en: 'Mat Amount', zh: '材质数量', unit: '' },
  trail_material: { en: 'Trail Material', zh: '轨迹材质', unit: '' },
  trail_material_amount: { en: 'Trail Amount', zh: '轨迹数量', unit: '' },
};

function prettifyField(field: string): string {
  return field
    .split('_')
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

function formatCleanNum(val: number): string {
  if (Math.abs(val - Math.round(val)) < 1e-4) {
    return String(Math.round(val));
  }
  return String(Number(val.toFixed(2)));
}

export function extractShortEntityId(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return '';
  const parts = trimmed.split(/[/\\]/);
  const base = parts[parts.length - 1] ?? trimmed;
  return base.replace(/\.xml$/i, '');
}

export function formatStatMicroOp(op: SpellStatMicroOp): Omit<SpotlightLogEntry, 'id'> {
  const meta = STAT_FIELD_META[op.field] ?? {
    en: prettifyField(op.field),
    zh: prettifyField(op.field),
    unit: '',
  };

  let rhs = '';
  if (op.op === 'add' && typeof op.delta === 'number') {
    const sign = op.delta >= 0 ? '+' : '-';
    rhs = `${sign} ${formatCleanNum(Math.abs(op.delta))}${meta.unit}`;
  } else if (op.op === 'mul' && typeof op.factor === 'number') {
    const suffix = meta.unit === 'x' ? 'x' : '';
    rhs = `* ${formatCleanNum(op.factor)}${suffix}`;
  } else {
    const valStr =
      typeof op.newValue === 'number'
        ? `${formatCleanNum(op.newValue)}${meta.unit}`
        : typeof op.newValue === 'boolean'
          ? (op.newValue ? 'ON' : 'OFF')
          : String(op.newValue ?? '');
    rhs = `= ${valStr}`;
  }

  return {
    category: 'stat',
    textEn: `${meta.en} ${rhs}`,
    textZh: `${meta.zh} ${rhs}`,
    accentColor: '#fbbf24',
  };
}

export function formatExtraMicroOp(entityId: string): Omit<SpotlightLogEntry, 'id'> {
  const clean = extractShortEntityId(entityId) || entityId;
  return {
    category: 'extra',
    textEn: `E + ${clean}`,
    textZh: `E + ${clean}`,
    accentColor: '#c084fc',
  };
}

export function formatProjectileLog(
  entityFilename: string,
  triggerType?: string,
  timerFrames?: number,
): Omit<SpotlightLogEntry, 'id'> {
  const id = extractShortEntityId(entityFilename) || entityFilename;
  let badge: SpotlightLogEntry['badge'];
  if (triggerType === 'trigger') {
    badge = { labelEn: 'TRG', labelZh: '触发', color: '#38bdf8' };
  } else if (triggerType === 'timer') {
    const frames = typeof timerFrames === 'number' ? Math.round(timerFrames) : 0;
    badge = { labelEn: `TMR ${frames}f`, labelZh: `定时${frames}f`, color: '#fb923c' };
  } else if (triggerType === 'death_trigger') {
    badge = { labelEn: 'DTH', labelZh: '失效', color: '#f472b6' };
  }

  return {
    category: 'projectile',
    textEn: `P + ${id}`,
    textZh: `P + ${id}`,
    badge,
    accentColor: '#38bdf8',
  };
}

export function formatDrawMicroOp(count: number, skipped: boolean): Omit<SpotlightLogEntry, 'id'> {
  return {
    category: 'draw',
    textEn: `Draw(${count})`,
    textZh: `Draw(${count})`,
    badge: skipped ? { labelEn: 'SKIP', labelZh: 'SKIP', color: '#94a3b8' } : undefined,
    accentColor: '#4ade80',
  };
}

export function formatActMicroOp(targetActionId: string): Omit<SpotlightLogEntry, 'id'> {
  return {
    category: 'act',
    textEn: `ACT(${targetActionId})`,
    textZh: `ACT(${targetActionId})`,
    accentColor: '#fde047',
  };
}

export function formatExitSpotlightLog(): Omit<SpotlightLogEntry, 'id'> {
  return {
    category: 'exit',
    textEn: '■ Exit',
    textZh: '■ Exit',
    accentColor: '#f87171',
  };
}

export function opEnterSpotlight(params: {
  nodeId: string;
  rowId?: string | null;
  instanceId?: number;
  actionId: string;
}): StepAnimationOp {
  return {
    type: 'enter_spotlight',
    payload: {
      nodeId: params.nodeId,
      rowId: params.rowId ?? null,
      instanceId: params.instanceId,
      actionId: params.actionId,
    },
    easing: 'easeInOutCubic',
  };
}

export function opSpotlightLog(entry: Omit<SpotlightLogEntry, 'id'>): StepAnimationOp {
  return {
    type: 'spotlight_log',
    payload: { entry },
    easing: 'easeOutCubic',
  };
}

export function opSpotlightIlluminateChild(params: {
  addInstanceId?: number;
  addNodeId?: string;
  removeInstanceId?: number;
  removeNodeId?: string;
  setActiveChild?: { nodeId?: string; instanceId?: number } | null;
}): StepAnimationOp {
  return {
    type: 'spotlight_illuminate_child',
    payload: {
      addInstanceId: params.addInstanceId,
      addNodeId: params.addNodeId,
      removeInstanceId: params.removeInstanceId,
      removeNodeId: params.removeNodeId,
      setActiveChild: params.setActiveChild,
    },
    easing: 'easeInOutCubic',
  };
}

export function opExitSpotlight(params?: { nodeId?: string }): StepAnimationOp {
  return {
    type: 'exit_spotlight',
    payload: { nodeId: params?.nodeId },
    easing: 'easeInOutCubic',
  };
}
