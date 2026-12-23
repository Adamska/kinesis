import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import {
  AddEquation,
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  DoubleSide,
  Mesh,
  OneFactor,
  ShaderMaterial,
  Vector2,
  Vector3,
} from 'three'
import { PALETTES } from '../config/palettes'
import arcFragment from '../shaders/arc.frag?raw'
import arcVertex from '../shaders/arc.vert?raw'
import { simulationBridge, useSimulationStore } from '../store/useSimulationStore'
import { FINGERTIPS } from '../vision/handTopology'

// One arc from each fingertip of both hands.
const ARC_COUNT = FINGERTIPS.length * 2
const SEGMENTS = 40
// Half the width of an arc's ribbon in pixels of a 900-pixel-high frame.
const WIDTH = 7
// How far an arc bows away from the palm on its way to the ball, as a share of the
// fingertip's distance from the palm: the fingers seem to cup it.
const BOW = 0.45
const HOT_TONE = 0.92

function createGeometry(): BufferGeometry {
  const along: number[] = []
  const side: number[] = []
  const arc: number[] = []
  const index: number[] = []
  for (let a = 0; a < ARC_COUNT; a++) {
    const base = along.length
    for (let segment = 0; segment <= SEGMENTS; segment++) {
      along.push(segment / SEGMENTS, segment / SEGMENTS)
      side.push(-1, 1)
      arc.push(a, a)
      if (segment === SEGMENTS) continue
      const corner = base + segment * 2
      index.push(corner, corner + 1, corner + 2, corner + 1, corner + 3, corner + 2)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('aAlong', new BufferAttribute(new Float32Array(along), 1))
  geometry.setAttribute('aSide', new BufferAttribute(new Float32Array(side), 1))
  geometry.setAttribute('aArc', new BufferAttribute(new Float32Array(arc), 1))
  geometry.setIndex(index)
  return geometry
}

/**
 * Arcs of light from the fingertips of two sculpted hands to the ball of fluid they
 * hold between them. They are drawn with the particles, before post-processing, so the
 * bloom makes them glow.
 */
export function EnergyArcs() {
  const mesh = useMemo(() => {
    const material = new ShaderMaterial({
      vertexShader: arcVertex,
      fragmentShader: arcFragment,
      defines: { ARC_COUNT },
      uniforms: {
        uFrom: { value: Array.from({ length: ARC_COUNT }, () => new Vector3()) },
        uControl: { value: Array.from({ length: ARC_COUNT }, () => new Vector3()) },
        uCenter: { value: new Vector3() },
        uTime: { value: 0 },
        uWidth: { value: WIDTH },
        uResolution: { value: new Vector2(1, 1) },
        uColor: { value: new Vector3(1, 1, 1) },
        uStrength: { value: 0 },
      },
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneFactor,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: DoubleSide,
    })
    const arcs = new Mesh(createGeometry(), material)
    arcs.frustumCulled = false
    arcs.visible = false
    return arcs
  }, [])

  useEffect(
    () => () => {
      mesh.geometry.dispose()
      mesh.material.dispose()
    },
    [mesh],
  )

  useFrame((state, delta) => {
    const { orb, points, handSurface } = simulationBridge
    mesh.visible = orb.arcs > 0.01 && handSurface !== null
    if (!mesh.visible || !handSurface) return
    const uniforms = mesh.material.uniforms
    const from = uniforms.uFrom.value as Vector3[]
    const control = uniforms.uControl.value as Vector3[]
    for (let hand = 0; hand < 2; hand++) {
      const palm = points[hand].position
      FINGERTIPS.forEach((tip, finger) => {
        const arc = hand * FINGERTIPS.length + finger
        from[arc].copy(handSurface.hands[hand].joints[tip])
        control[arc]
          .addVectors(from[arc], orb.position)
          .multiplyScalar(0.5)
          .addScaledVector(from[arc], BOW)
          .addScaledVector(palm, -BOW)
      })
    }
    uniforms.uCenter.value.copy(orb.position)
    uniforms.uTime.value += Math.min(delta, 0.1)
    uniforms.uStrength.value = orb.arcs
    state.gl.getDrawingBufferSize(uniforms.uResolution.value)
    uniforms.uWidth.value = (WIDTH * uniforms.uResolution.value.y) / 900
    const { a, b, c, d } = PALETTES[useSimulationStore.getState().palette]
    uniforms.uColor.value.set(
      ...([0, 1, 2].map((channel) =>
        Math.max(a[channel] + b[channel] * Math.cos(2 * Math.PI * (c[channel] * HOT_TONE + d[channel])), 0),
      ) as [number, number, number]),
    )
  })

  return <primitive object={mesh} />
}
