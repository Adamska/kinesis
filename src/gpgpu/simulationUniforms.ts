import { Vector2, Vector3, Vector4, type Texture } from 'three'
import { FORCE_POINT_COUNT, type ForceField } from './forceField'
import { HAND_SAMPLE_SIZE, HAND_VERTEX_WIDTH, type HandSurface } from './handShape'
import { HAND_STREAMS } from './handStreams'
import { LANDMARK_COUNT } from '../vision/handTopology'
import { bindOrb, createOrbUniforms } from './orb'

const vectors = (): Vector3[] => Array.from({ length: FORCE_POINT_COUNT }, () => new Vector3())
const drives = (): Vector4[] => Array.from({ length: FORCE_POINT_COUNT }, () => new Vector4())

export const FORCE_DEFINES = {
  FORCE_COUNT: FORCE_POINT_COUNT,
  HAND_VERTEX_WIDTH,
  HAND_SAMPLE_SIZE,
  HAND_STREAMS,
  HAND_JOINTS: LANDMARK_COUNT,
}

/** Uniforms of handVolume.glsl. */
function createHandJointUniforms() {
  return {
    uHandPalm: { value: Array.from({ length: FORCE_POINT_COUNT }, () => 1) },
    uHandJoints: { value: Array.from({ length: FORCE_POINT_COUNT * LANDMARK_COUNT }, () => new Vector3()) },
  }
}

/** Uniforms of handSurface.glsl and handVolume.glsl. */
export function createHandUniforms() {
  return {
    ...createHandJointUniforms(),
    uHandVertices: { value: null as Texture | null },
    uHandSamples: { value: null as Texture | null },
    uHandStreams: { value: null as Texture | null },
    uHandRows: { value: 0 },
    uHandFlow: { value: Array.from({ length: FORCE_POINT_COUNT }, () => new Vector2()) },
    uHandSide: { value: Array.from({ length: FORCE_POINT_COUNT }, () => 1) },
  }
}

export function bindHandJoints(
  uniforms: ReturnType<typeof createHandJointUniforms>,
  surface: HandSurface | null,
): void {
  surface?.hands.forEach((hand, index) => {
    uniforms.uHandPalm.value[index] = hand.palm
    hand.joints.forEach((joint, i) => uniforms.uHandJoints.value[index * LANDMARK_COUNT + i].copy(joint))
  })
}

export function bindHands(uniforms: ReturnType<typeof createHandUniforms>, surface: HandSurface | null): void {
  if (!surface) return
  uniforms.uHandVertices.value = surface.vertices
  uniforms.uHandSamples.value = surface.samples
  uniforms.uHandStreams.value = surface.streams
  uniforms.uHandRows.value = surface.rows
  surface.hands.forEach((hand, index) => {
    uniforms.uHandFlow.value[index].set(hand.flow, hand.previousFlow)
    uniforms.uHandSide.value[index] = hand.side
  })
  bindHandJoints(uniforms, surface)
}

export function createForceUniforms() {
  return {
    uPosition: { value: null as Texture | null },
    uVelocity: { value: null as Texture | null },
    uDelta: { value: 0 },
    uForcePosition: { value: vectors() },
    uForceDrive: { value: drives() },
    uForceCharge: { value: drives() },
    uEmbers: { value: 0 },
    ...createOrbUniforms(),
  }
}

export function createPositionUniforms() {
  return createForceUniforms()
}

/** Uniforms of the pass that stirs the fluid (see FluidGrid.ts). */
export function createFluidUniforms() {
  return {
    uFluid: { value: null as Texture | null },
    uCarried: { value: null as Texture | null },
    uCurl: { value: null as Texture | null },
    uDelta: { value: 0 },
    uForcePosition: { value: vectors() },
    uForceVelocity: { value: vectors() },
    uForceAxis: { value: vectors() },
    uForceDrive: { value: drives() },
    uHandJointVelocities: { value: Array.from({ length: FORCE_POINT_COUNT * LANDMARK_COUNT }, () => new Vector3()) },
    ...createHandJointUniforms(),
    ...createOrbUniforms(),
  }
}

export function createVelocityUniforms() {
  return {
    ...createForceUniforms(),
    uFluid: { value: null as Texture | null },
    uTime: { value: 0 },
    uTurbulence: { value: 1 },
    uWorld: { value: new Vector4(1, 1, 0, 0) },
    uWorldStretch: { value: new Vector3(1, 1, 1) },
    uForceAxis: { value: vectors() },
    ...createHandUniforms(),
    uHandVelocities: { value: null as Texture | null },
    uHandJointVelocities: { value: Array.from({ length: FORCE_POINT_COUNT * LANDMARK_COUNT }, () => new Vector3()) },
  }
}

export type ForceUniforms = ReturnType<typeof createForceUniforms>
export type VelocityUniforms = ReturnType<typeof createVelocityUniforms>

/** Writes each point's drive (pinch, impulse, unused, sculpt) into a uniform array. */
export function bindForceDrive(drive: Vector4[], forces: ForceField): void {
  forces.points.forEach((point, index) => drive[index].set(point.pinch, point.impulse, 0, point.sculpt))
}

/** Writes each point's overload (charge, pulse, blast, implode) into a uniform array. */
export function bindForceCharge(charge: Vector4[], forces: ForceField): void {
  forces.points.forEach((point, index) => charge[index].set(point.charge, point.pulse, point.blast, point.implode))
}

export function bindForces(uniforms: ForceUniforms, forces: ForceField): void {
  bindForceDrive(uniforms.uForceDrive.value, forces)
  bindForceCharge(uniforms.uForceCharge.value, forces)
  forces.points.forEach((point, index) => uniforms.uForcePosition.value[index].copy(point.position))
  bindOrb(uniforms, forces.orb)
}

export function bindForceMotion(uniforms: VelocityUniforms, forces: ForceField): void {
  forces.points.forEach((point, index) => uniforms.uForceAxis.value[index].copy(point.axis))
  const surface = forces.handSurface
  bindHands(uniforms, surface)
  uniforms.uHandVelocities.value = surface?.velocities ?? null
  bindHandMotion(uniforms, surface)
}

export function bindFluidForces(uniforms: ReturnType<typeof createFluidUniforms>, forces: ForceField): void {
  forces.points.forEach((point, index) => {
    uniforms.uForcePosition.value[index].copy(point.position)
    uniforms.uForceVelocity.value[index].copy(point.velocity)
    uniforms.uForceAxis.value[index].copy(point.axis)
  })
  bindForceDrive(uniforms.uForceDrive.value, forces)
  bindHandJoints(uniforms, forces.handSurface)
  bindHandMotion(uniforms, forces.handSurface)
  bindOrb(uniforms, forces.orb)
}

function bindHandMotion(uniforms: { uHandJointVelocities: { value: Vector3[] } }, surface: HandSurface | null): void {
  surface?.hands.forEach((hand, index) =>
    hand.velocities.forEach((velocity, i) =>
      uniforms.uHandJointVelocities.value[index * LANDMARK_COUNT + i].copy(velocity),
    ),
  )
}
