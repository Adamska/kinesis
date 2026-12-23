/** What became of one camera frame, for measuring how well a hand is followed. */
export interface ProbeSample {
  /** When the frame was taken and when its hands were known, in milliseconds. */
  shownAt: number
  now: number
  inferenceMs: number
  /** Camera frames that went by unused since the last sample. */
  skipped: number
  hands: readonly Float32Array[]
}

/** The test bench listens here while it is open; nothing is measured otherwise. */
export const trackingProbe: { listener: ((sample: ProbeSample) => void) | null } = { listener: null }
