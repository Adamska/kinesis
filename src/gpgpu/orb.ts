import { Vector2, Vector3, Vector4 } from 'three'

/**
 * A ball of fluid held between two sculpted hands. It fills the space between the
 * palms: pressing them together squeezes it small and hot, drawing them apart
 * stretches it, and letting go of it while it moves throws it.
 */
export interface Orb {
  position: Vector3
  velocity: Vector3
  /** Unit direction from one palm to the other, along which the ball stretches. */
  axis: Vector3
  /** Half the ball's length along its axis, and its radius across it. */
  length: number
  radius: number
  /** How firmly the ball holds its particles, from 0 to 1. */
  strength: number
  /** Burst of a ball coming apart, decaying from 1 to 0. */
  burst: number
  /** Angle the ball has turned about its axis, and how fast it turns, in radians. */
  turn: number
  spin: number
  /** How strongly arcs of light run from the fingertips to the ball, from 0 to 1. */
  arcs: number
}

export function createOrb(): Orb {
  return {
    position: new Vector3(),
    velocity: new Vector3(),
    axis: new Vector3(1, 0, 0),
    length: 0.3,
    radius: 0.3,
    strength: 0,
    burst: 0,
    turn: 0,
    spin: 0,
    arcs: 0,
  }
}

/** Uniforms of orb.glsl. */
export function createOrbUniforms() {
  return {
    // xyz = center, w = strength.
    uOrb: { value: new Vector4() },
    // xyz = axis, w = half length along it.
    uOrbAxis: { value: new Vector4(1, 0, 0, 0.3) },
    // xyz = velocity, w = radius across the axis.
    uOrbMotion: { value: new Vector4(0, 0, 0, 0.3) },
    uOrbBurst: { value: 0 },
    // x = angle turned, y = turning rate.
    uOrbTurn: { value: new Vector2() },
  }
}

export function bindOrb(uniforms: ReturnType<typeof createOrbUniforms>, orb: Orb): void {
  uniforms.uOrb.value.set(orb.position.x, orb.position.y, orb.position.z, orb.strength)
  uniforms.uOrbAxis.value.set(orb.axis.x, orb.axis.y, orb.axis.z, orb.length)
  uniforms.uOrbMotion.value.set(orb.velocity.x, orb.velocity.y, orb.velocity.z, orb.radius)
  uniforms.uOrbBurst.value = orb.burst
  uniforms.uOrbTurn.value.set(orb.turn, orb.spin)
}
