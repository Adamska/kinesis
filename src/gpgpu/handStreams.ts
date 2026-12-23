import { Triangle, Vector3 } from 'three'
import type { HandModel } from './handShape'
import { mulberry32 } from './random'

/** Streams running over the skin, one row of the stream texture each. */
export const HAND_STREAMS = 512
/** Most points along a stream; each takes two texels. */
export const HAND_STREAM_STEPS = 40
/** Distance between two points of a stream, in palm lengths. */
export const STREAM_STEP = 0.02
const MIN_STEPS = 8
const MAX_ATTEMPTS = 6
// Skin facing along the flow, at a fingertip or at the cut of the wrist, ends a stream.
const MIN_TANGENT = 0.25

/**
 * Traces the paths liquid takes over the hand: short lines that hug the skin along the
 * bones, ordered from the fingertips toward the wrist. They are traced once on the
 * resting hand and stored as spots on its triangles, so they bend with the posed hand.
 *
 * Point k of a stream fills texels 2k (three vertex indices, then the number of points
 * in the stream) and 2k + 1 (its place between them, along the triangle's two edges).
 */
export function traceStreams(model: HandModel, seeds: Float32Array): Float32Array {
  const { triangles, boneIndices, boneWeights, bones, right, palmLength } = model
  const vertex = Array.from({ length: model.vertexCount }, (_, i) => new Vector3().fromArray(right.vertices, i * 3))
  const around: number[][] = vertex.map(() => [])
  for (let i = 0; i < triangles.length; i++) around[triangles[i]].push(Math.floor(i / 3))

  // Direction from the fingertips to the wrist at each vertex, following its bones.
  const down = vertex.map((_, v) => {
    const sum = new Vector3()
    for (let slot = 0; slot < 4; slot++) {
      const bone = bones[boneIndices[v * 4 + slot]]
      const along = new Vector3().subVectors(right.joints[bone.from], right.joints[bone.to]).normalize()
      sum.addScaledVector(along, boneWeights[v * 4 + slot])
    }
    return sum.normalize()
  })

  const shape = new Triangle()
  const load = (t: number) =>
    shape.set(vertex[triangles[t * 3]], vertex[triangles[t * 3 + 1]], vertex[triangles[t * 3 + 2]])
  const target = new Vector3()
  const closest = new Vector3()
  const normal = new Vector3()

  interface Spot {
    triangle: number
    point: Vector3
  }
  /** The next spot along the skin, or null where the stream ends. */
  const advance = (spot: Spot, sign: number): Spot | null => {
    const corner = triangles[spot.triangle * 3]
    load(spot.triangle).getNormal(normal)
    target.copy(down[corner]).addScaledVector(normal, -down[corner].dot(normal))
    if (target.length() < MIN_TANGENT) return null
    target.setLength(sign * STREAM_STEP * palmLength).add(spot.point)
    let distance = Infinity
    const next: Spot = { triangle: spot.triangle, point: new Vector3() }
    const near = new Set([0, 1, 2].flatMap((i) => around[triangles[spot.triangle * 3 + i]]))
    for (const inner of [...near]) for (let i = 0; i < 3; i++) for (const t of around[triangles[inner * 3 + i]]) near.add(t)
    for (const candidate of near) {
      load(candidate).closestPointToPoint(target, closest)
      const gap = closest.distanceToSquared(target)
      if (gap >= distance) continue
      distance = gap
      next.triangle = candidate
      next.point.copy(closest)
    }
    return next.point.distanceTo(spot.point) < 0.5 * STREAM_STEP * palmLength ? null : next
  }

  const random = mulberry32(0x464c4f57)
  const data = new Float32Array(HAND_STREAMS * HAND_STREAM_STEPS * 8)
  const barycentric = new Vector3()
  for (let stream = 0; stream < HAND_STREAMS; stream++) {
    let path: Spot[] = []
    for (let attempt = 0; attempt < MAX_ATTEMPTS && path.length < MIN_STEPS; attempt++) {
      // Seeds are area-weighted triangles, so streams cover the skin evenly.
      const triangle = seeds[Math.floor(random() * (seeds.length / 4)) * 4 + 3]
      const start: Spot = { triangle, point: load(triangle).getMidpoint(new Vector3()) }
      const trace = (sign: number) => {
        const steps: Spot[] = []
        let spot: Spot | null = start
        while (steps.length < HAND_STREAM_STEPS / 2 && (spot = advance(spot, sign))) steps.push(spot)
        return steps
      }
      path = [...trace(-1).reverse(), start, ...trace(1)].slice(0, HAND_STREAM_STEPS)
    }
    for (let step = 0; step < HAND_STREAM_STEPS; step++) {
      const spot = path[Math.min(step, path.length - 1)]
      load(spot.triangle).getBarycoord(spot.point, barycentric)
      const texel = (stream * HAND_STREAM_STEPS + step) * 8
      for (let i = 0; i < 3; i++) data[texel + i] = triangles[spot.triangle * 3 + i]
      data[texel + 3] = path.length
      data[texel + 4] = barycentric.y
      data[texel + 5] = barycentric.z
    }
  }
  return data
}
