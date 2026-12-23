import { MathUtils } from 'three'
import { REDUCED_MOTION } from '../config/motion'
import { cinema } from '../store/cinema'
import { simulationBridge } from '../store/useSimulationStore'
import { CLOSING_HAND, CLOSING_HAND_ASPECT } from '../vision/closingHand'
import { GestureExtractor } from '../vision/GestureExtractor'

// The opening, in seconds from the first frame: darkness, then the whole cloud shows
// as one spark, bursts, and a hand takes shape in it, reaches out of the screen,
// closes into a fist and goes off.
const SPARK_AT = 0.3
const SPARK_SECONDS = 0.25
const BANG_AT = 1
const HAND_AT = 1.7
const CLOSE_AT = 4.5
const CLOSE_SECONDS = 0.55
// A fist that has not gone off this long after closing never will: end the opening.
const GIVE_UP_SECONDS = 4.5
// The opening hands over this long after its fist has gone off.
const OUTRO_SECONDS = 0.8
// Size of the hand in the frame as it appears and as it ends its reach toward the
// viewer; a larger hand reads as a nearer one.
const SIZE_FAR = 0.58
const SIZE_NEAR = 0.9
// Where the hand sits in the frame, as an offset from its center, x then y.
const OFFSET = [0, -0.02] as const
// The hand sways this far, in frame widths, so it never looks frozen.
const SWAY = 0.012

const INPUT_EVENTS = ['pointerdown', 'keydown', 'wheel'] as const

/**
 * Plays the opening: with no camera and no visitor input, it shows in a few seconds
 * what the piece is about. It works the hand of light the way a visitor would, by
 * feeding recorded landmarks through the same gesture pipeline as the webcam, so
 * whatever the real thing does the opening does too. Any input cuts it short.
 */
export class Intro {
  /** True until the opening has ended or been skipped. */
  playing: boolean
  /** Strength of the well that holds the cloud together as a spark, from 0 to 1. */
  pinch = 0

  private elapsed = 0
  private burst = false
  private banged = false
  private fistAt = Number.POSITIVE_INFINITY
  private doneAt = Number.POSITIVE_INFINITY
  private detonations = 0
  private extractor: GestureExtractor | null = null
  private readonly landmarks = new Float32Array(CLOSING_HAND[0].length)

  constructor() {
    const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search)
    this.playing = typeof window !== 'undefined' && !REDUCED_MOTION && params.get('intro') !== '0'
    if (!this.playing) return
    cinema.opening = true
    cinema.exposure = 0
    this.pinch = 1
    this.detonations = cinema.detonations
    for (const type of INPUT_EVENTS) window.addEventListener(type, this.skip, { passive: true })
  }

  /** True while the cloud is still to be held as a spark. */
  get compact(): boolean {
    return this.playing && !this.banged
  }

  /** True once, when the spark is to burst into the cloud. */
  consumeBurst(): boolean {
    const burst = this.burst
    this.burst = false
    return burst
  }

  /** Ends the opening where it stands and hands the cloud over. */
  readonly skip = (): void => {
    if (!this.playing) return
    this.playing = false
    for (const type of INPUT_EVENTS) window.removeEventListener(type, this.skip)
    cinema.opening = false
    cinema.exposure = 1
    this.pinch = 0
    // A cloud still held as a spark is let out.
    if (!this.banged) this.burst = true
    this.banged = true
    // A detection far in the future releases the hand at once instead of holding its
    // last pose for a moment, as for a hand lost by the camera.
    this.extractor?.update(null, false, CLOSING_HAND_ASPECT, performance.now() + 60_000)
  }

  /** Advances the opening by `dt` seconds; `ready` is whether a hand can take shape yet. */
  update(dt: number, now: number, ready: boolean): void {
    if (!this.playing) return
    this.elapsed += dt
    const t = this.elapsed
    cinema.exposure = MathUtils.smoothstep(t, SPARK_AT, SPARK_AT + SPARK_SECONDS)
    if (!this.banged && t >= BANG_AT) {
      this.banged = true
      this.burst = true
      this.pinch = 0
    }
    // The hand waits for its model: a visitor on a slow connection sees the cloud drift
    // a little longer rather than an opening without its subject.
    if (t < HAND_AT || !ready) {
      if (t >= HAND_AT) this.elapsed = HAND_AT
      return
    }

    if (cinema.detonations !== this.detonations && !Number.isFinite(this.doneAt)) this.doneAt = t
    if (t > this.doneAt + OUTRO_SECONDS || t > this.fistAt + GIVE_UP_SECONDS) {
      this.skip()
      return
    }
    // Once the fist has gone off there is no hand left to show.
    if (Number.isFinite(this.doneAt)) return

    const closing = MathUtils.smoothstep(t, CLOSE_AT, CLOSE_AT + CLOSE_SECONDS)
    if (closing >= 1 && !Number.isFinite(this.fistAt)) this.fistAt = t
    const reach = MathUtils.smootherstep(t, HAND_AT + 0.9, CLOSE_AT)
    this.pose(closing, MathUtils.lerp(SIZE_FAR, SIZE_NEAR, reach), SWAY * Math.sin(t * 1.3))
    this.extractor ??= new GestureExtractor(simulationBridge.hands[0])
    this.extractor.update(this.landmarks, false, CLOSING_HAND_ASPECT, now, now - 16)
  }

  /** Writes the landmarks of a hand `closing` of the way to a fist, at a size and sway. */
  private pose(closing: number, size: number, sway: number): void {
    const frame = closing * (CLOSING_HAND.length - 1)
    const from = CLOSING_HAND[Math.floor(frame)]
    const to = CLOSING_HAND[Math.min(Math.floor(frame) + 1, CLOSING_HAND.length - 1)]
    const blend = frame % 1
    for (let index = 0; index < this.landmarks.length; index += 3) {
      const at = (axis: number) => MathUtils.lerp(from[index + axis], to[index + axis], blend)
      this.landmarks[index] = (at(0) - 0.5) * size + 0.5 + OFFSET[0] + sway
      this.landmarks[index + 1] = (at(1) - 0.5) * size + 0.5 + OFFSET[1]
      this.landmarks[index + 2] = at(2) * size
    }
  }
}

/** The one opening of this visit. */
export const intro = new Intro()
