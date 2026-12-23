import type { CameraFrame } from './framePixels'

export type LoadStage = 'download' | 'compile' | 'warmup'

/**
 * The leader follows the hands. The scout runs in a second worker and only looks for a
 * second hand while the leader follows a single one, which the leader is too busy for.
 */
export type WorkerRole = 'leader' | 'scout'

export type WorkerRequest =
  | { type: 'init'; role: WorkerRole }
  | { type: 'frame'; frame: CameraFrame }
  /** Tells the leader whether a scout looks for the second hand in its place. */
  | { type: 'scouted'; scouted: boolean }
  /** Tells the leader that a second hand has come into view. */
  | { type: 'second-hand' }

export type WorkerResponse =
  | { type: 'stage'; stage: LoadStage }
  | { type: 'progress'; bytes: number }
  | { type: 'ready' }
  | { type: 'error'; message: string }
  /**
   * One array per detected hand: interleaved xyz of the 21 landmarks in image space,
   * and whether MediaPipe classifies it as a left hand. `following` is true while a
   * single hand is followed and a second one would go unnoticed.
   */
  | { type: 'result'; hands: Float32Array[]; left: boolean[]; following: boolean; inferenceMs: number }
