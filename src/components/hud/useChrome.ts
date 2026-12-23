import { useEffect, useState } from 'react'
import { cinema } from '../../store/cinema'

// The interface stays up this long after the last sign that the visitor wants it.
const AWAKE_MS = 3200
// It comes up for longer when the opening hands over, and after keyboard navigation.
const WELCOME_MS = 7000
const FOCUS_MS = 6000
// The pointer wants the interface when it is in the bottom or the top of the window:
// below EDGE_BOTTOM or above EDGE_TOP of its height. Anywhere else it is playing.
const EDGE_BOTTOM = 0.72
const EDGE_TOP = 0.14
const POLL_MS = 200

/** Whether the opening is still playing, polled from the staging state. */
export function useOpening(): boolean {
  const [opening, setOpening] = useState(cinema.opening)
  useEffect(() => {
    const id = window.setInterval(() => setOpening(cinema.opening), POLL_MS)
    return () => window.clearInterval(id)
  }, [])
  return opening
}

/**
 * Whether the visitor wants the interface right now. It steps aside while they play,
 * with their hands or with the pointer in the middle of the picture, and comes back
 * when the pointer goes to the top or bottom edge, on touch, or on keyboard navigation.
 */
export function useChrome(): boolean {
  const [awake, setAwake] = useState(!cinema.opening)

  useEffect(() => {
    let until = cinema.opening ? 0 : performance.now() + WELCOME_MS
    let atEdge = false
    let opening = cinema.opening
    const wake = (ms: number) => {
      until = Math.max(until, performance.now() + ms)
      if (!cinema.opening) setAwake(true)
    }
    const onPointer = (event: PointerEvent) => {
      const height = event.clientY / Math.max(window.innerHeight, 1)
      atEdge = event.pointerType !== 'touch' && (height > EDGE_BOTTOM || height < EDGE_TOP)
      if (atEdge || event.pointerType === 'touch') wake(AWAKE_MS)
    }
    const onLeave = () => (atEdge = false)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Tab') wake(FOCUS_MS)
    }
    const onFocus = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && event.target.matches(':focus-visible')) wake(FOCUS_MS)
    }
    const id = window.setInterval(() => {
      if (opening && !cinema.opening) until = performance.now() + WELCOME_MS
      opening = cinema.opening
      setAwake(!opening && (atEdge || performance.now() < until))
    }, POLL_MS)
    window.addEventListener('pointermove', onPointer, { passive: true })
    window.addEventListener('pointerdown', onPointer, { passive: true })
    document.documentElement.addEventListener('pointerleave', onLeave)
    window.addEventListener('keydown', onKey)
    window.addEventListener('focusin', onFocus)
    return () => {
      window.clearInterval(id)
      window.removeEventListener('pointermove', onPointer)
      window.removeEventListener('pointerdown', onPointer)
      document.documentElement.removeEventListener('pointerleave', onLeave)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('focusin', onFocus)
    }
  }, [])

  return awake
}
