import { MathUtils, Vector3 } from 'three'
import type { ForcePoint } from '../gpgpu/forceField'
import type { Orb } from '../gpgpu/orb'

// The ball forms once both palms are within ORB_REACH of each other and snaps when they
// are drawn farther than ORB_SNAP: the gap between the two keeps it from forming and
// breaking over and over at the limit.
const ORB_REACH = 1.55
const ORB_SNAP = 1.85
// Room each hand takes up along the line between the palms, which the ball leaves free.
const HAND_ROOM = 0.14
const MIN_SIZE = 0.09
const REST_SIZE = 0.42
const MAX_LENGTH = 0.85
const FORM_RATE = 2.2
const FOLLOW_RATE = 18
const VELOCITY_RATE = 12
// The ball turns about its axis this fast at rest, in radians a second, and up to
// SPIN_SQUEEZE times faster when it is squeezed small.
const SPIN = 2.2
const SPIN_SQUEEZE = 3
// The ball is thrown by swinging it and stopping short, as one flings water off the
// hands: it flies on when the hands slow to RELEASE times the speed of their swing,
// provided that was more than THROW_SPEED. The swing is the fastest the ball went in
// the last moments, forgotten at SWING_DECAY a second; hands that merely slow down as
// gently as that never throw it. Hands that vanish in full swing throw it too.
const THROW_SPEED = 1
const RELEASE = 0.5
const SWING_DECAY = 2.5
const THROW_SECONDS = 1.3
const THROW_DRAG = 0.5
// It bursts when it reaches this distance from the center of the cloud.
const THROW_RANGE = 1.9
const BURST_DECAY = 3
// A ball drawn apart until it snaps bursts this hard, and one the hands let go of
// this hard, next to a thrown one's 1.
const SNAP_BURST = 0.6
const DROP_BURST = 0.35
// After a ball has burst, the hands wait this long before they gather another.
const REST_SECONDS = 0.7
const ARC_RATE = 7

const midpoint = new Vector3()
const span = new Vector3()
const previous = new Vector3()

/** Runs the ball of fluid that two sculpted hands hold between them. */
export class TwinOrb {
  private flight = 0
  private rest = 0
  private readonly swing = new Vector3()

  update(orb: Orb, points: readonly ForcePoint[], dt: number, simDt: number): void {
    const [a, b] = points
    span.subVectors(b.position, a.position)
    const distance = span.length()
    const hands = Math.min(a.sculpt, b.sculpt) * (1 - Math.max(a.charge, b.charge))
    const flying = this.flight > 0
    this.rest = Math.max(this.rest - dt, 0)
    const held =
      !flying &&
      this.rest === 0 &&
      hands > 0.6 &&
      distance > 1e-3 &&
      distance < (orb.strength > 0 ? ORB_SNAP : ORB_REACH)

    orb.burst *= Math.exp(-simDt * BURST_DECAY)
    if (orb.burst < 0.004) orb.burst = 0
    orb.spin = SPIN * (1 + (SPIN_SQUEEZE - 1) * MathUtils.clamp(1 - Math.min(orb.length, orb.radius) / REST_SIZE, 0, 1))
    orb.turn = orb.strength > 0 ? orb.turn + orb.spin * simDt : 0
    // Arcs run from the fingertips to the ball for as long as the hands hold it.
    orb.arcs += ((held ? orb.strength : 0) - orb.arcs) * (1 - Math.exp(-dt * ARC_RATE))
    this.swing.multiplyScalar(Math.exp(-dt * SWING_DECAY))

    if (flying) {
      this.flight -= simDt
      orb.position.addScaledVector(orb.velocity, simDt)
      orb.velocity.multiplyScalar(Math.exp(-simDt * THROW_DRAG))
      // In flight it pulls itself back into a sphere.
      const ease = 1 - Math.exp(-simDt * 6)
      orb.length += (REST_SIZE * 0.8 - orb.length) * ease
      orb.radius += (REST_SIZE * 0.8 - orb.radius) * ease
      orb.strength = Math.min(orb.strength + dt * FORM_RATE, 1)
      if (this.flight <= 0 || orb.position.length() >= THROW_RANGE) this.end(orb, 1)
      return
    }

    const formed = orb.strength > 0.5
    const swung = formed && this.swing.length() > THROW_SPEED
    if (!held) {
      if (orb.strength === 0) return
      if (swung) this.fling(orb)
      // Drawn apart until it snapped, or let go of: either way it comes apart in a puff
      // rather than being left behind as a lump. One that had barely formed just goes.
      else this.end(orb, !formed ? 0 : hands > 0.6 ? SNAP_BURST : DROP_BURST)
      return
    }

    midpoint.addVectors(a.position, b.position).multiplyScalar(0.5)
    previous.copy(orb.position)
    // A ball that is just forming starts between the hands instead of flying there.
    if (orb.strength === 0) {
      orb.position.copy(midpoint)
      orb.velocity.set(0, 0, 0)
      this.swing.set(0, 0, 0)
    } else {
      orb.position.lerp(midpoint, 1 - Math.exp(-dt * FOLLOW_RATE))
      previous.subVectors(orb.position, previous).divideScalar(Math.max(dt, 1e-4))
      orb.velocity.lerp(previous, 1 - Math.exp(-dt * VELOCITY_RATE))
      if (orb.velocity.lengthSq() > this.swing.lengthSq()) this.swing.copy(orb.velocity)
    }
    orb.axis.copy(span).divideScalar(distance)
    // Up to its rest size the ball is a sphere that fills the gap; drawn out farther,
    // it stretches along the axis and thins across it, keeping its volume.
    const half = MathUtils.clamp(distance / 2 - HAND_ROOM, MIN_SIZE, MAX_LENGTH)
    orb.length = half
    orb.radius = half <= REST_SIZE ? half : REST_SIZE * Math.sqrt(REST_SIZE / half)
    orb.strength = Math.min(orb.strength + dt * FORM_RATE, 1)
    if (swung && orb.velocity.length() < RELEASE * this.swing.length()) this.fling(orb)
  }

  /** Sends the ball flying on at the speed of the swing. */
  private fling(orb: Orb): void {
    this.flight = THROW_SECONDS
    orb.velocity.copy(this.swing)
    this.swing.set(0, 0, 0)
  }

  private end(orb: Orb, burst: number): void {
    this.flight = 0
    this.rest = REST_SECONDS
    this.swing.set(0, 0, 0)
    orb.burst = burst
    orb.strength = 0
  }
}
