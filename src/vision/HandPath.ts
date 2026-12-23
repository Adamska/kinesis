const CAPACITY = 4
const DEFAULT_INTERVAL_MS = 1000 / 30
const TIMING_SMOOTHING = 0.1
// Longest gap and latency taken into account, so one stall does not slow playback.
const MAX_TIMING_MS = 120
// Share of a frame interval by which playback runs ahead of the point where the next
// frame is sure to have arrived. The wait shrinks by as much, and only the end of each
// interval is extrapolated.
const LEAD = 0.25
// How quickly the wait grows when a frame arrives late, and shrinks when they all arrive
// early, per frame. Growing faster settles it near the slowest usual frame.
const WAIT_GROWTH = 0.15
const WAIT_DECAY = 0.02
const MAX_WAIT_MS = 160
// Share of real time by which playback may slow down or speed up to adopt a new wait.
const MAX_WARP = 0.1
// Rate, per second, at which a change of course is absorbed.
const SETTLE_RATE = 22
const MAX_STEP_S = 0.05
// Longest extrapolation past the newest sample, as a share of a frame interval.
const MAX_OVERRUN = 0.5

/**
 * Timestamped trail of a filtered vector: the palm's position, its depth and the whole
 * pose of the hand. Camera frames arrive at about 30 Hz while the screen refreshes at
 * 60 Hz or more, so the hand is sampled between frames on a cubic Hermite curve that
 * passes through every measured sample.
 *
 * Samples are stamped with the time their camera frame was shown, not the time their
 * detection finished: inference takes a different time on every frame, and stamping
 * results on arrival would turn that into judder. Playback stays just far enough behind
 * the camera for the next sample to have arrived in time.
 *
 * A new sample bends the part of the curve being played, more so if it was late or the
 * hand was lost for a moment. The output does not jump to the new curve: it keeps its
 * position and speed, and the difference decays like a critically damped spring.
 */
export class HandPath {
  readonly size: number
  private readonly times = new Float64Array(CAPACITY)
  private readonly samples: Float64Array[]
  private count = 0
  private interval = DEFAULT_INTERVAL_MS
  private wait = 0
  private playedWait = 0
  private playedAt = 0
  private playing = false
  private readonly offset: Float64Array
  private readonly drift: Float64Array
  private readonly before: Float64Array
  private readonly beforeSpeed: Float64Array
  private readonly after: Float64Array
  private readonly afterSpeed: Float64Array

  constructor(size: number) {
    this.size = size
    const vector = () => new Float64Array(size)
    this.offset = vector()
    this.drift = vector()
    this.before = vector()
    this.beforeSpeed = vector()
    this.after = vector()
    this.afterSpeed = vector()
    this.samples = Array.from({ length: CAPACITY }, vector)
  }

  /** How far playback runs behind the camera, in milliseconds. */
  get delay(): number {
    return this.playedWait
  }

  /** Adds the sample of the camera frame shown at `time`, detected by `arrival`. */
  push(time: number, values: ArrayLike<number>, arrival: number): void {
    const previous = this.times[CAPACITY - 1]
    if (this.count > 0 && time <= previous) return
    if (this.count > 0) {
      const gap = Math.min(time - previous, MAX_TIMING_MS)
      this.interval += (gap - this.interval) * TIMING_SMOOTHING
    }
    const latency = Math.max(arrival - time, 0)
    const needed = Math.min(latency + this.interval * (1 - LEAD), MAX_WAIT_MS)
    if (this.wait === 0) this.wait = this.playedWait = needed
    else this.wait += (needed - this.wait) * (needed > this.wait ? WAIT_GROWTH : WAIT_DECAY)

    const playedTime = this.playedAt - this.playedWait
    if (this.playing) this.evaluate(playedTime, this.before, this.beforeSpeed)
    this.times.copyWithin(0, 1)
    this.times[CAPACITY - 1] = time
    const oldest = this.samples.shift() as Float64Array
    oldest.set(values)
    this.samples.push(oldest)
    this.count = Math.min(this.count + 1, CAPACITY)
    if (!this.playing) return
    this.evaluate(playedTime, this.after, this.afterSpeed)
    for (let i = 0; i < this.size; i++) {
      this.offset[i] += this.before[i] - this.after[i]
      this.drift[i] += this.beforeSpeed[i] - this.afterSpeed[i]
    }
  }

  /** Forgets every sample. The measured camera timing still holds and is kept. */
  reset(): void {
    this.count = 0
    this.playing = false
    this.offset.fill(0)
    this.drift.fill(0)
  }

  /** Writes the interpolated vector at `now` into `out`; false while there is no sample. */
  sample(now: number, out: Float64Array): boolean {
    if (this.count === 0) return false
    const elapsed = this.playing ? Math.max(now - this.playedAt, 0) : 0
    const change = this.wait - this.playedWait
    const limit = this.playing ? MAX_WARP * elapsed : Infinity
    this.playedWait += Math.min(Math.max(change, -limit), limit)
    this.playedAt = now
    this.playing = true
    this.evaluate(now - this.playedWait, out, this.afterSpeed)

    // Critically damped decay of what is left of earlier changes of course.
    const dt = Math.min(elapsed / 1000, MAX_STEP_S)
    const decay = Math.exp(-SETTLE_RATE * dt)
    for (let i = 0; i < this.size; i++) {
      const pull = this.drift[i] + SETTLE_RATE * this.offset[i]
      this.offset[i] = (this.offset[i] + pull * dt) * decay
      this.drift[i] = (this.drift[i] - SETTLE_RATE * pull * dt) * decay
      out[i] += this.offset[i]
    }
    return true
  }

  /** Position on the curve at `time`, and its speed per second. */
  private evaluate(time: number, out: Float64Array, speed: Float64Array): void {
    const last = CAPACITY - 1
    const first = CAPACITY - this.count
    if (this.count === 1 || time <= this.times[first]) {
      out.set(this.samples[first])
      speed.fill(0)
      return
    }
    const ahead = time - this.times[last]
    if (ahead > 0) {
      // Past the newest sample: carry on at the speed the curve ends with, and ease to a
      // stop if no further sample comes.
      const reach = MAX_OVERRUN * this.interval
      const ease = Math.exp(-ahead / reach)
      const newest = this.samples[last]
      for (let i = 0; i < this.size; i++) {
        const slope = this.slope(last, i, first)
        out[i] = newest[i] + slope * reach * (1 - ease)
        speed[i] = slope * ease * 1000
      }
      return
    }

    // Find the segment [k, k + 1] that contains the playback time.
    let k = last - 1
    while (k > first && time < this.times[k]) k--
    const span = this.times[k + 1] - this.times[k]
    const u = (time - this.times[k]) / span
    const u2 = u * u
    const u3 = u2 * u
    const from = this.samples[k]
    const to = this.samples[k + 1]
    for (let i = 0; i < this.size; i++) {
      const start = this.slope(k, i, first) * span
      const end = this.slope(k + 1, i, first) * span
      out[i] =
        (2 * u3 - 3 * u2 + 1) * from[i] + (u3 - 2 * u2 + u) * start + (3 * u2 - 2 * u3) * to[i] + (u3 - u2) * end
      speed[i] =
        (((6 * u2 - 6 * u) * (from[i] - to[i]) + (3 * u2 - 4 * u + 1) * start + (3 * u2 - 2 * u) * end) / span) * 1000
    }
  }

  /** Velocity of component `i` at sample `k`, from the samples around it. */
  private slope(k: number, i: number, first: number): number {
    const before = Math.max(k - 1, first)
    const after = Math.min(k + 1, CAPACITY - 1)
    return (this.samples[after][i] - this.samples[before][i]) / (this.times[after] - this.times[before])
  }
}
