import type { CastStateDelta, CastStateSnapshot, EnvConfig, StepAnimationOp } from '../types/index.js';

export function opUpdateCastState(
  snapshot: CastStateSnapshot,
  deltas?: CastStateDelta[],
): StepAnimationOp {
  return {
    type: 'update_cast_state',
    payload: { snapshot, deltas },
    easing: 'easeOutCubic',
  };
}

export function opSetMana(mana: number, manaMax?: number): StepAnimationOp {
  return {
    type: 'set_mana',
    payload: { mana, manaMax },
    easing: 'easeOutCubic',
  };
}

export function opTriggerReload(reloadTime: number): StepAnimationOp {
  return {
    type: 'trigger_reload',
    payload: { reloadTime },
    easing: 'easeInOutCubic',
    highlightColor: '#ed8936',
  };
}

export function opUpdateEnvParam(key: keyof EnvConfig, value: unknown): StepAnimationOp {
  return {
    type: 'update_env_param',
    payload: { key, value },
    easing: 'easeOutQuad',
  };
}
