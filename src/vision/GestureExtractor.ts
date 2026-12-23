import { MathUtils, Vector3 } from 'three'
import type { TrackedHand } from '../store/useSimulationStore'
import { FINGERTIPS, Landmark, LANDMARK_COUNT, LANDMARK_STRIDE, MOTION_CURL, MOTION_POSE, MOTION_SIZE } from './handTopology'
import { OneEuroFilter } from './OneEuroFilter'

const REACH_GAIN = 1.4
const PINCH_RATE = 16
const LOST_GRACE_MS = 700
// A sculpted hand found again within this long takes its shape back at once, without
// having to be held open and still a second time.
const SCULPT_RESUME_MS = 4000
// One Euro tuning of the pose, in palm lengths: [min cutoff, beta, derivative cutoff].
// Measured on a still hand, the detector's depth is about four times noisier than its
// image plane, so depth is held steadier.
const POSE_PLANE = [2, 12, 4] as const
const POSE_DEPTH = [1, 4, 2] as const

// In a fist the detector cannot see where the fingers go: on a rigid closed fist it lets
// the reach of the index drift between 0.9 and 1.5 palm lengths, as if it were raised.
// Once the hand is clearly closed it therefore counts as a fist until it clearly opens,
// going by its three least extended fingers. In a fist, only a finger that is really held
// out (1.85 for the index) is drawn that way.
const FIST_LOCK = 1.15
const FIST_UNLOCK = 1.5
const CURL_FREE = [0.95, 1.2] as const
const CURL_LOCKED = [1.55, 1.72] as const
const CURL_CLOSE_RATE = 16
const CURL_OPEN_RATE = 12
// The pinky is shorter than the others by this much, for the thresholds above.
const FINGER_REACH = [1, 1, 1, 0.9] as const

const PINCH_CLOSED = 0.22
const PINCH_OPEN = 0.6
const SPREAD_FIST = 1.2
const SPREAD_OPEN = 1.7
// In a pinch the middle, ring and little fingers stay out; in a fist they curl in.
const OTHERS_CURLED = 1.25
const OTHERS_OUT = 1.45
const NEAR_PALM = 0.3
const FAR_PALM = 0.12

// A shockwave is the release of a pinch that was clearly held, never a single noisy
// frame: the pinch must stay closed this long, while the hand is not sweeping fast.
const PINCH_DEAD_ZONE = 0.3
const PINCH_FULL = 0.9
const PINCH_ARMED = 0.75
const PINCH_RELEASED = 0.25
const PINCH_HOLD_MS = 150
const ARMING_MAX_SPEED = 2.5
const BURST_WINDOW_MS = 400
const BURST_COOLDOWN_MS = 650
const NORMAL_RATE = 10

// Sculpt: every finger out, the thumb spread away from the index. It
// engages from an open hand that is not sweeping fast; from then on the hand can move and
// relax freely. Closing it into a fist charges an overload that explodes after
// OVERLOAD_MS; opening it again before then cancels the charge and keeps the hand.
// Closed and open have separate thresholds, and a reopening must last REOPEN_MS, so
// a frame folded by motion blur neither starts nor cancels a charge on its own.
const OPEN_SPREAD_FROM = 1.42
const OPEN_SPREAD_TO = 1.58
const THUMB_OUT_FROM = 0.3
const THUMB_OUT_TO = 0.5
const SCULPT_ENGAGE_POSE = 0.6
const SCULPT_ENGAGE_SPEED = 1.2
const SCULPT_HOLD_MS = 200
const FIST_SPREAD = 1.3
const REOPEN_SPREAD = 1.45
const OVERLOAD_MS = 2000
const REOPEN_MS = 150
// A hand falling toward the camera hides its fingers and passes for a fist for a moment. A
// fist only counts once it has lasted this long; its charge then dates from when it closed.
const FIST_CONFIRM_MS = 200
// MediaPipe's handedness flickers on ambiguous frames; a hand only changes sides
// after this many consecutive frames agree.
const HANDEDNESS_FRAMES = 6
// Seen end-on or blurred, a hand is sometimes misread for a frame or two as a small hand of
// the other side. A frame in which it changes sides and also jumps by this much, in palm
// lengths, is not believed unless more follow.
const MISREAD_JUMP = 0.35
const MISREAD_FRAMES = 2
const VELOCITY_RATE = 25

// A snap of the fingers: the middle finger presses on the thumb while still reaching out,
// for at least SNAP_PRESS_MS, then slaps down into the palm within SNAP_WINDOW_MS. The
// index stays out, which tells it from a closing fist. Distances are in palm lengths.
const SNAP_TOUCH = 0.3
const SNAP_REACH = 1.15
const SNAP_LANDED = 1.0
const SNAP_APART = 0.35
const SNAP_INDEX_OUT = 1.2
const SNAP_PRESS_MS = 80
const SNAP_WINDOW_MS = 260
const SNAP_COOLDOWN_MS = 1000

const wristToIndex = new Vector3()
const wristToPinky = new Vector3()
const normal = new Vector3()

/** Turns raw hand landmarks into the smoothed, distance-invariant metrics the simulation reads. */
export class GestureExtractor {
  private readonly hand: TrackedHand
  private readonly x = new OneEuroFilter(1.5, 25, 3)
  private readonly y = new OneEuroFilter(1.5, 25, 3)
  private readonly depth = new OneEuroFilter(0.5, 0.5)
  private readonly pose = Array.from(
    { length: LANDMARK_COUNT * 3 },
    (_, component) => {
      const [minCutoff, beta, derivativeCutoff] = component % 3 === 2 ? POSE_DEPTH : POSE_PLANE
      return new OneEuroFilter(minCutoff, beta, derivativeCutoff)
    },
  )
  private readonly curls = [0, 0, 0, 0]
  private fistLocked = false
  private readonly motion = new Float64Array(MOTION_SIZE)
  private sculptLostAt = Number.NEGATIVE_INFINITY
  private lastSampleAt = 0
  private pinchedSince = Number.NEGATIVE_INFINITY
  private armedUntil = Number.NEGATIVE_INFINITY
  private burstAt = Number.NEGATIVE_INFINITY
  private stillSince = Number.NEGATIVE_INFINITY
  private fistSince = Number.NEGATIVE_INFINITY
  private reopenSince = Number.NEGATIVE_INFINITY
  private handednessVotes = 0
  private labelledLeft = false
  private misreads = 0
  private pressedSince = Number.NEGATIVE_INFINITY
  private snapUntil = Number.NEGATIVE_INFINITY
  private snappedAt = Number.NEGATIVE_INFINITY

  constructor(hand: TrackedHand) {
    this.hand = hand
  }

  /** `now` is when the detection arrived, `shownAt` when its camera frame was shown. */
  update(
    landmarks: Float32Array | null,
    left: boolean,
    aspect: number,
    now: number,
    shownAt = now,
  ): void {
    const hand = this.hand
    if (!landmarks) {
      // Motion blur drops detection for a frame or two during fast moves. Holding the
      // last pose briefly keeps the force field from jumping back to another source.
      if (hand.visible && now - hand.seenAt > LOST_GRACE_MS) this.release()
      return
    }

    // Image x and depth are normalized by frame width and y by frame height; scaling x
    // and depth by the aspect ratio makes distances isotropic. They are measured in 3D, so
    // turning or tilting the hand does not change them, and divided by the palm length,
    // which makes every metric independent of the distance from the camera.
    const at = (index: number, axis: number) => landmarks[index * LANDMARK_STRIDE + axis]
    const span = (a: number, b: number) =>
      Math.hypot((at(a, 0) - at(b, 0)) * aspect, at(a, 1) - at(b, 1), (at(a, 2) - at(b, 2)) * aspect)

    const palm = Math.max(span(Landmark.WRIST, Landmark.MIDDLE_MCP), 1e-4)
    const pinchGap = span(Landmark.THUMB_TIP, Landmark.INDEX_TIP) / palm
    // A fist also brings the thumb onto the index; only a hand whose other fingers are
    // still extended counts as pinching.
    const othersSpread =
      (span(Landmark.WRIST, Landmark.MIDDLE_TIP) +
        span(Landmark.WRIST, Landmark.RING_TIP) +
        span(Landmark.WRIST, Landmark.PINKY_TIP)) /
      (3 * palm)
    const othersOut = MathUtils.smoothstep(othersSpread, OTHERS_CURLED, OTHERS_OUT)
    const pinch = (1 - MathUtils.smoothstep(pinchGap, PINCH_CLOSED, PINCH_OPEN)) * othersOut
    const spread =
      (span(Landmark.WRIST, Landmark.INDEX_TIP) +
        span(Landmark.WRIST, Landmark.MIDDLE_TIP) +
        span(Landmark.WRIST, Landmark.RING_TIP) +
        span(Landmark.WRIST, Landmark.PINKY_TIP)) /
      (4 * palm)
    const openness = MathUtils.smoothstep(spread, SPREAD_FIST, SPREAD_OPEN)
    const thumbOut = span(Landmark.THUMB_TIP, Landmark.INDEX_MCP) / palm
    const openPose =
      MathUtils.smoothstep(spread, OPEN_SPREAD_FROM, OPEN_SPREAD_TO) *
      MathUtils.smoothstep(thumbOut, THUMB_OUT_FROM, THUMB_OUT_TO) *
      (1 - pinch)

    if (this.isMisread(landmarks, left, palm, aspect)) return

    // Mirror x so the cloud follows the hand like a reflection, and amplify reach so the
    // edges of the volume are comfortable to hit without leaving the camera frame.
    const centerX = at(Landmark.WRIST, 0) + at(Landmark.MIDDLE_MCP, 0)
    const centerY = at(Landmark.WRIST, 1) + at(Landmark.MIDDLE_MCP, 1)
    const x = MathUtils.clamp((1 - centerX) * REACH_GAIN, -1, 1)
    const y = MathUtils.clamp((1 - centerY) * REACH_GAIN, -1, 1)
    const depth = MathUtils.clamp(MathUtils.mapLinear(palm, FAR_PALM, NEAR_PALM, -1, 1), -1, 1)

    // A hand that reappears after a real loss snaps into place: dt = 0 re-primes the filters.
    const dt = hand.visible ? Math.min(Math.max((shownAt - this.lastSampleAt) / 1000, 1e-3), 0.1) : 0
    const previousX = hand.x
    const previousY = hand.y
    hand.x = this.x.filter(x, dt)
    hand.y = this.y.filter(y, dt)
    // Velocity of the filtered path with its own light smoothing: responsive enough
    // that extrapolation stops when the hand does, without amplifying jitter.
    const blend = dt > 0 ? 1 - Math.exp(-dt * VELOCITY_RATE) : 0
    hand.vx = dt > 0 ? hand.vx + ((hand.x - previousX) / dt - hand.vx) * blend : 0
    hand.vy = dt > 0 ? hand.vy + ((hand.y - previousY) / dt - hand.vy) * blend : 0
    hand.depth = this.depth.filter(depth, dt)
    this.motion[0] = hand.x
    this.motion[1] = hand.y
    this.motion[2] = hand.depth
    this.updatePose(landmarks, palm, aspect, dt)
    this.updateCurls(
      FINGERTIPS.slice(1).map((tip, finger) => span(Landmark.WRIST, tip) / palm / FINGER_REACH[finger]),
      dt,
    )
    if (dt === 0) hand.path.reset()
    hand.path.push(shownAt, this.motion, now)
    // Relaxed fingers often sit partly closed; a dead zone keeps them from opening a
    // weak gravity well the user never asked for.
    const strength = MathUtils.smoothstep(pinch, PINCH_DEAD_ZONE, PINCH_FULL)
    hand.pinch = dt > 0 ? MathUtils.lerp(hand.pinch, strength, 1 - Math.exp(-dt * PINCH_RATE)) : strength
    const speed = dt > 0 ? Math.hypot(hand.vx, hand.vy) : 0
    this.detectRelease(pinch, openness, speed, dt === 0, now)
    this.detectSculpt(openPose, spread, speed, dt === 0, now)
    this.detectSnap(
      span(Landmark.THUMB_TIP, Landmark.MIDDLE_TIP) / palm,
      span(Landmark.WRIST, Landmark.MIDDLE_TIP) / palm,
      span(Landmark.WRIST, Landmark.INDEX_TIP) / palm,
      now,
    )

    this.updateHandedness(left, dt === 0)
    this.updatePalmNormal(at, aspect, dt)
    hand.landmarks.set(landmarks)
    hand.aspect = aspect
    hand.visible = true
    hand.seenAt = now
    this.lastSampleAt = shownAt
  }

  /** Whether a frame shows another hand than the one before, for a moment only. */
  private isMisread(landmarks: Float32Array, left: boolean, palm: number, aspect: number): boolean {
    const { landmarks: previous, visible } = this.hand
    let jump = 0
    for (let i = 0; i < landmarks.length; i += LANDMARK_STRIDE) {
      jump += Math.hypot((landmarks[i] - previous[i]) * aspect, landmarks[i + 1] - previous[i + 1])
    }
    const odd = visible && left !== this.labelledLeft && jump / LANDMARK_COUNT > MISREAD_JUMP * palm
    if (odd && ++this.misreads <= MISREAD_FRAMES) return true
    this.misreads = 0
    this.labelledLeft = left
    return false
  }

  /**
   * Filters the hand's shape into the motion vector: offsets from the wrist in mirrored
   * view space (x right, y up, z toward the viewer), in palm lengths. MediaPipe's metric
   * world landmarks are not used: against renders of a known hand their palm is off by
   * twice the angle of the image landmarks, and on a hand seen edge-on it flips back and
   * forth between the front and the back.
   */
  private updatePose(landmarks: Float32Array, palm: number, aspect: number, dt: number): void {
    for (let component = 0; component < LANDMARK_COUNT * 3; component++) {
      const axis = component % 3
      const offset = (landmarks[axis] - landmarks[component]) * (axis === 1 ? 1 : aspect)
      this.motion[MOTION_POSE + component] = this.pose[component].filter(offset / palm, dt)
    }
  }

  /** How far each finger is closed into a fist, given how far its tip reaches. */
  private updateCurls(reaches: number[], dt: number): void {
    const least = (reaches.reduce((sum, reach) => sum + reach, 0) - Math.max(...reaches)) / 3
    if (dt === 0) this.fistLocked = false
    if (least < FIST_LOCK) this.fistLocked = true
    else if (least > FIST_UNLOCK) this.fistLocked = false
    const [from, to] = this.fistLocked ? CURL_LOCKED : CURL_FREE
    reaches.forEach((reach, finger) => {
      const target = 1 - MathUtils.smoothstep(reach, from, to)
      const rate = target > this.curls[finger] ? CURL_CLOSE_RATE : CURL_OPEN_RATE
      this.curls[finger] += dt > 0 ? (target - this.curls[finger]) * (1 - Math.exp(-dt * rate)) : target - this.curls[finger]
      this.motion[MOTION_CURL + finger] = this.curls[finger]
    })
  }

  /** Arms on a held pinch and fires a shockwave when the hand opens shortly after. */
  private detectRelease(pinch: number, openness: number, speed: number, reacquired: boolean, now: number): void {
    if (reacquired) {
      this.pinchedSince = Number.NEGATIVE_INFINITY
      this.armedUntil = Number.NEGATIVE_INFINITY
      return
    }
    if (pinch >= PINCH_ARMED && speed < ARMING_MAX_SPEED) {
      if (!Number.isFinite(this.pinchedSince)) this.pinchedSince = now
      if (now - this.pinchedSince >= PINCH_HOLD_MS) this.armedUntil = now + BURST_WINDOW_MS
      return
    }
    this.pinchedSince = Number.NEGATIVE_INFINITY
    const released = pinch < PINCH_RELEASED && openness > 0.5
    if (released && now < this.armedUntil && now - this.burstAt > BURST_COOLDOWN_MS) {
      this.hand.burstPending = true
      this.burstAt = now
      this.armedUntil = Number.NEGATIVE_INFINITY
    }
  }

  /** Fires when the middle finger slaps from the thumb into the palm. */
  private detectSnap(gap: number, middleReach: number, indexReach: number, now: number): void {
    if (gap < SNAP_TOUCH && middleReach > SNAP_REACH) {
      if (!Number.isFinite(this.pressedSince)) this.pressedSince = now
      if (now - this.pressedSince >= SNAP_PRESS_MS) this.snapUntil = now + SNAP_WINDOW_MS
      return
    }
    this.pressedSince = Number.NEGATIVE_INFINITY
    const landed = middleReach < SNAP_LANDED && gap > SNAP_APART && indexReach > SNAP_INDEX_OUT
    if (!landed || now > this.snapUntil || now - this.snappedAt < SNAP_COOLDOWN_MS) return
    this.hand.snapPending = true
    this.snappedAt = now
    this.snapUntil = Number.NEGATIVE_INFINITY
  }

  /**
   * Given frames that are not mirrored, as here, MediaPipe labels the subject's own
   * hand. The view is mirrored, and a mirrored right hand is shaped like a left one,
   * so the model takes the side opposite to the label. The wrong side would put the
   * palm where the back should be, and the fingers would seem to bend backward.
   */
  private updateHandedness(labelledLeft: boolean, reacquired: boolean): void {
    const hand = this.hand
    const left = !labelledLeft
    // The label is most reliable on an open palm facing the camera, which is how a
    // sculpt starts. Turned edge-on or to its back it can flip, and a flipped model
    // would show the palm where the back should be, so it is locked while sculpting.
    if (hand.sculpting && !reacquired) {
      this.handednessVotes = 0
      return
    }
    if (reacquired || left === hand.left) {
      if (reacquired) hand.left = left
      this.handednessVotes = 0
      return
    }
    if (++this.handednessVotes >= HANDEDNESS_FRAMES) {
      hand.left = left
      this.handednessVotes = 0
    }
  }

  /**
   * Engages once a hand has been open briefly, without sweeping fast. While engaged, a fist charges
   * an overload and a fist held for OVERLOAD_MS explodes, ending the sculpt.
   */
  private detectSculpt(openPose: number, spread: number, speed: number, reacquired: boolean, now: number): void {
    const hand = this.hand
    if (hand.sculpting) {
      if (spread < FIST_SPREAD) {
        this.reopenSince = Number.NEGATIVE_INFINITY
        if (!Number.isFinite(this.fistSince)) this.fistSince = now
      } else if (spread > REOPEN_SPREAD && Number.isFinite(this.fistSince)) {
        if (!Number.isFinite(this.reopenSince)) this.reopenSince = now
        const confirmed = now - this.fistSince >= FIST_CONFIRM_MS
        if (!confirmed || now - this.reopenSince >= REOPEN_MS) this.endCharge()
      }
      const held = Number.isFinite(this.fistSince) ? now - this.fistSince : 0
      hand.charge = held >= FIST_CONFIRM_MS ? Math.min(held / OVERLOAD_MS, 1) : 0
      if (hand.charge < 1) return
      hand.explodePending = true
      hand.sculpting = false
      this.endCharge()
      this.stillSince = Number.NEGATIVE_INFINITY
      return
    }
    if (reacquired && now - this.sculptLostAt < SCULPT_RESUME_MS) {
      hand.sculpting = true
      return
    }
    if (reacquired || openPose < SCULPT_ENGAGE_POSE || speed > SCULPT_ENGAGE_SPEED) {
      this.stillSince = Number.NEGATIVE_INFINITY
      return
    }
    if (!Number.isFinite(this.stillSince)) this.stillSince = now
    hand.sculpting = now - this.stillSince >= SCULPT_HOLD_MS
  }

  /**
   * Palm normal from the wrist and the index and pinky knuckles. Image x and the
   * relative depth z are both normalized by frame width, y by frame height; scaling x
   * and z by the aspect ratio makes the axes isotropic. Negating all three converts
   * mirrored image space (y down, z away) into view space (y up, z toward the viewer).
   */
  private updatePalmNormal(at: (index: number, axis: number) => number, aspect: number, dt: number): void {
    const toView = (index: number, out: Vector3) =>
      out.set(
        (at(Landmark.WRIST, 0) - at(index, 0)) * aspect,
        at(Landmark.WRIST, 1) - at(index, 1),
        (at(Landmark.WRIST, 2) - at(index, 2)) * aspect,
      )
    toView(Landmark.INDEX_MCP, wristToIndex)
    toView(Landmark.PINKY_MCP, wristToPinky)
    normal.crossVectors(wristToIndex, wristToPinky)
    if (normal.lengthSq() < 1e-10) return
    normal.normalize()
    const palm = this.hand.palmNormal
    if (dt > 0) palm.lerp(normal, 1 - Math.exp(-dt * NORMAL_RATE))
    if (dt <= 0 || palm.lengthSq() < 1e-4) palm.copy(normal)
    palm.normalize()
  }

  private endCharge(): void {
    this.hand.charge = 0
    this.fistSince = Number.NEGATIVE_INFINITY
    this.reopenSince = Number.NEGATIVE_INFINITY
  }

  release(): void {
    if (this.hand.visible && this.hand.sculpting) this.sculptLostAt = this.lastSampleAt
    this.hand.visible = false
    // A hand that leaves lets its particles go quietly; only a held fist explodes.
    this.hand.sculpting = false
    this.stillSince = Number.NEGATIVE_INFINITY
    this.pressedSince = Number.NEGATIVE_INFINITY
    this.snapUntil = Number.NEGATIVE_INFINITY
    this.endCharge()
    this.hand.path.reset()
    this.x.reset()
    this.y.reset()
    this.depth.reset()
  }
}
