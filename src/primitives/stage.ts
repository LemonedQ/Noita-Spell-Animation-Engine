import type { ModuleId, ModuleLayoutOverride, StepAnimationOp } from '../types/index.js';

export function opShowModule(moduleId: ModuleId): StepAnimationOp {
  return {
    type: 'show_module',
    payload: { moduleId },
    easing: 'easeOutCubic',
  };
}

export function opHideModule(moduleId: ModuleId): StepAnimationOp {
  return {
    type: 'hide_module',
    payload: { moduleId },
    easing: 'easeOutCubic',
  };
}

export function opMoveModule(moduleId: ModuleId, override: ModuleLayoutOverride): StepAnimationOp {
  return {
    type: 'move_module',
    payload: { moduleId, override },
    easing: 'easeInOutCubic',
  };
}

export function opFocusRegion(moduleId: ModuleId, scale = 1.15): StepAnimationOp {
  return {
    type: 'focus_region',
    payload: { moduleId, scale },
    easing: 'easeInOutCubic',
  };
}

export function opResetCamera(): StepAnimationOp {
  return {
    type: 'reset_camera',
    payload: {},
    easing: 'easeInOutCubic',
  };
}

export function opWait(): StepAnimationOp {
  return {
    type: 'wait',
    payload: {},
    easing: 'linear',
  };
}
