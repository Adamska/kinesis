import type { InputSource } from '../store/useSimulationStore'

export interface SourceProfile {
  /** Rate at which the force point follows its input, per second. */
  follow: number
  /** Rate at which the measured velocity is smoothed, per second. */
  velocity: number
}

// A tracked hand already glides (see HandGlide.ts), so its point is exactly where it is;
// the pointer and attractor get their softness here.
export const PROFILES: Record<InputSource, SourceProfile> = {
  autonomous: { follow: 14, velocity: 10 },
  pointer: { follow: 14, velocity: 10 },
  tracking: { follow: Infinity, velocity: 22 },
}
