import type {
  AnimationStep,
  FramePlanItem,
  PacingPreset,
  StageState,
  StepAnimationOp,
  StepFrameSample,
  TraceEvent,
} from '../types/index.js';
import { applyStepOpsToState, cloneStageState, createInitialStageState } from './stage.js';

export function getPacingStepDuration(pacing: PacingPreset = 'normal', speed = 1.0): number {
  const safeSpeed = Math.max(0.1, speed);
  const base = pacing === 'detailed' ? 0.65 : pacing === 'fast' ? 0.16 : 0.35;
  return base / safeSpeed;
}

/**
 * Discrete step-based deterministic timeline.
 * Step 0 represents the initial stage state before any step executes.
 * Step k (1 <= k <= totalSteps) represents completion of steps[k - 1].
 */
export class StepTimeline {
  private readonly steps: AnimationStep[] = [];
  private readonly completedStates: StageState[];

  constructor(initialState?: StageState) {
    this.completedStates = [initialState ? cloneStageState(initialState) : createInitialStageState()];
  }

  public get totalSteps(): number {
    return this.steps.length;
  }

  public getSteps(): readonly AnimationStep[] {
    return this.steps;
  }

  public getInitialState(): StageState {
    return this.completedStates[0];
  }

  public appendStep(
    label: string,
    ops: StepAnimationOp[],
    durationSec = 0.35,
    sourceEvent?: TraceEvent,
  ): AnimationStep {
    const stepIndex = this.steps.length + 1;
    const prevState = this.completedStates[this.completedStates.length - 1];
    const nextState = applyStepOpsToState(prevState, ops, stepIndex);

    const step: AnimationStep = {
      stepIndex,
      label,
      durationSec: Math.max(0.05, durationSec),
      ops,
      sourceEvent,
    };
    this.steps.push(step);
    this.completedStates.push(nextState);
    return step;
  }

  /**
   * Snaps strictly to the completed state after integer stepIndex (0 .. totalSteps).
   * Used by the Web GUI progress bar scrubber.
   */
  public getStepCompletedState(stepIndex: number): StageState {
    const clamped = Math.max(0, Math.min(Math.round(stepIndex), this.steps.length));
    return this.completedStates[clamped];
  }

  /**
   * Evaluates an intra-step frame sample for stepIndex (1 .. totalSteps) at progress in [0, 1].
   */
  public evaluateStepFrame(stepIndex: number, progress01 = 1): StepFrameSample {
    if (this.steps.length === 0 || stepIndex <= 0) {
      const s0 = this.completedStates[0];
      return {
        stepIndex: 0,
        progress: 1,
        completed: true,
        preState: s0,
        postState: s0,
        activeOps: [],
        easing: 'linear',
      };
    }

    const clampedStep = Math.max(1, Math.min(Math.round(stepIndex), this.steps.length));
    const step = this.steps[clampedStep - 1];
    const progress = Math.max(0, Math.min(1, progress01));
    const preState = this.completedStates[clampedStep - 1];
    const postState = this.completedStates[clampedStep];
    const primaryEasing = step.ops[0]?.easing ?? 'easeOutCubic';

    return {
      stepIndex: clampedStep,
      progress,
      completed: progress >= 1,
      preState,
      postState,
      activeOps: step.ops,
      easing: primaryEasing,
    };
  }

  /**
   * Generates a deterministic frame schedule strictly bounded by [startStep, endStep].
   * Step 0 renders a single hold frame of initial state if included.
   */
  public getFramePlanForRange(startStep: number, endStep: number, fps = 60): FramePlanItem[] {
    if (this.steps.length === 0) {
      return [{ frameIndex: 0, stepIndex: 0, progress: 1, completed: true, timeSec: 0 }];
    }

    const safeFps = Math.max(1, fps);
    const start = Math.max(1, Math.min(Math.round(startStep), this.steps.length));
    const end = Math.max(start, Math.min(Math.round(endStep), this.steps.length));
    const plan: FramePlanItem[] = [];
    let frameIndex = 0;

    for (let s = start; s <= end; s++) {
      const step = this.steps[s - 1];
      const frameCount = Math.max(1, Math.round(step.durationSec * safeFps));
      for (let f = 1; f <= frameCount; f++) {
        const progress = f / frameCount;
        plan.push({
          frameIndex,
          stepIndex: s,
          progress,
          completed: f === frameCount,
          timeSec: frameIndex / safeFps,
        });
        frameIndex += 1;
      }
    }

    return plan;
  }
}
