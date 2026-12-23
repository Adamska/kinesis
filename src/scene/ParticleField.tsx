import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  type Texture,
} from 'three'
import { PALETTES, type CosinePalette, type WorldMotion } from '../config/palettes'
import { quality } from '../config/quality'
import { REFERENCE_COUNT } from '../config/density'
import { FORCE_POINT_COUNT } from '../gpgpu/forceField'
import { bindOrb, createOrbUniforms } from '../gpgpu/orb'
import { SimulationEngine } from '../gpgpu/SimulationEngine'
import { bindForceCharge, bindForceDrive, bindHands, createHandUniforms, FORCE_DEFINES } from '../gpgpu/simulationUniforms'
import { ForceDirector } from '../input/ForceDirector'
import { intro } from '../input/Intro'
import particleFragment from '../shaders/particle.frag?raw'
import handSurface from '../shaders/handSurface.glsl?raw'
import handVolume from '../shaders/handVolume.glsl?raw'
import orbShader from '../shaders/orb.glsl?raw'
import particleVertex from '../shaders/particle.vert?raw'
import sculpt from '../shaders/sculpt.glsl?raw'
import shadow from '../shaders/shadow.glsl?raw'
import { advanceCinema, cinema } from '../store/cinema'
import { simulationBridge, useSimulationStore } from '../store/useSimulationStore'
import { createShadowUniforms, ShadowVolume } from './ShadowVolume'

const PARTICLE_SIZE = 0.022
const PALETTE_BLEND_RATE = 4
// The currents take longer to change their ways than the light its color.
const WORLD_BLEND_RATE = 1.2
const FRAME_TIME_SMOOTHING = 0.05
// Loud passages from the microphone stir the field harder.
const AUDIO_TURBULENCE_GAIN = 1.6
// Blur radius per world unit of distance from the focal plane.
const APERTURE = 0.004
const FOCUS_RATE = 3
const SHADOW_RATE = 2.5
// The light at the heart of a force point: how brightly a pinch well, a sculpted hand, a
// charging fist and a collapsing one shine, and how far in front of the palm it floats,
// in palm lengths.
const CORE_PINCH = 0.7
const CORE_HAND = 0.6
const CORE_CHARGE = 1.5
const CORE_IMPLODE = 3
const CORE_LIFT = 0.42

const scratch = new Vector3()

function createParticleGeometry(size: number): BufferGeometry {
  const count = size * size
  const references = new Float32Array(count * 3)
  for (let index = 0; index < count; index++) {
    references[index * 3] = ((index % size) + 0.5) / size
    references[index * 3 + 1] = (Math.floor(index / size) + 0.5) / size
    references[index * 3 + 2] = Math.random()
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(references, 3))
  return geometry
}

// The motion of the world on screen, which eases over to that of a newly chosen one.
const motion: { -readonly [K in keyof WorldMotion]: WorldMotion[K] extends number ? number : number[] } = {
  ...PALETTES[useSimulationStore.getState().palette].motion,
  stretch: [...PALETTES[useSimulationStore.getState().palette].motion.stretch],
}

function easeWorld(target: WorldMotion, delta: number): WorldMotion {
  const blend = 1 - Math.exp(-delta * WORLD_BLEND_RATE)
  motion.flow += (target.flow - motion.flow) * blend
  motion.grain += (target.grain - motion.grain) * blend
  motion.pace += (target.pace - motion.pace) * blend
  motion.lift += (target.lift - motion.lift) * blend
  target.stretch.forEach((scale, axis) => (motion.stretch[axis] += (scale - motion.stretch[axis]) * blend))
  return motion as unknown as WorldMotion
}

function createParticleUniforms(palette: CosinePalette, size: number) {
  // Additive blending sums every sprite, so denser grids draw each particle dimmer
  // and slightly smaller to keep the cloud's overall exposure close to the reference.
  const ratio = REFERENCE_COUNT / (size * size)
  return {
    uDensityGain: { value: Math.min(ratio ** 0.6, 1.4) },
    uPositions: { value: null as Texture | null },
    uVelocities: { value: null as Texture | null },
    uResolution: { value: new Vector2(1, 1) },
    uParticleSize: { value: PARTICLE_SIZE * Math.min(ratio ** 0.2, 1.1) },
    uFocusDistance: { value: 5 },
    uAperture: { value: APERTURE },
    uStateSize: { value: size },
    uForceDrive: { value: Array.from({ length: FORCE_POINT_COUNT }, () => new Vector4()) },
    uForcePosition: { value: Array.from({ length: FORCE_POINT_COUNT }, () => new Vector3()) },
    uForceCharge: { value: Array.from({ length: FORCE_POINT_COUNT }, () => new Vector4()) },
    uEmbers: { value: 0 },
    uTime: { value: 0 },
    uExposure: { value: 1 },
    uBody: { value: 0 },
    uCore: { value: Array.from({ length: FORCE_POINT_COUNT }, () => new Vector4()) },
    ...createShadowUniforms(),
    ...createOrbUniforms(),
    ...createHandUniforms(),
    uPaletteA: { value: new Vector3(...palette.a) },
    uPaletteB: { value: new Vector3(...palette.b) },
    uPaletteC: { value: new Vector3(...palette.c) },
    uPaletteD: { value: new Vector3(...palette.d) },
  }
}

export function ParticleField({ size }: { size: number }) {
  const gl = useThree((state) => state.gl)
  const engineRef = useRef<SimulationEngine | null>(null)
  const frameTime = useRef(1 / 60)
  const frameAt = useRef<number | null>(null)
  const volumeTurn = useRef(0)
  const director = useMemo(() => new ForceDirector(), [])

  const { geometry, material, uniforms } = useMemo(() => {
    const uniforms = createParticleUniforms(PALETTES[useSimulationStore.getState().palette], size)
    const material = new ShaderMaterial({
      vertexShader: `#define SHADOW_RECEIVER\n${sculpt}\n${handSurface}\n${handVolume}\n${shadow}\n${orbShader}\n${particleVertex}`,
      fragmentShader: particleFragment,
      uniforms,
      defines: FORCE_DEFINES,
      blending: AdditiveBlending,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    })
    return { geometry: createParticleGeometry(size), material, uniforms }
  }, [size])

  useEffect(() => {
    const engine = new SimulationEngine(gl, size, intro.compact)
    engineRef.current = engine
    return () => {
      engineRef.current = null
      engine.dispose()
    }
  }, [gl, size])

  useEffect(() => director.pointer.attach(gl.domElement), [director, gl])

  const volumes = useMemo(
    () => [new ShadowVolume(geometry, size, 'light'), new ShadowVolume(geometry, size, 'eye')],
    [geometry, size],
  )
  useEffect(() => () => volumes.forEach((volume) => volume.dispose()), [volumes])

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame((state) => {
    const engine = engineRef.current
    if (!engine) return
    // The time this frame belongs to on the screen. By the clock it runs up to a whole
    // refresh later, by a different amount each time, and an even movement would be drawn
    // uneven.
    const now = Number(document.timeline.currentTime ?? performance.now())
    const delta = Math.max(now - (frameAt.current ?? now), 0) / 1000
    frameAt.current = now
    const { palette, turbulence } = useSimulationStore.getState()

    // A frozen or slowed moment only slows the simulation: hands, camera and interface
    // keep running in real time.
    const simulated = advanceCinema(Math.min(delta, 0.1), director.implode)
    director.update(now, delta, simulated, state.camera)
    engine.step(simulated, {
      forces: simulationBridge,
      turbulence: turbulence * (1 + AUDIO_TURBULENCE_GAIN * simulationBridge.audioLevel),
      world: easeWorld(PALETTES[palette].motion, delta),
      fluid: quality.fluid,
      embers: cinema.embers,
    })
    uniforms.uEmbers.value = cinema.embers
    uniforms.uTime.value += Math.min(delta, 0.1)
    uniforms.uExposure.value = cinema.exposure * (1 - 0.3 * cinema.hush)

    uniforms.uPositions.value = engine.positionTexture
    uniforms.uVelocities.value = engine.velocityTexture
    bindForceDrive(uniforms.uForceDrive.value, simulationBridge)
    bindForceCharge(uniforms.uForceCharge.value, simulationBridge)
    simulationBridge.points.forEach((point, index) => uniforms.uForcePosition.value[index].copy(point.position))
    bindHands(uniforms, simulationBridge.handSurface)
    bindOrb(uniforms, simulationBridge.orb)

    simulationBridge.points.forEach((point, index) => {
      const core = uniforms.uCore.value[index]
      const hand = simulationBridge.handSurface?.hands[index]
      // The light of a sculpted hand floats in front of its palm, as if held in it; it
      // sinks into the fist as the fist closes on it.
      const lift = hand ? CORE_LIFT * hand.palm * point.sculpt * (1 - point.charge) : 0
      scratch.copy(point.position)
      if (hand) scratch.addScaledVector(hand.facing, lift)
      const beat = 0.6 + 0.4 * point.pulse
      core.set(
        scratch.x,
        scratch.y,
        scratch.z,
        CORE_PINCH * point.pinch * (1 - point.sculpt) +
          CORE_HAND * point.sculpt * (1 - point.charge) +
          CORE_CHARGE * point.charge * beat +
          CORE_IMPLODE * point.implode,
      )
    })
    // Shadows fade in and out with the quality level, and their pass only runs while
    // they show.
    const shade = uniforms.uShadowStrength
    shade.value += ((quality.shadows ? 1 : 0) - shade.value) * (1 - Math.exp(-delta * SHADOW_RATE))
    if (shade.value < 0.005) shade.value = 0
    else {
      // Each draws every particle, and both are soft and slow to change, so they take turns.
      // What hides what only matters around a hand: without one the light has every turn.
      const veiled = uniforms.uBody.value > 0
      volumeTurn.current = veiled ? 1 - volumeTurn.current : 0
      const fresh = uniforms.uShadowLow.value === null || (veiled && uniforms.uVeilLow.value === null)
      volumes.forEach((volume, index) => {
        if (!fresh && index !== volumeTurn.current) return
        volume.render(state.gl, state.camera, engine.positionTexture, uniforms.uForceDrive.value, uniforms)
      })
    }
    state.gl.getDrawingBufferSize(uniforms.uResolution.value)

    // Focus rests on the center of the cloud and racks to the force point a user steers.
    const lead = simulationBridge.points[0]
    const center = state.camera.position.length()
    const focus = center + (state.camera.position.distanceTo(lead.position) - center) * lead.presence
    uniforms.uFocusDistance.value += (focus - uniforms.uFocusDistance.value) * (1 - Math.exp(-delta * FOCUS_RATE))

    const blend = 1 - Math.exp(-delta * PALETTE_BLEND_RATE)
    const target = PALETTES[palette]
    // At rest the cloud is pure light, and its folds add up to bright filaments. Its matter
    // turns solid around a sculpted hand, which would otherwise drown in what is behind it.
    const body = target.look.body * Math.max(...simulationBridge.points.map((point) => point.sculpt))
    uniforms.uBody.value += (body - uniforms.uBody.value) * blend
    if (body === 0 && uniforms.uBody.value < 0.005) uniforms.uBody.value = 0
    uniforms.uPaletteA.value.lerp(scratch.fromArray(target.a), blend)
    uniforms.uPaletteB.value.lerp(scratch.fromArray(target.b), blend)
    uniforms.uPaletteC.value.lerp(scratch.fromArray(target.c), blend)
    uniforms.uPaletteD.value.lerp(scratch.fromArray(target.d), blend)

    // Average the frame time and invert it: averaging 1 / delta would overstate the
    // rate whenever short frames bunch up behind a long one.
    frameTime.current += (delta - frameTime.current) * FRAME_TIME_SMOOTHING
    simulationBridge.telemetry.fps = 1 / Math.max(frameTime.current, 1e-4)
  })

  return <points geometry={geometry} material={material} frustumCulled={false} />
}
