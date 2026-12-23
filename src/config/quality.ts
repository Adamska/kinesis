import type { FluidDetail } from '../gpgpu/FluidGrid'

/**
 * How much of the costly work runs: how finely the fluid is solved, and whether every
 * particle is drawn a second time for the cloud's own shadows.
 *
 *   low      coarse fluid, no shadows
 *   medium   finer fluid, shadows
 *   high     finest fluid, shadows
 */
export const QUALITY_LEVELS = ['low', 'medium', 'high'] as const
export type QualityLevel = (typeof QUALITY_LEVELS)[number]

const FLUID: Record<QualityLevel, FluidDetail> = {
  low: { cells: 48, iterations: 12 },
  medium: { cells: 64, iterations: 16 },
  high: { cells: 96, iterations: 20 },
}

const isLevel = (value: string | null): value is QualityLevel => QUALITY_LEVELS.some((level) => level === value)

function initialLevel(): { level: QualityLevel; pinned: boolean } {
  if (typeof window === 'undefined') return { level: 'medium', pinned: false }
  // `?quality=low|medium|high` pins a level, for comparing them or for a weak machine.
  const asked = new URLSearchParams(window.location.search).get('quality')
  if (isLevel(asked)) return { level: asked, pinned: true }
  return { level: window.matchMedia('(pointer: coarse)').matches ? 'low' : 'high', pinned: false }
}

/**
 * Mutable and polled like the simulation bridge: the render loop reads it every frame,
 * and the frame-rate monitor lowers it without causing a render.
 */
export const quality = {
  ...initialLevel(),
  get shadows(): boolean {
    return this.level !== 'low'
  },
  get fluid(): FluidDetail {
    return FLUID[this.level]
  },
}

/** Drops one level, unless the level is pinned. Returns whether anything changed. */
export function lowerQuality(): boolean {
  const index = QUALITY_LEVELS.indexOf(quality.level)
  if (quality.pinned || index === 0) return false
  quality.level = QUALITY_LEVELS[index - 1]
  return true
}
