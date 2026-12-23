import { lazy, Suspense, useEffect, useState } from 'react'
import { useSimulationStore } from '../../store/useSimulationStore'
import { ControlDock } from './dock/ControlDock'
import { TrackingPill } from './dock/PrimaryControls'
import { GestureCoach } from './GestureCoach'
import { HandSkeletonPreview } from './HandSkeletonPreview'
import { InteractionGuide } from './InteractionGuide'
import { ShortcutSheet } from './ShortcutSheet'
import { TelemetryOverlay, Title } from './TelemetryOverlay'
import { useChrome, useOpening } from './useChrome'
import { VisionStatusPanel } from './VisionStatusPanel'

const ZEN_HINT_MS = 2400
const BENCH = new URLSearchParams(window.location.search).has('bench')
const BenchPanel = lazy(() => import('./BenchPanel'))

/** Brief reminder of the way back, shown when the interface is hidden. */
function ZenHint({ zen }: { zen: boolean }) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!zen) return
    setVisible(true)
    const timer = window.setTimeout(() => setVisible(false), ZEN_HINT_MS)
    return () => {
      window.clearTimeout(timer)
      setVisible(false)
    }
  }, [zen])

  return (
    <p
      aria-live="polite"
      className={`absolute bottom-6 left-1/2 -translate-x-1/2 text-[10px] uppercase tracking-[0.16em] text-white/50 transition-opacity duration-700 ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
    >
      Press H to show the interface
    </p>
  )
}

const fade = (shown: boolean) =>
  `transition-[opacity,visibility] duration-700 ${shown ? 'visible opacity-100' : 'invisible opacity-0'}`

/**
 * The interface stays out of the picture: it shows when the visitor reaches for it and
 * fades while they play. Until the webcam is on, the one thing that never leaves is the
 * invitation to turn it on. Expert mode keeps everything up, readouts included.
 */
export function Hud() {
  const vision = useSimulationStore((state) => state.vision)
  const zen = useSimulationStore((state) => state.zen)
  const expert = useSimulationStore((state) => state.expert)
  const sheet = useSimulationStore((state) => state.shortcutsOpen)
  const awake = useChrome()
  const opening = useOpening()
  const tracking = vision === 'active'
  const present = !zen && !opening
  const shown = present && (awake || expert || sheet || vision === 'loading')
  const invited = present && !shown && (vision === 'idle' || vision === 'denied' || vision === 'unavailable')

  return (
    <div className="hud-safe-area pointer-events-none absolute inset-0 flex flex-col justify-between select-none">
      <header className={`flex flex-col items-start gap-3 sm:flex-row sm:justify-between ${fade(shown)}`}>
        <section className="w-60 text-[10px] uppercase tracking-[0.16em]">
          <Title expert={expert} />
          {expert && <TelemetryOverlay />}
        </section>
        {expert && (
          <div className="flex flex-col gap-3 sm:items-end">
            {tracking && <HandSkeletonPreview />}
            <InteractionGuide />
          </div>
        )}
      </header>
      {BENCH && (
        <aside className="absolute top-1/2 left-5 -translate-y-1/2">
          <Suspense>
            <BenchPanel />
          </Suspense>
        </aside>
      )}
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
        <VisionStatusPanel />
        <ShortcutSheet />
      </div>
      <footer className="relative flex flex-col items-center gap-4">
        {tracking && present && <GestureCoach />}
        <div className={`flex w-full justify-center ${fade(shown)}`}>
          <ControlDock />
        </div>
        <div
          className={`pointer-events-auto absolute bottom-0 text-[10px] uppercase tracking-[0.16em] ${fade(invited)}`}
          // While it is faded out the dock's own button does the job.
          aria-hidden={!invited}
        >
          <TrackingPill prominent />
        </div>
      </footer>
      <ZenHint zen={zen} />
    </div>
  )
}
