import { useRef, useState } from 'react'
import { recordClip, replayClip, SCRIPT, SCRIPT_SECONDS, type BenchReport } from '../../vision/testBench'

type Phase = { name: 'idle' } | { name: 'recording'; seconds: number } | { name: 'replaying' } | { name: 'failed'; reason: string }

const ROWS: readonly [string, (report: BenchReport) => string][] = [
  ['Frames', (report) => `${report.frames} (${report.skipped} skipped)`],
  ['Detection', (report) => `${report.detectionMs.toFixed(0)} ms, 5% over ${report.slowDetectionMs.toFixed(0)}`],
  ['Delay', (report) => `${report.delayMs.toFixed(0)} ms`],
  ['Hand lost', (report) => `${report.losses} times`],
  ['Tremor', (report) => `${report.tremor.toFixed(1)} / 1000`],
]

function cueAt(seconds: number): string {
  let end = 0
  for (const { cue, seconds: length } of SCRIPT) {
    end += length
    if (seconds < end) return cue
  }
  return 'Done'
}

/** Test bench, opened with `?bench`: records the webcam, then replays the clip and measures it. */
export default function BenchPanel() {
  const [phase, setPhase] = useState<Phase>({ name: 'idle' })
  const [report, setReport] = useState<BenchReport | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const idle = phase.name === 'idle' || phase.name === 'failed'

  const attempt = (work: Promise<void>) =>
    work.then(
      () => setPhase({ name: 'idle' }),
      (error: unknown) => setPhase({ name: 'failed', reason: error instanceof Error ? error.message : String(error) }),
    )
  const record = () => {
    setPhase({ name: 'recording', seconds: 0 })
    void attempt(recordClip((seconds) => setPhase({ name: 'recording', seconds })))
  }
  const replay = (file: File | undefined) => {
    if (!file) return
    setReport(null)
    setPhase({ name: 'replaying' })
    void attempt(replayClip(file).then(setReport))
  }
  const button = 'cursor-pointer uppercase text-signal transition-colors hover:text-white disabled:cursor-default disabled:text-white/25'

  return (
    <section className="pointer-events-auto w-60 border border-hairline bg-void/80 text-[10px] uppercase tracking-[0.16em] backdrop-blur-md">
      <header className="border-b border-hairline px-3 py-2 text-white/90">Hand test bench</header>
      <div className="flex justify-between px-3 py-2">
        <button type="button" className={button} disabled={!idle} onClick={record}>
          Record {SCRIPT_SECONDS} s
        </button>
        <button type="button" className={button} disabled={!idle} onClick={() => input.current?.click()}>
          Replay a clip
        </button>
        <input
          ref={input}
          type="file"
          accept="video/*"
          hidden
          onChange={(event) => {
            replay(event.target.files?.[0])
            event.target.value = ''
          }}
        />
      </div>
      <p aria-live="polite" className="border-t border-hairline px-3 py-2 text-white/60">
        {phase.name === 'recording' && `${Math.max(SCRIPT_SECONDS - phase.seconds, 0).toFixed(0)} s: ${cueAt(phase.seconds)}`}
        {phase.name === 'replaying' && 'Measuring the clip'}
        {phase.name === 'failed' && phase.reason}
        {phase.name === 'idle' && 'The clip stays on this machine'}
      </p>
      {report && (
        <dl className="border-t border-hairline px-3 py-1">
          {ROWS.map(([label, read]) => (
            <div key={label} className="flex justify-between gap-3 py-1">
              <dt className="text-white/40">{label}</dt>
              <dd className="text-right text-white/85 tabular-nums">{read(report)}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}
