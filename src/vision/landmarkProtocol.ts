import type { CameraFrame } from './framePixels'

export type LoadStage = 'download' | 'compile' | 'warmup'

export type WorkerRequest = { type: 'init' } | { type: 'frame'; frame: CameraFrame }

export type WorkerResponse =
  | { type: 'stage'; stage: LoadStage }
  | { type: 'progress'; bytes: number }
  | { type: 'ready' }
  | { type: 'error'; message: string }
  /**
   * One array per detected hand: interleaved xyz of the 21 landmarks in image space,
   * and whether MediaPipe classifies it as a left hand.
   */
  | { type: 'result'; hands: Float32Array[]; left: boolean[]; inferenceMs: number }
