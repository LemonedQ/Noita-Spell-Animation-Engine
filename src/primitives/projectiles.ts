import type { ProjectileGroup, StepAnimationOp } from '../types/index.js';

export function opSpawnProjectileGroup(group: ProjectileGroup): StepAnimationOp {
  return {
    type: 'spawn_projectile_group',
    payload: { group },
    easing: 'easeOutBack',
  };
}

export function opAddProjectileToGroup(groupId: string, projectile: string): StepAnimationOp {
  return {
    type: 'add_projectile_to_group',
    payload: { groupId, projectile },
    easing: 'easeOutCubic',
  };
}

export function opAttachTriggerPayload(
  parentGroupId: string,
  childGroup: ProjectileGroup,
): StepAnimationOp {
  return {
    type: 'attach_trigger_payload',
    payload: { parentGroupId, childGroup },
    easing: 'easeOutCubic',
  };
}
