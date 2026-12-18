import {
  opAddAlwaysCast,
  opAddProjectileToGroup,
  opAttachTriggerPayload,
  opActivateTreeNode,
  opConsumeSpellUse,
  opDiscardHand,
  opDrawSpell,
  opEnterSpotlight,
  opExitSpotlight,
  opFocusRegion,
  opFocusTreeNode,
  opFoldTreeSubtree,
  opGrowTreeNode,
  opHideModule,
  opIncrementTreeRepeat,
  opMarkRecursionLimit,
  opMoveCard,
  opMoveModule,
  opPulseCard,
  opRejectCard,
  opRemoveAlwaysCast,
  opResetCamera,
  opSetMana,
  opShowModule,
  opShuffleDeck,
  opSpawnProjectileGroup,
  opSpotlightLog,
  opTriggerReload,
  opUpdateCastState,
  opUpdateEnvParam,
  opWait,
  opWrapDiscardToDeck,
  makeCardInstance,
} from '../primitives/index.js';
import { simulateWand } from '../sim/simulator.js';
import type {
  CardInstance,
  EnvConfig,
  ModuleId,
  ModuleLayoutOverride,
  PacingPreset,
  SceneAnimApi,
  SceneBuilder,
  SceneContext,
  SceneStageApi,
  SimulationOptions,
  SimulationTrace,
  SpellSlot,
  StageState,
  StepAnimationOp,
  TraceEvent,
  WandConfig,
} from '../types/index.js';
import { createInitialStageState } from './stage.js';
import { getPacingStepDuration, StepTimeline } from './stepTimeline.js';

interface AnimTask extends Promise<void> {
  readonly __maeTask: true;
  readonly label: string;
  readonly ops: StepAnimationOp[];
  readonly duration: number;
  consumed: boolean;
}

function isAnimTask(v: unknown): v is AnimTask {
  return Boolean(v && typeof v === 'object' && (v as AnimTask).__maeTask === true);
}

export interface SceneBuildOptions {
  modules?: ModuleId[];
  pacing?: PacingPreset;
  speed?: number;
  layoutOverrides?: Partial<Record<ModuleId, ModuleLayoutOverride>>;
  simulationOptions?: SimulationOptions;
}

export function defineScene(builder: SceneBuilder): SceneBuilder {
  return builder;
}

export async function buildSceneTimeline(
  builder: SceneBuilder,
  options: SceneBuildOptions = {},
): Promise<StepTimeline> {
  const defaultStepDuration = getPacingStepDuration(options.pacing ?? 'normal', options.speed ?? 1.0);
  const initialState: StageState = createInitialStageState({
    visibleModules: options.modules ?? ['deckFlow', 'evalTree', 'evalStack', 'castState', 'projectiles'],
    layoutOverrides: options.layoutOverrides ?? {},
  });

  // Defer timeline construction until stage initialization calls finish or first step emits
  let timeline: StepTimeline | null = null;
  const ensureTimeline = (): StepTimeline => {
    if (!timeline) {
      timeline = new StepTimeline(initialState);
    }
    return timeline;
  };

  const makeTask = (label: string, ops: StepAnimationOp[], duration?: number): AnimTask => {
    const dur = duration ?? defaultStepDuration;
    const task: Partial<AnimTask> = {
      __maeTask: true,
      label,
      ops,
      duration: dur,
      consumed: false,
    };

    const flushAndResolve = () => {
      if (!task.consumed) {
        task.consumed = true;
        ensureTimeline().appendStep(label, ops, dur);
      }
      return Promise.resolve();
    };

    const promise = {
      __maeTask: true as const,
      label,
      ops,
      duration: dur,
      get consumed() {
        return Boolean(task.consumed);
      },
      set consumed(v: boolean) {
        task.consumed = v;
      },
      then<TResult1 = void, TResult2 = never>(
        onfulfilled?: ((value: void) => TResult1 | PromiseLike<TResult1>) | null,
        onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
      ): Promise<TResult1 | TResult2> {
        return flushAndResolve().then(onfulfilled, onrejected);
      },
      catch<TResult = never>(
        onrejected?: ((reason: unknown) => TResult | PromiseLike<TResult>) | null,
      ): Promise<void | TResult> {
        return flushAndResolve().catch(onrejected);
      },
      finally(onfinally?: (() => void) | null): Promise<void> {
        return flushAndResolve().finally(onfinally);
      },
      [Symbol.toStringTag]: 'Promise',
    } as AnimTask;

    return promise;
  };

  const stage: SceneStageApi = {
    setVisibleModules(modules: ModuleId[]) {
      if (!timeline) {
        initialState.visibleModules = [...modules];
      } else {
        timeline.appendStep(
          'setVisibleModules',
          modules.map((m) => opShowModule(m)),
          defaultStepDuration * 0.5,
        );
      }
    },
    setLayoutOverride(moduleId: ModuleId, override: ModuleLayoutOverride) {
      if (!timeline) {
        initialState.layoutOverrides = { ...initialState.layoutOverrides, [moduleId]: override };
      } else {
        timeline.appendStep('moveModule', [opMoveModule(moduleId, override)], defaultStepDuration * 0.5);
      }
    },
    setWandMeta(wand: Partial<WandConfig>) {
      if (!timeline) {
        initialState.wandMeta = { ...initialState.wandMeta, ...wand };
        if (typeof wand.manaMax === 'number') {
          initialState.manaMax = wand.manaMax;
          initialState.mana = wand.manaMax;
        }
      }
    },
    setEnvParams(env: EnvConfig) {
      if (!timeline) {
        initialState.envParams = { ...initialState.envParams, ...env };
      }
    },
    initDeck(spells: Array<string | CardInstance>, alwaysCasts: Array<string | CardInstance> = []) {
      const toCards = (items: Array<string | CardInstance>, isAc: boolean): CardInstance[] =>
        items.map((item, idx) =>
          typeof item === 'string'
            ? makeCardInstance(item, idx, { isAlwaysCast: isAc })
            : item,
        );
      const deckCards = toCards(spells, false);
      const acCards = toCards(alwaysCasts, true);
      if (!timeline) {
        initialState.deck = deckCards;
        initialState.alwaysCasts = acCards;
      } else {
        timeline.appendStep(
          'initDeck',
          [{ type: 'init_deck', payload: { deck: deckCards, hand: [], discarded: [], alwaysCasts: acCards } }],
          defaultStepDuration * 0.5,
        );
      }
    },
    setSpotlightRowIds(rowIds: string[]) {
      if (!timeline) {
        initialState.spotlightRowIds = [...rowIds];
      }
    },
  };

  const anim: SceneAnimApi = {
    drawSpell: (p) => makeTask(`drawSpell`, [opDrawSpell(p)], p?.duration),
    moveCard: (p) => makeTask(`moveCard(${p.fromZone}->${p.toZone})`, [opMoveCard(p)], p.duration),
    discardHand: (p) => makeTask('discardHand', [opDiscardHand()], p?.duration),
    wrapDiscardToDeck: (p) => makeTask('wrapDiscardToDeck', [opWrapDiscardToDeck(p?.highlightColor)], p?.duration),
    shuffleDeck: (p) => makeTask('shuffleDeck', [opShuffleDeck(p?.newOrder)], p?.duration),
    addAlwaysCast: (p) => makeTask(`addAlwaysCast(${p.actionId})`, [opAddAlwaysCast(p.actionId, p.instanceId)], p.duration),
    removeAlwaysCast: (p) => makeTask('removeAlwaysCast', [opRemoveAlwaysCast(p?.index)], p?.duration),
    consumeSpellUse: (p) => makeTask('consumeSpellUse', [opConsumeSpellUse(p.zone, p.index, p.usesRemaining)], p.duration),
    rejectCard: (p) => makeTask(`rejectCard(${p.reason})`, [opRejectCard(p.fromIndex ?? 0, p.reason, p.actionId)], p.duration),
    pulseCard: (p) => makeTask('pulseCard', [opPulseCard(p.zone, p.index, p.color)], p.duration),

    growTreeNode: (p) => makeTask(`growTreeNode(${p.actionId})`, [opGrowTreeNode(p)], p.duration),
    incrementTreeRepeat: (p) => makeTask(`incrementTreeRepeat(x${p.repeatCount})`, [opIncrementTreeRepeat(p.rowId, p.repeatCount)], p.duration),
    foldTreeSubtree: (p) => makeTask(`foldTreeSubtree(x${p.repeatCount})`, [opFoldTreeSubtree(p.targetRowId, p.removedRowId, p.repeatCount)], p.duration),
    activateTreeNode: (p) => makeTask('activateTreeNode', [opActivateTreeNode(p.rowId)], p.duration),
    focusTreeNode: (p) =>
      makeTask(
        p.target === null ? 'clearTreeFocus' : `focusTreeNode(${p.target})`,
        [opFocusTreeNode(p.target)],
        p.duration,
      ),
    markRecursionLimit: (p) => makeTask('markRecursionLimit', [opMarkRecursionLimit(p.rowId, p.recursionLevel)], p.duration),

    enterSpotlight: (p) =>
      makeTask(`enterSpotlight(${p.actionId})`, [opEnterSpotlight(p)], p.duration),
    spotlightLog: (p) =>
      makeTask(`spotlightLog(${p.entry.textEn})`, [opSpotlightLog(p.entry)], p.duration),
    exitSpotlight: (p) =>
      makeTask('exitSpotlight', [opExitSpotlight({ nodeId: p?.nodeId })], p?.duration),

    updateCastState: (p) => makeTask('updateCastState', [opUpdateCastState(p.snapshot, p.deltas)], p.duration),
    setMana: (p) => makeTask('setMana', [opSetMana(p.mana, p.manaMax)], p.duration),
    triggerReload: (p) => makeTask('triggerReload', [opTriggerReload(p.reloadTime)], p.duration),
    updateEnvParam: (p) => makeTask(`updateEnvParam(${String(p.key)})`, [opUpdateEnvParam(p.key, p.value)], p.duration),

    spawnProjectileGroup: (p) => makeTask('spawnProjectileGroup', [opSpawnProjectileGroup(p.group)], p.duration),
    addProjectileToGroup: (p) => makeTask('addProjectileToGroup', [opAddProjectileToGroup(p.groupId, p.projectile)], p.duration),
    attachTriggerPayload: (p) => makeTask('attachTriggerPayload', [opAttachTriggerPayload(p.parentGroupId, p.childGroup)], p.duration),

    showModule: (moduleId, p) => makeTask(`showModule(${moduleId})`, [opShowModule(moduleId)], p?.duration),
    hideModule: (moduleId, p) => makeTask(`hideModule(${moduleId})`, [opHideModule(moduleId)], p?.duration),
    moveModule: (moduleId, override, p) => makeTask(`moveModule(${moduleId})`, [opMoveModule(moduleId, override)], p?.duration),
    focusRegion: (moduleId, p) => makeTask(`focusRegion(${moduleId})`, [opFocusRegion(moduleId, p?.scale)], p?.duration),
    resetCamera: (p) => makeTask('resetCamera', [opResetCamera()], p?.duration),
    wait: (duration, label) => makeTask(label ?? 'wait', [opWait()], duration),

    async parallel(...tasks: Array<Promise<void>>): Promise<void> {
      const combinedOps: StepAnimationOp[] = [];
      const labels: string[] = [];
      let maxDur = 0;
      const foreignPromises: Array<Promise<void>> = [];

      for (const t of tasks) {
        if (isAnimTask(t) && !t.consumed) {
          t.consumed = true;
          combinedOps.push(...t.ops);
          labels.push(t.label);
          if (t.duration > maxDur) maxDur = t.duration;
        } else {
          foreignPromises.push(t);
        }
      }

      if (combinedOps.length > 0) {
        ensureTimeline().appendStep(
          `parallel(${labels.join(' + ')})`,
          combinedOps,
          maxDur || defaultStepDuration,
        );
      }
      if (foreignPromises.length > 0) {
        await Promise.all(foreignPromises);
      }
    },

    async sequence(...tasks: Array<() => Promise<void>>): Promise<void> {
      for (const factory of tasks) {
        await factory();
      }
    },
  };

  const ctx: SceneContext = {
    stage,
    anim,
    async simulate(wandInput, env = {}, simOpts) {
      const normalizedSpells: SpellSlot[] = wandInput.spells.map((s) =>
        typeof s === 'string' ? { id: s } : s,
      );
      return simulateWand(
        { ...wandInput, spells: normalizedSpells },
        env,
        { ...options.simulationOptions, ...simOpts },
      );
    },
    async emitRawStep(label: string, ops: StepAnimationOp[], durationSec?: number, sourceEvent?: TraceEvent) {
      ensureTimeline().appendStep(label, ops, durationSec ?? defaultStepDuration, sourceEvent);
    },
  };

  await builder(ctx);
  return ensureTimeline();
}
