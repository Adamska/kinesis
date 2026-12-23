import {
  AddEquation,
  CustomBlending,
  GLSL3,
  HalfFloatType,
  LinearFilter,
  OneFactor,
  OrthographicCamera,
  Points,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type BufferGeometry,
  type Camera,
  type Texture,
  type WebGLRenderer,
  Color,
} from 'three'
import { FORCE_POINT_COUNT } from '../gpgpu/forceField'
import { FORCE_DEFINES } from '../gpgpu/simulationUniforms'
import sculpt from '../shaders/sculpt.glsl?raw'
import shadow from '../shaders/shadow.glsl?raw'
import shadowCastFragment from '../shaders/shadowCast.frag?raw'
import shadowCastVertex from '../shaders/shadowCast.vert?raw'

const RESOLUTION = 256
// The cloud rests within 1.55 units of the origin; the margin keeps it clear of both
// ends of the depth range, where a Fourier series wraps around.
const EXTENT = 2.3
const POINT_SIZE = 4
// Optical depth one particle adds where it lands, at the reference budget below. It
// sets how deep into the cloud the light reaches.
const DENSITY = 0.045
const REFERENCE_COUNT = 512 * 512
// Direction toward the key light: above, to the left and in front of the cloud.
export const TOWARD_LIGHT = new Vector3(-0.5, 0.72, 0.48).normalize()

const UP = new Vector3(0, 1, 0)
const BLACK = new Color(0, 0, 0)
const previousColor = new Color()

/** Uniforms of shadow.glsl, shared by the pass that casts and the shaders that receive. */
export function createShadowUniforms() {
  const z = TOWARD_LIGHT.clone()
  const x = new Vector3().crossVectors(UP, z).normalize()
  const y = new Vector3().crossVectors(z, x)
  return {
    uLightX: { value: x },
    uLightY: { value: y },
    uLightZ: { value: z },
    uShadowExtent: { value: EXTENT },
    uSight: { value: new Vector2(1, 2 * EXTENT) },
    uShadowLow: { value: null as Texture | null },
    uShadowHigh: { value: null as Texture | null },
    uVeilLow: { value: null as Texture | null },
    uVeilHigh: { value: null as Texture | null },
    /** How much of the shadowing is applied, from 0 to 1. */
    uShadowStrength: { value: 0 },
  }
}

export type ShadowUniforms = ReturnType<typeof createShadowUniforms>

/**
 * Renders the cloud from the key light, or from the eye, into two half-float targets that
 * hold a Fourier opacity map: every particle adds seven coefficients, and the particle
 * shader reads back how much matter stands between the light, or the eye, and itself.
 * From the eye this gives the cloud a body, near matter covering what lies behind it,
 * without sorting a single particle.
 */
export class ShadowVolume {
  private readonly from: 'light' | 'eye'
  private readonly target = new WebGLRenderTarget(RESOLUTION, RESOLUTION, {
    count: 2,
    type: HalfFloatType,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    depthBuffer: false,
  })
  private readonly material: ShaderMaterial
  private readonly points: Points
  private readonly scene = new Scene()
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)

  constructor(geometry: BufferGeometry, size: number, from: 'light' | 'eye') {
    this.from = from
    const { uLightX, uLightY, uLightZ, uShadowExtent, uSight } = createShadowUniforms()
    this.material = new ShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: `${sculpt}\n${shadow}\n${shadowCastVertex}`,
      fragmentShader: shadowCastFragment,
      defines: from === 'eye' ? { ...FORCE_DEFINES, FROM_EYE: '' } : FORCE_DEFINES,
      uniforms: {
        uPositions: { value: null as Texture | null },
        uStateSize: { value: size },
        uForceDrive: { value: Array.from({ length: FORCE_POINT_COUNT }, () => new Vector4()) },
        uWeight: { value: (DENSITY * REFERENCE_COUNT) / (size * size) },
        uPointSize: { value: POINT_SIZE },
        uLightX,
        uLightY,
        uLightZ,
        uShadowExtent,
        uSight,
      },
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneFactor,
      blendSrcAlpha: OneFactor,
      blendDstAlpha: OneFactor,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    })
    this.points = new Points(geometry, this.material)
    this.points.frustumCulled = false
    this.scene.add(this.points)
  }

  /** Renders the map for the current positions and points the receiver's uniforms at it. */
  render(
    renderer: WebGLRenderer,
    camera: Camera,
    positions: Texture,
    drive: readonly Vector4[],
    receiver: ShadowUniforms,
  ): void {
    const uniforms = this.material.uniforms
    uniforms.uPositions.value = positions
    // The camera looks at the middle of the cloud, and stays out of it.
    receiver.uSight.value.x = camera.position.length() - EXTENT
    uniforms.uSight.value.copy(receiver.uSight.value)
    drive.forEach((value, index) => (uniforms.uForceDrive.value as Vector4[])[index].copy(value))

    const previousTarget = renderer.getRenderTarget()
    const autoClear = renderer.autoClear
    const clearAlpha = renderer.getClearAlpha()
    renderer.getClearColor(previousColor)
    renderer.autoClear = true
    renderer.setClearColor(BLACK, 0)
    renderer.setRenderTarget(this.target)
    renderer.render(this.scene, this.from === 'eye' ? camera : this.camera)
    renderer.setRenderTarget(previousTarget)
    renderer.setClearColor(previousColor, clearAlpha)
    renderer.autoClear = autoClear

    const [low, high] = this.target.textures
    if (this.from === 'eye') {
      receiver.uVeilLow.value = low
      receiver.uVeilHigh.value = high
    } else {
      receiver.uShadowLow.value = low
      receiver.uShadowHigh.value = high
    }
  }

  dispose(): void {
    this.target.dispose()
    this.material.dispose()
  }
}
