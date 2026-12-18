import type {
  BulkCardTransferParams,
  CardInstance,
  DrawSpellParams,
  MoveCardParams,
  StepAnimationOp,
} from '../types/index.js';
import { SpellType } from '../types/index.js';

export function makeCardInstance(
  actionId: string,
  index: number,
  options?: Partial<CardInstance>,
): CardInstance {
  return {
    instanceId: options?.instanceId ?? index + 1,
    actionId,
    deckIndex: options?.deckIndex ?? index,
    usesRemaining: options?.usesRemaining ?? -1,
    isAlwaysCast: options?.isAlwaysCast ?? false,
    sprite:
      options?.sprite ??
      `data/ui_gfx/gun_actions/${actionId.toLowerCase()}.png`,
    type: options?.type ?? SpellType.PROJECTILE,
    mana: options?.mana ?? 10,
  };
}

export function opInitDeck(
  deck: CardInstance[],
  alwaysCasts: CardInstance[] = [],
): StepAnimationOp {
  return {
    type: 'init_deck',
    payload: { deck, hand: [], discarded: [], alwaysCasts },
    easing: 'linear',
  };
}

export function opDrawSpell(params: DrawSpellParams = {}): StepAnimationOp {
  return {
    type: 'draw_spell',
    payload: {
      fromIndex: params.fromIndex ?? 0,
      toZone: params.toZone ?? 'hand',
    },
    easing: params.easing ?? 'easeOutCubic',
    highlightColor: params.highlightColor,
  };
}

export function opMoveCard(params: MoveCardParams): StepAnimationOp {
  return {
    type: 'move_card',
    payload: {
      fromZone: params.fromZone,
      toZone: params.toZone,
      fromIndex: params.fromIndex,
      toIndex: params.toIndex,
      instanceId: params.instanceId,
      isWrap: params.isWrap ?? false,
      isDraw: params.isDraw ?? (params.fromZone === 'deck' && params.toZone === 'hand'),
      spotlightDraw: params.spotlightDraw ?? false,
      spotlightTransfer: params.spotlightTransfer ?? false,
    },
    easing: params.easing ?? 'easeOutCubic',
    highlightColor: params.highlightColor,
  };
}

export function opBulkCardTransfer(params: BulkCardTransferParams): StepAnimationOp {
  return {
    type: 'bulk_card_transfer',
    payload: {
      transferKind: params.transferKind,
      items: params.items,
      isWrap: params.isWrap ?? false,
      spotlightTransfer: params.spotlightTransfer ?? false,
    },
    easing: params.easing ?? 'easeOutCubic',
  };
}

export function opDiscardHand(): StepAnimationOp {
  return {
    type: 'discard_hand',
    payload: {},
    easing: 'easeInOutCubic',
  };
}

export function opWrapDiscardToDeck(highlightColor?: string): StepAnimationOp {
  return {
    type: 'wrap_discard_to_deck',
    payload: { isWrap: true },
    easing: 'easeInOutCubic',
    highlightColor: highlightColor ?? '#f6e05e',
  };
}

export function opShuffleDeck(order?: number[]): StepAnimationOp {
  return {
    type: 'shuffle_deck',
    payload: { order },
    easing: 'easeInOutSine',
  };
}

export function opAddAlwaysCast(
  actionId: string,
  instanceId?: number,
  cardOverride?: Partial<CardInstance>,
): StepAnimationOp {
  return {
    type: 'add_always_cast',
    payload: {
      card: makeCardInstance(actionId, 0, {
        ...cardOverride,
        instanceId: instanceId ?? cardOverride?.instanceId ?? 9000,
        isAlwaysCast: true,
      }),
    },
    easing: 'easeOutCubic',
    highlightColor: '#2dd4bf',
  };
}

export function opRemoveAlwaysCast(
  index = 0,
  instanceId?: number,
  actionId?: string,
): StepAnimationOp {
  return {
    type: 'remove_always_cast',
    payload: { index, instanceId, actionId },
    easing: 'easeOutQuad',
  };
}

export function opRemoveDepletedCard(
  index = 0,
  instanceId?: number,
  actionId?: string,
): StepAnimationOp {
  return {
    type: 'remove_depleted_card',
    payload: { index, instanceId, actionId },
    easing: 'easeOutQuad',
  };
}

export function opConsumeSpellUse(
  zone: 'deck' | 'hand' | 'discarded',
  index: number,
  usesRemaining: number,
): StepAnimationOp {
  return {
    type: 'consume_spell_use',
    payload: { zone, index, usesRemaining },
    easing: 'easeOutQuad',
    highlightColor: '#f6ad55',
  };
}

export function opRejectCard(
  fromIndex: number,
  reason: 'mana' | 'uses',
  actionId?: string,
): StepAnimationOp {
  return {
    type: 'reject_card',
    payload: { fromIndex, reason, actionId },
    easing: 'easeOutCubic',
    highlightColor: '#f87171',
  };
}

export function opPulseCard(
  zone: 'deck' | 'hand' | 'discarded',
  index: number,
  color = '#fbd38d',
): StepAnimationOp {
  return {
    type: 'pulse_card',
    payload: { zone, index },
    easing: 'easeInOutSine',
    highlightColor: color,
  };
}
