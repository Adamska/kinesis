import { MathUtils, Matrix4, Quaternion, Vector3, type Camera } from 'three'
import { FORCE_POINT_COUNT } from '../gpgpu/forceField'
import { MAX_TIME_STEP } from '../gpgpu/SimulationEngine'
import { STREAM_STEP } from '../gpgpu/handStreams'
import {
  boneFrame,
  createSurface,
  HAND_VERTEX_WIDTH,
  loadHandModel,
  type HandBone,
  type HandModel,
  type HandRest,
  type HandState,
  type HandSurface,
} from '../gpgpu/handShape'
import type { TrackedHand } from '../store/useSimulationStore'
import { HandGlide, POSE_GLIDE } from '../vision/HandGlide'
import { Landmark, LANDMARK_COUNT, MOTION_CURL, MOTION_POSE } from '../vision/handTopology'

// World length of the palm, wrist to middle knuckle. The hand is drawn at a fixed
// size, slightly larger when it is closer, so it always fits inside the cloud.
const PALM_LENGTH = 0.8
const DEPTH_SCALE = 0.2
// Liquid on the hand runs down it under gravity, in stream points per second when the
// hand is upright, and never quite stops when it lies flat.
const FLOW_SPEED = 16
const FLOW_BIAS = 0.25
// It lags behind the hand's own motion too: share of the palm's speed along the hand
// that the liquid slips by.
const FLOW_SLOSH = 0.35
const FLOW_MAX_SPEED = 45
const FLOW_RATE = 6
// MediaPipe tends to report the thumb splayed far out of the palm. Its metacarpal
// follows the measured direction closely but within a limit from the model's rest, so
// the base of the thumb stays attached instead of tearing away.
const THUMB_FOLLOW = 0.9
const THUMB_MAX_SWING = MathUtils.degToRad(50)
// Lengthens the thumb metacarpal along its own axis, from the base of the thumb out.
// The model's joints were placed by MediaPipe itself, so its thumb already has the
// proportions the landmarks measure and needs no stretch.
const THUMB_BASE_STRETCH = 1

// Bend of each finger joint from the one before it, knuckle first: how far it goes in a
// closed fist, and the least and most it can do. A direction the detector gets wrong is
// brought back within what a hand can do.
const FIST_BENDS = [82, 98, 55].map(MathUtils.degToRad)
const LEAST_BENDS = [-25, -4, -6].map(MathUtils.degToRad)
const MOST_BENDS = [95, 112, 80].map(MathUtils.degToRad)
// Most a finger leans sideways, as the sine of the angle.
const MOST_LEAN = 0.4

// Where the thumb lies in a fist, joint by joint: the landmark it moves, the finger
// segment it heads for, how far along that segment, and how far off it in palm lengths.
const THUMB_FOLD = [
  [2, 5, 0.6, 0.54],
  [3, 6, 0.75, 0.2],
  [4, 10, 0.9, 0.2],
] as const

const PALM: HandBone = { from: Landmark.WRIST, to: Landmark.MIDDLE_MCP, thumb: false }
// Joints carried rigidly by the palm: the wrist, the base of the thumb and the knuckles.
const PALM_JOINTS = [Landmark.WRIST, 1, Landmark.INDEX_MCP, Landmark.MIDDLE_MCP, 13, Landmark.PINKY_MCP] as const
/** First joint of the thumb and of each finger; three more follow it. */
const CHAIN_BASES = [1, Landmark.INDEX_MCP, Landmark.MIDDLE_MCP, 13, Landmark.PINKY_MCP] as const
const FINGER_KNUCKLES = [Landmark.INDEX_MCP, Landmark.MIDDLE_MCP, 13, Landmark.PINKY_MCP] as const

const direction = new Vector3()
/** Direction the posed palm faces. */
const facing = new Vector3()
const inward = new Vector3()
const sideways = new Vector3()
const thumbPlace = new Vector3()
const foldedThumb = new Vector3()
const restDirection = new Vector3()
const palmCenter = new Vector3()
const frame = new Matrix4()
const scaling = new Matrix4()
const stretched = new Matrix4()
const rigid = new Matrix4()
const swing = new Quaternion()
const correction = new Quaternion()
const identity = new Quaternion()

/**
 * Poses a rigged, realistic hand model like the tracked hand and writes its skinned
 * surface into the texture the velocity pass reads.
 *
 * The palm moves as one rigid block, as the metacarpals of a real hand do: only its
 * orientation comes from the landmarks, and the wrist, the base of the thumb and the
 * knuckles keep the model's layout. The fingers and the thumb are then rebuilt by
 * forward kinematics: each phalanx takes its direction from the landmarks but keeps
 * the model's length (the thumb metacarpal slightly lengthened), so the hand bends like the user's while staying anatomically
 * proportioned and connected. Each vertex follows its bones by linear blend skinning.
 */
export class HandSculptor {
  private model: HandModel | null = null
  private surface: HandSurface | null = null
  private readonly flowSpeeds = Array.from({ length: FORCE_POINT_COUNT }, () => FLOW_SPEED)
  private readonly primed: boolean[] = Array.from({ length: FORCE_POINT_COUNT }, () => false)
  private readonly joints = Array.from({ length: LANDMARK_COUNT }, () => new Vector3())
  private readonly measured = Array.from({ length: LANDMARK_COUNT }, () => new Vector3())
  private readonly glides = Array.from({ length: FORCE_POINT_COUNT }, () => new HandGlide(LANDMARK_COUNT * 3, POSE_GLIDE))
  private readonly offsets = new Float64Array(LANDMARK_COUNT * 3)
  private skinning: Matrix4[] = []
  private thumbBase = -1

  get ready(): boolean {
    return this.surface !== null
  }

  /** Starts loading the model; resolves with the GPU surface once it is ready. */
  prepare(onReady: (surface: HandSurface) => void): void {
    if (this.model) return
    loadHandModel().then(
      (model) => {
        if (this.model) return
        this.model = model
        this.skinning = model.bones.map(() => new Matrix4())
        this.thumbBase = model.bones.findIndex((bone) => bone.from === 1 && bone.to === 2)
        this.surface = createSurface(model)
        onReady(this.surface)
      },
      (error: unknown) => console.warn('Hand model unavailable; sculpting is disabled.', error),
    )
  }

  /** Marks a hand's pose as stale, so it snaps to the next pose it is given. */
  reset(index: number): void {
    this.primed[index] = false
  }

  update(index: number, hand: TrackedHand, center: Vector3, camera: Camera, now: number, dt: number): void {
    const { model, surface } = this
    if (!model || !surface) return
    const snap = !this.primed[index]
    this.primed[index] = true
    const { motion } = hand
    const depth = motion[2]

    const rest = hand.left ? model.left : model.right
    const scale = (PALM_LENGTH * (1 + DEPTH_SCALE * depth)) / model.palmLength
    const { joints, measured } = this
    for (let landmark = 0; landmark < LANDMARK_COUNT; landmark++) {
      measured[landmark].fromArray(motion, MOTION_POSE + landmark * 3).applyQuaternion(camera.quaternion)
    }

    scaling.makeScale(scale, scale, scale)
    this.placePalm(rest, model.palmBone)

    // Thumb: the metacarpal swings part of the way toward its measured direction; the
    // whole chain turns with it, so the bends at its joints are kept as measured.
    this.restDirection(rest.joints, 1, 2)
    if (this.measuredDirection(1, 2)) {
      swing.setFromUnitVectors(restDirection, direction)
      const angle = 2 * Math.acos(MathUtils.clamp(swing.w, -1, 1))
      const follow = angle * THUMB_FOLLOW > THUMB_MAX_SWING ? THUMB_MAX_SWING / angle : THUMB_FOLLOW
      swing.slerpQuaternions(identity, swing, follow)
      correction.setFromUnitVectors(direction, restDirection.applyQuaternion(swing))
    } else correction.identity()
    this.place(rest.joints, 2, 1, scale * THUMB_BASE_STRETCH, correction)
    for (let landmark = 3; landmark <= 4; landmark++) this.place(rest.joints, landmark, landmark - 1, scale, correction)

    // Fingers: each phalanx follows its measured direction from the rigid knuckle, as
    // far as its joint allows.
    FINGER_KNUCKLES.forEach((knuckle, finger) => {
      this.bendFinger(rest.joints, knuckle, MathUtils.clamp(motion[MOTION_CURL + finger], 0, 1), scale)
    })

    this.foldThumb(rest.joints, Math.min(motion[MOTION_CURL], motion[MOTION_CURL + 1]), scale)

    if (snap) this.glides[index].reset()
    this.glide(this.glides[index], rest, model.palmBone, scale, now)

    // The palm center sits on the force point that follows the hand.
    palmCenter.addVectors(joints[Landmark.WRIST], joints[Landmark.MIDDLE_MCP]).multiplyScalar(0.5)
    palmCenter.subVectors(center, palmCenter)
    for (const joint of joints) joint.add(palmCenter)

    // Skinning matrix of each bone: out of its rest frame, scaled, into its posed frame.
    // The rest frame's y runs along the bone, so stretching y lengthens the thumb base.
    stretched.makeScale(scale, scale * THUMB_BASE_STRETCH, scale)
    model.bones.forEach((bone, k) => {
      const boneScaling = k === this.thumbBase ? stretched : scaling
      this.skinning[k].multiplyMatrices(boneFrame(joints, bone, frame), boneScaling).multiply(rest.inverseFrames[k])
    })

    const data = surface.vertices.image.data as Float32Array
    const velocities = surface.velocities.image.data as Float32Array
    // Per simulation second: on a slow frame the simulation advances by at most
    // MAX_TIME_STEP, and the particles must still cover the skin's whole displacement.
    const step = Math.min(dt, MAX_TIME_STEP)

    const state = surface.hands[index]
    joints.forEach((joint, landmark) => {
      if (snap) state.velocities[landmark].set(0, 0, 0)
      else state.velocities[landmark].subVectors(joint, state.joints[landmark]).divideScalar(step)
      state.joints[landmark].copy(joint)
    })
    state.palm = scale * model.palmLength
    state.facing.copy(facing)
    state.side = hand.left ? -1 : 1
    this.runLiquid(index, state, step)

    const start = index * surface.rows * HAND_VERTEX_WIDTH * 4
    const { boneIndices, boneWeights, vertexCount } = model
    const vertices = rest.vertices
    for (let vertex = 0; vertex < vertexCount; vertex++) {
      const x = vertices[vertex * 3]
      const y = vertices[vertex * 3 + 1]
      const z = vertices[vertex * 3 + 2]
      let px = 0
      let py = 0
      let pz = 0
      for (let slot = 0; slot < 4; slot++) {
        const weight = boneWeights[vertex * 4 + slot]
        if (weight === 0) continue
        const e = this.skinning[boneIndices[vertex * 4 + slot]].elements
        px += weight * (e[0] * x + e[4] * y + e[8] * z + e[12])
        py += weight * (e[1] * x + e[5] * y + e[9] * z + e[13])
        pz += weight * (e[2] * x + e[6] * y + e[10] * z + e[14])
      }
      const texel = start + vertex * 4
      velocities[texel] = snap ? 0 : (px - data[texel]) / step
      velocities[texel + 1] = snap ? 0 : (py - data[texel + 1]) / step
      velocities[texel + 2] = snap ? 0 : (pz - data[texel + 2]) / step
      data[texel] = px
      data[texel + 1] = py
      data[texel + 2] = pz
    }
    surface.vertices.needsUpdate = true
    surface.velocities.needsUpdate = true
  }

  /** Lays the palm, out of the model's frame and scaled, into the measured one, as one block. */
  private placePalm(rest: HandRest, palmBone: number): void {
    rigid.multiplyMatrices(boneFrame(this.measured, PALM, frame), scaling).multiply(rest.inverseFrames[palmBone])
    facing.copy(rest.palm).transformDirection(rigid)
    for (const landmark of PALM_JOINTS) this.joints[landmark].copy(rest.joints[landmark]).applyMatrix4(rigid)
  }

  /**
   * Smooths the finished pose over time. It has to be the last step: a hand turning through
   * its edge, or a finger folding into a fist, can swing by half a palm from one frame to
   * the next however smoothly the landmarks move. The smoothed joints only give directions,
   * and every bone keeps its length.
   */
  private glide(glide: HandGlide, rest: HandRest, palmBone: number, scale: number, now: number): void {
    const { joints, measured, offsets } = this
    const wrist = joints[Landmark.WRIST]
    joints.forEach((joint, landmark) => direction.subVectors(joint, wrist).toArray(offsets, landmark * 3))
    glide.apply(offsets, now)
    measured.forEach((joint, landmark) => joint.fromArray(offsets, landmark * 3))
    this.placePalm(rest, palmBone)
    correction.identity()
    for (const base of CHAIN_BASES) {
      for (let landmark = base + 1; landmark <= base + 3; landmark++) {
        this.place(rest.joints, landmark, landmark - 1, scale, correction)
      }
    }
  }

  /** Stills a hand that is no longer posed, while its particles let go of it. */
  rest(index: number): void {
    const { surface } = this
    if (!surface) return
    const block = surface.rows * HAND_VERTEX_WIDTH * 4
    ;(surface.velocities.image.data as Float32Array).fill(0, index * block, (index + 1) * block)
    surface.velocities.needsUpdate = true
    const state = surface.hands[index]
    for (const velocity of state.velocities) velocity.set(0, 0, 0)
    state.previousFlow = state.flow
  }

  /** Advances the liquid along its streams, which run from the fingertips to the wrist. */
  private runLiquid(index: number, state: HandState, step: number): void {
    direction.subVectors(state.joints[Landmark.WRIST], state.joints[Landmark.MIDDLE_MCP]).normalize()
    const pull = MathUtils.clamp(-direction.y + FLOW_BIAS, -1, 1) * FLOW_SPEED
    const slosh = (state.velocities[Landmark.MIDDLE_MCP].dot(direction) * FLOW_SLOSH) / (STREAM_STEP * state.palm)
    const target = MathUtils.clamp(pull - slosh, -FLOW_MAX_SPEED, FLOW_MAX_SPEED)
    this.flowSpeeds[index] += (target - this.flowSpeeds[index]) * (1 - Math.exp(-step * FLOW_RATE))
    state.previousFlow = state.flow
    state.flow += this.flowSpeeds[index] * step
  }

  /**
   * Poses a finger as a chain of hinges. Each measured direction is split into a bend
   * toward the palm, held within the joint's range, and a lean to the side. As `curl`
   * rises to 1 both give way to those of a closed fist, whatever the detector reports.
   */
  private bendFinger(restJoints: readonly Vector3[], knuckle: number, curl: number, scale: number): void {
    this.restDirection(restJoints, knuckle, knuckle + 1)
    inward.copy(facing)
    inward.addScaledVector(restDirection, -inward.dot(restDirection)).normalize()
    sideways.crossVectors(restDirection, inward)
    let bend = 0
    let fist = 0
    for (let joint = 0; joint < 3; joint++) {
      const landmark = knuckle + joint + 1
      let next = bend
      let lean = 0
      if (this.measuredDirection(landmark - 1, landmark)) {
        next = Math.atan2(direction.dot(inward), direction.dot(restDirection))
        // A bend builds up over the joints past half a turn, but never far backward.
        if (next < -Math.PI / 3) next += 2 * Math.PI
        lean = MathUtils.clamp(direction.dot(sideways), -MOST_LEAN, MOST_LEAN)
      }
      next = MathUtils.clamp(next, bend + LEAST_BENDS[joint], bend + MOST_BENDS[joint])
      fist += FIST_BENDS[joint]
      bend = MathUtils.lerp(next, fist, curl)
      lean *= 1 - curl
      const flat = Math.sqrt(1 - lean * lean)
      direction
        .copy(restDirection)
        .multiplyScalar(Math.cos(bend) * flat)
        .addScaledVector(inward, Math.sin(bend) * flat)
        .addScaledVector(sideways, lean)
      const length = scale * restJoints[landmark].distanceTo(restJoints[landmark - 1])
      this.joints[landmark].copy(this.joints[landmark - 1]).addScaledVector(direction, length)
    }
  }

  /**
   * Lays the thumb across the fingers as `curl`, that of the index and the middle finger,
   * rises to 1. In a fist the detector guesses where the thumb is, often inside a finger.
   */
  private foldThumb(restJoints: readonly Vector3[], curl: number, scale: number): void {
    const fold = MathUtils.smoothstep(curl, 0, 1)
    if (fold === 0) return
    const { joints } = this
    const palm = scale * restJoints[Landmark.WRIST].distanceTo(restJoints[Landmark.MIDDLE_MCP])
    THUMB_FOLD.forEach(([landmark, over, along, lift]) => {
      const length = scale * restJoints[landmark].distanceTo(restJoints[landmark - 1])
      const measured = direction.subVectors(joints[landmark], joints[landmark - 1]).normalize()
      thumbPlace.lerpVectors(joints[over], joints[over + 1], along).addScaledVector(facing, lift * palm)
      thumbPlace.sub(joints[landmark - 1]).normalize()
      measured.lerp(thumbPlace, fold).normalize()
      foldedThumb.copy(joints[landmark - 1]).addScaledVector(measured, length)
      // The joints further out come along, so each keeps its own direction until its turn.
      thumbPlace.subVectors(foldedThumb, joints[landmark])
      for (let tip = landmark; tip <= Landmark.THUMB_TIP; tip++) joints[tip].add(thumbPlace)
    })
  }

  /** Unit direction of the measured segment into `direction`; false when degenerate. */
  private measuredDirection(from: number, to: number): boolean {
    direction.subVectors(this.measured[to], this.measured[from])
    if (direction.lengthSq() < 1e-12) return false
    direction.normalize()
    return true
  }

  /** Unit direction of the rest segment, carried by the rigid palm, into `restDirection`. */
  private restDirection(restJoints: readonly Vector3[], from: number, to: number): void {
    restDirection.subVectors(restJoints[to], restJoints[from]).transformDirection(rigid)
  }

  /** Places a joint at the model's bone length from its parent, along the measured direction. */
  private place(restJoints: readonly Vector3[], landmark: number, parent: number, scale: number, turn: Quaternion): void {
    if (this.measuredDirection(parent, landmark)) direction.applyQuaternion(turn)
    else {
      this.restDirection(restJoints, parent, landmark)
      direction.copy(restDirection)
    }
    const length = scale * restJoints[landmark].distanceTo(restJoints[parent])
    this.joints[landmark].copy(this.joints[parent]).addScaledVector(direction, length)
  }
}
