import { useRef, type ReactNode } from 'react'
import { DENSITIES } from '../../config/density'
import { quality } from '../../config/quality'
import { simulationBridge, useSimulationStore } from '../../store/useSimulationStore'
import { useTicker } from './useTicker'

const REFRESH_INTERVAL_MS = 250

function Readout({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-6 border-t border-hairline py-1.5 whitespace-nowrap">
      <dt className="text-white/40">{label}</dt>
      <dd className="text-white/85 tabular-nums">{children}</dd>
    </div>
  )
}

/** The name of the piece; the subtitle is for those who asked for the details. */
export function Title({ expert }: { expert: boolean }) {
  return (
    <h1 className="w-fit border border-hairline bg-void/60 px-3 py-2 text-[11px] font-medium text-white/90 backdrop-blur-sm">
      Kinesis
      {expert && (
        <>
          {' '}
          <span className="text-white/35">//</span> GPGPU Fluid Lab
        </>
      )}
    </h1>
  )
}

/** Readouts for expert mode: the size of the simulation and how it is running. */
export function TelemetryOverlay() {
  const { size } = DENSITIES[useSimulationStore((state) => state.density)]
  const fpsRef = useRef<HTMLSpanElement>(null)
  const latencyRef = useRef<HTMLSpanElement>(null)
  const qualityRef = useRef<HTMLSpanElement>(null)

  useTicker(() => {
    const { fps, inferenceMs } = simulationBridge.telemetry
    if (fpsRef.current) fpsRef.current.textContent = fps.toFixed(0)
    if (latencyRef.current) {
      latencyRef.current.textContent = inferenceMs > 0 ? `${inferenceMs.toFixed(1)} ms` : 'standby'
    }
    if (qualityRef.current) qualityRef.current.textContent = quality.level
  }, REFRESH_INTERVAL_MS)

  return (
    <dl className="mt-3 px-3">
        <Readout label="Particles">{(size * size).toLocaleString('en-US')}</Readout>
        <Readout label="State grid">
          {size} x {size} f16
        </Readout>
        <Readout label="Frame rate">
          <span ref={fpsRef}>0</span> fps
        </Readout>
        <Readout label="Vision">
          <span ref={latencyRef}>standby</span>
        </Readout>
        <Readout label="Quality">
          <span ref={qualityRef}>{quality.level}</span>
        </Readout>
    </dl>
  )
}
