export interface GlideTuning {
  /** Rate at which the drawn hand is drawn toward the measured one, per second. */
  readonly follow: number
  /** How far ahead it aims, in seconds, to win back part of the delay. */
  readonly lead: number
  /** How quickly the speed used to aim ahead is measured, per second. */
  readonly speedRate: number
}

// Tuned on clips of a real hand against a mouse moved along the same path. Aiming further
// ahead or following faster cuts the delay, but every change of pace then shows as a jolt.
export const PLACE_GLIDE: GlideTuning = { follow: 24, lead: 0.07, speedRate: 12 }
/** For the shape of the hand, which is noisier than its place. */
export const POSE_GLIDE: GlideTuning = { follow: 22, lead: 0.06, speedRate: 12 }

// A hand not drawn for this long starts where it is instead of gliding there.
const MAX_GAP_S = 0.25

/**
 * Gives played-back coordinates the weight a mouse pointer's have: they are followed by a
 * critically damped spring, so neither their position nor their speed ever jumps. The
 * camera sees a hand 25 times a second at uneven intervals, and following its path
 * directly shows every one of them.
 *
 * The filter is linear and the same for all coordinates, so the parts of a hand stay
 * together. Each step is solved exactly for a target moving evenly during the frame,
 * which keeps the motion even when frames are not.
 */
export class HandGlide {
  private readonly size: number
  private readonly tuning: GlideTuning
  private readonly measured: Float64Array
  private readonly speed: Float64Array
  private readonly target: Float64Array
  private readonly position: Float64Array
  private readonly velocity: Float64Array
  private at = Number.NEGATIVE_INFINITY

  /** Smooths the first `size` coordinates it is given. */
  constructor(size: number, tuning: GlideTuning) {
    this.size = size
    this.tuning = tuning
    this.measured = new Float64Array(size)
    this.speed = new Float64Array(size)
    this.target = new Float64Array(size)
    this.position = new Float64Array(size)
    this.velocity = new Float64Array(size)
  }

  /** Starts afresh from the next values. */
  reset(): void {
    this.at = Number.NEGATIVE_INFINITY
  }

  /** Smooths `values` in place; `now` is in milliseconds. */
  apply(values: Float64Array, now: number): void {
    const { size, measured, speed, target, position, velocity } = this
    const { follow, lead, speedRate } = this.tuning
    const dt = (now - this.at) / 1000
    if (dt > MAX_GAP_S) {
      for (let i = 0; i < size; i++) {
        measured[i] = target[i] = position[i] = values[i]
        speed[i] = velocity[i] = 0
      }
      this.at = now
      return
    }
    if (dt > 0) {
      this.at = now
      const blend = 1 - Math.exp(-dt * speedRate)
      const decay = Math.exp(-dt * follow)
      for (let i = 0; i < size; i++) {
        const value = values[i]
        speed[i] += ((value - measured[i]) / dt - speed[i]) * blend
        measured[i] = value
        const aim = value + speed[i] * lead
        const pace = (aim - target[i]) / dt
        // Distance to where the spring settles behind a target moving at this pace.
        const trail = (2 * pace) / follow
        const offset = position[i] - target[i] + trail
        const drift = velocity[i] - pace
        const pull = drift + follow * offset
        target[i] = aim
        position[i] = aim - trail + (offset + pull * dt) * decay
        velocity[i] = pace + (drift - follow * pull * dt) * decay
      }
    }
    for (let i = 0; i < size; i++) values[i] = position[i]
  }
}
