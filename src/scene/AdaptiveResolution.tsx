import { PerformanceMonitor } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { lowerQuality } from '../config/quality'

const MIN_PIXEL_RATIO = 0.75
export const MAX_PIXEL_RATIO = 2

// Once the resolution is at most this far up its range and the frame rate still
// declines, the costly passes go too, one level at a time (see quality.ts).
const QUALITY_FACTOR = 0.5

/**
 * Trades resolution, then the costliest passes, for frame rate; the particle count never
 * drops. Resolution comes back when there is headroom; a quality level that was given
 * up does not, so the picture never flips back and forth.
 */
export function AdaptiveResolution() {
  const setDpr = useThree((state) => state.setDpr)
  const ceiling = Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO)

  return (
    <PerformanceMonitor
      factor={1}
      onDecline={({ factor }) => {
        if (factor <= QUALITY_FACTOR) lowerQuality()
      }}
      onChange={({ factor }) => {
        const ratio = MIN_PIXEL_RATIO + (ceiling - MIN_PIXEL_RATIO) * factor
        setDpr(Math.round(ratio * 4) / 4)
      }}
    />
  )
}
