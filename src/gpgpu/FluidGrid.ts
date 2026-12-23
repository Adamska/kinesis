import {
  HalfFloatType,
  LinearFilter,
  Mesh,
  NoBlending,
  OrthographicCamera,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  WebGLRenderTarget,
  type BufferGeometry,
  type IUniform,
  type Texture,
  type WebGLRenderer,
} from 'three'
import carryFragment from '../shaders/fluidCarry.frag?raw'
import curlFragment from '../shaders/fluidCurl.frag?raw'
import divergenceFragment from '../shaders/fluidDivergence.frag?raw'
import fluidGrid from '../shaders/fluidGrid.glsl?raw'
import pressureFragment from '../shaders/fluidPressure.frag?raw'
import projectFragment from '../shaders/fluidProject.frag?raw'
import stirFragment from '../shaders/fluidStir.frag?raw'
import handVolume from '../shaders/handVolume.glsl?raw'
import orb from '../shaders/orb.glsl?raw'
import sculpt from '../shaders/sculpt.glsl?raw'
import simulationVertex from '../shaders/simulation.vert?raw'
import type { ForceField } from './forceField'
import { createFullscreenTriangle } from './primitives'
import { bindFluidForces, createFluidUniforms, FORCE_DEFINES } from './simulationUniforms'

/** Half the side of the cube of space the fluid is solved in, in world units. */
const HALF_EXTENT = 2.3

/** Cells along each side of the cube, and how many steps its pressure is solved in. */
export interface FluidDetail {
  cells: number
  iterations: number
}

/** What a shader that includes fluidGrid.glsl needs to be compiled with. */
export function fluidDefines(cells: number): Record<string, string | number> {
  return { FLUID_SIZE: cells, FLUID_COLUMNS: Math.ceil(Math.sqrt(cells)), FLUID_HALF: HALF_EXTENT.toFixed(3) }
}

/**
 * An incompressible fluid that fills the space of the cloud and carries its particles.
 *
 * It is solved on a grid after Stam's stable fluids: each frame it carries its own motion
 * along, gets its small eddies back (vorticity confinement), is dragged by whatever moves
 * through it, and is then made divergence-free by the pressure. That last step is what
 * makes it a fluid: matter pushed by a palm has to go around it, closes up behind it and
 * rolls into vortices that drift on after the hand has gone.
 */
export class FluidGrid {
  readonly detail: FluidDetail

  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly geometry = createFullscreenTriangle()
  private readonly quad: Mesh<BufferGeometry, ShaderMaterial>
  private velocity: [WebGLRenderTarget, WebGLRenderTarget]
  private pressure: [WebGLRenderTarget, WebGLRenderTarget]
  private readonly curl: WebGLRenderTarget
  private readonly carried: WebGLRenderTarget
  private readonly stirUniforms = createFluidUniforms()
  private readonly uniforms = {
    uFluid: { value: null as Texture | null },
    uPressure: { value: null as Texture | null },
    uDelta: { value: 0 },
  }
  private readonly passes: Record<'curl' | 'carry' | 'stir' | 'divergence' | 'pressure' | 'project', ShaderMaterial>

  constructor(renderer: WebGLRenderer, detail: FluidDetail) {
    this.renderer = renderer
    this.detail = detail
    const columns = Math.ceil(Math.sqrt(detail.cells))
    const width = columns * detail.cells
    const height = Math.ceil(detail.cells / columns) * detail.cells
    const target = () =>
      new WebGLRenderTarget(width, height, {
        type: HalfFloatType,
        format: RGBAFormat,
        minFilter: LinearFilter,
        magFilter: LinearFilter,
        depthBuffer: false,
      })
    this.velocity = [target(), target()]
    this.pressure = [target(), target()]
    this.curl = target()
    this.carried = target()

    const pass = (fragment: string, uniforms: Record<string, IUniform>) =>
      new ShaderMaterial({
        vertexShader: simulationVertex,
        fragmentShader: `${fluidGrid}\n${fragment}`,
        uniforms,
        defines: { ...FORCE_DEFINES, ...fluidDefines(detail.cells) },
        blending: NoBlending,
        depthTest: false,
        depthWrite: false,
      })
    this.passes = {
      curl: pass(curlFragment, this.uniforms),
      carry: pass(carryFragment, this.uniforms),
      stir: pass(`${sculpt}\n${handVolume}\n${orb}\n${stirFragment}`, this.stirUniforms),
      divergence: pass(divergenceFragment, this.uniforms),
      pressure: pass(pressureFragment, this.uniforms),
      project: pass(projectFragment, this.uniforms),
    }
    this.quad = new Mesh(this.geometry, this.passes.curl)
    this.quad.frustumCulled = false
    this.scene.add(this.quad)
  }

  /** Velocity of the fluid, laid out as fluidGrid.glsl reads it. */
  get texture(): Texture {
    return this.velocity[0].texture
  }

  /** Advances the fluid by `dt` seconds. The caller restores the render target. */
  step(dt: number, forces: ForceField): void {
    if (dt < 1e-5) return
    const { uniforms, stirUniforms, passes } = this
    uniforms.uFluid.value = this.velocity[0].texture
    uniforms.uDelta.value = dt
    this.render(passes.curl, this.curl)
    this.render(passes.carry, this.carried)

    stirUniforms.uFluid.value = this.velocity[0].texture
    stirUniforms.uCarried.value = this.carried.texture
    stirUniforms.uCurl.value = this.curl.texture
    stirUniforms.uDelta.value = dt
    bindFluidForces(stirUniforms, forces)
    this.render(passes.stir, this.velocity[1])
    this.velocity.reverse()

    uniforms.uFluid.value = this.velocity[0].texture
    this.solve(passes.divergence)
    for (let iteration = 0; iteration < this.detail.iterations; iteration++) this.solve(passes.pressure)

    uniforms.uPressure.value = this.pressure[0].texture
    this.render(passes.project, this.velocity[1])
    this.velocity.reverse()
  }

  dispose(): void {
    for (const target of [...this.velocity, ...this.pressure, this.curl, this.carried]) target.dispose()
    for (const pass of Object.values(this.passes)) pass.dispose()
    this.geometry.dispose()
    this.scene.clear()
  }

  private solve(pass: ShaderMaterial): void {
    this.uniforms.uPressure.value = this.pressure[0].texture
    this.render(pass, this.pressure[1])
    this.pressure.reverse()
  }

  private render(pass: ShaderMaterial, target: WebGLRenderTarget): void {
    this.quad.material = pass
    this.renderer.setRenderTarget(target)
    this.renderer.render(this.scene, this.camera)
  }
}
