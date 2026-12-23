import {
  Mesh,
  NoBlending,
  OrthographicCamera,
  Scene,
  ShaderMaterial,
  type BufferGeometry,
  type IUniform,
  type Texture,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three'
import type { WorldMotion } from '../config/palettes'
import curlNoise from '../shaders/curlNoise.glsl?raw'
import fluidGrid from '../shaders/fluidGrid.glsl?raw'
import handSurface from '../shaders/handSurface.glsl?raw'
import handVolume from '../shaders/handVolume.glsl?raw'
import orb from '../shaders/orb.glsl?raw'
import positionFragment from '../shaders/position.frag?raw'
import sculpt from '../shaders/sculpt.glsl?raw'
import seedFragment from '../shaders/seed.frag?raw'
import simulationVertex from '../shaders/simulation.vert?raw'
import velocityFragment from '../shaders/velocity.frag?raw'
import { fluidDefines, FluidGrid, type FluidDetail } from './FluidGrid'
import type { ForceField } from './forceField'
import { createFullscreenTriangle, createStateTarget } from './primitives'
import {
  bindForceMotion,
  bindForces,
  createPositionUniforms,
  createVelocityUniforms,
  FORCE_DEFINES,
  type ForceUniforms,
} from './simulationUniforms'
import { createSeedState } from './seedState'

export const MAX_TIME_STEP = 1 / 30

interface PingPong {
  read: WebGLRenderTarget
  write: WebGLRenderTarget
}

export interface SimulationInputs {
  forces: ForceField
  turbulence: number
  /** The way the world's fluid moves on its own. */
  world: WorldMotion
  /** How finely the fluid that carries the particles is solved. */
  fluid: FluidDetail
  /** Embers of the last explosion, from 1 down to 0 as they die out. */
  embers: number
}

/*
 * State layout, one texel per particle on a size x size grid:
 *
 *   position target   rgb = world position        a = kinetic energy
 *   velocity target   rgb = velocity (units / s)  a = turbulence phase in [0, 1)
 *
 * Both are RGBA16F. Half floats are color-renderable on every WebGL2 device,
 * whereas RGBA32F render targets are still missing on a large share of mobile GPUs.
 * Each quantity owns a read/write pair because a pass cannot sample the target it
 * is rendering into; the pair is swapped after every pass.
 */
export class SimulationEngine {
  readonly size: number

  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly geometry = createFullscreenTriangle()
  private readonly quad: Mesh<BufferGeometry, ShaderMaterial>
  private readonly position: PingPong
  private readonly velocity: PingPong
  private readonly positionUniforms = createPositionUniforms()
  private readonly velocityUniforms = createVelocityUniforms()
  private readonly positionPass: ShaderMaterial
  private readonly velocityPass: ShaderMaterial
  private fluid: FluidGrid | null = null
  private elapsed = 0
  private flowTime = 0
  private readonly compact: boolean

  /** A `compact` engine starts with its whole cloud shrunk to a spark. */
  constructor(renderer: WebGLRenderer, size: number, compact = false) {
    this.renderer = renderer
    this.size = size
    this.compact = compact

    this.position = { read: createStateTarget(size), write: createStateTarget(size) }
    this.velocity = { read: createStateTarget(size), write: createStateTarget(size) }
    this.positionPass = this.createPass(`${sculpt}\n${orb}\n${positionFragment}`, this.positionUniforms)
    this.velocityPass = this.createPass(
      `${curlNoise}\n${fluidGrid}\n${sculpt}\n${handSurface}\n${handVolume}\n${orb}\n${velocityFragment}`,
      this.velocityUniforms,
    )

    this.quad = new Mesh(this.geometry, this.velocityPass)
    this.quad.frustumCulled = false
    this.scene.add(this.quad)

    this.seed()
  }

  get positionTexture(): Texture {
    return this.position.read.texture
  }

  get velocityTexture(): Texture {
    return this.velocity.read.texture
  }

  step(delta: number, { forces, turbulence, world, fluid, embers }: SimulationInputs): void {
    const dt = Math.min(delta, MAX_TIME_STEP)
    this.elapsed += dt
    // Its own clock, so a change of pace does not make the currents jump.
    this.flowTime += dt * world.pace
    const previousTarget = this.renderer.getRenderTarget()

    const grid = this.useFluid(fluid)
    grid.step(dt, forces)

    const velocity = this.velocityUniforms
    velocity.uFluid.value = grid.texture
    this.bindState(velocity, dt, forces)
    velocity.uEmbers.value = embers
    this.positionUniforms.uEmbers.value = embers
    bindForceMotion(velocity, forces)
    velocity.uTime.value = this.elapsed
    velocity.uTurbulence.value = turbulence
    velocity.uWorld.value.set(world.flow, world.grain, this.flowTime, world.lift)
    velocity.uWorldStretch.value.fromArray(world.stretch)
    this.render(this.velocityPass, this.velocity)

    // Semi-implicit Euler: positions integrate the velocity computed this frame,
    // which keeps the tight pinch orbits stable at large time steps.
    this.bindState(this.positionUniforms, dt, forces)
    this.render(this.positionPass, this.position)

    this.renderer.setRenderTarget(previousTarget)
  }

  dispose(): void {
    this.fluid?.dispose()
    for (const pair of [this.position, this.velocity]) {
      pair.read.dispose()
      pair.write.dispose()
    }
    this.velocityPass.dispose()
    this.positionPass.dispose()
    this.geometry.dispose()
    this.scene.clear()
  }

  /** The fluid at the asked detail; it starts over, still, when that changes. */
  private useFluid(detail: FluidDetail): FluidGrid {
    if (this.fluid?.detail !== detail) {
      this.fluid?.dispose()
      this.fluid = new FluidGrid(this.renderer, detail)
      Object.assign(this.velocityPass.defines, fluidDefines(detail.cells))
      this.velocityPass.needsUpdate = true
    }
    return this.fluid as FluidGrid
  }

  private bindState(uniforms: ForceUniforms, dt: number, forces: ForceField): void {
    uniforms.uPosition.value = this.position.read.texture
    uniforms.uVelocity.value = this.velocity.read.texture
    uniforms.uDelta.value = dt
    bindForces(uniforms, forces)
  }

  private createPass(fragmentShader: string, uniforms: Record<string, IUniform>): ShaderMaterial {
    return new ShaderMaterial({
      vertexShader: simulationVertex,
      fragmentShader,
      uniforms,
      defines: FORCE_DEFINES,
      blending: NoBlending,
      depthTest: false,
      depthWrite: false,
    })
  }

  private render(pass: ShaderMaterial, target: PingPong): void {
    this.quad.material = pass
    this.renderer.setRenderTarget(target.write)
    this.renderer.render(this.scene, this.camera)
    const written = target.write
    target.write = target.read
    target.read = written
  }

  private seed(): void {
    const seedState = createSeedState(this.size, this.compact)
    const seedUniforms = { uSeed: { value: null as Texture | null } }
    const seedPass = this.createPass(seedFragment, seedUniforms)
    const previousTarget = this.renderer.getRenderTarget()

    for (const [texture, pair] of [
      [seedState.position, this.position],
      [seedState.velocity, this.velocity],
    ] as const) {
      seedUniforms.uSeed.value = texture
      this.render(seedPass, pair)
      texture.dispose()
    }

    this.renderer.setRenderTarget(previousTarget)
    seedPass.dispose()
  }
}
