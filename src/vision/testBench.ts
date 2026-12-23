import { simulationBridge } from '../store/useSimulationStore'
import { disableTracking, enableTracking, trackingVideo } from './trackingSession'
import { Landmark, LANDMARK_STRIDE } from './handTopology'
import { trackingProbe, type ProbeSample } from './trackingProbe'

/** What to do in front of the camera while it is recorded, and for how many seconds. */
export const SCRIPT = [
  { cue: 'Open hand, held still', seconds: 5 },
  { cue: 'Sweep slowly, then fast', seconds: 6 },
  { cue: 'Close a fist, open it, three times', seconds: 6 },
  { cue: 'Turn the hand edge-on and back', seconds: 5 },
  { cue: 'Both hands', seconds: 5 },
  { cue: 'Snap your fingers', seconds: 3 },
] as const
export const SCRIPT_SECONDS = SCRIPT.reduce((sum, { seconds }) => sum + seconds, 0)

const VIDEO_TYPES = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm']
const VIDEO_BITRATE = 6_000_000
// Below this speed, in palm lengths per second, a hand counts as still; what it moves
// from one frame to the next is then the detector's own tremor.
const STILL_SPEED = 0.5
const HAND_GAP_MS = 1500

export interface BenchReport {
  /** Camera frames looked at, and those skipped because the detector was busy. */
  frames: number
  skipped: number
  /** Milliseconds a detection takes: the usual one, and one in twenty is slower than. */
  detectionMs: number
  slowDetectionMs: number
  /** Milliseconds the drawn hand runs behind the camera, not counting its glide. */
  delayMs: number
  /** Times a hand in view was lost, and found again within a moment. */
  losses: number
  /** Movement of a hand held still, in thousandths of its palm per frame. */
  tremor: number
}

function quantile(sorted: readonly number[], share: number): number {
  return sorted.length ? sorted[Math.min(Math.floor(sorted.length * share), sorted.length - 1)] : 0
}

/** Measures how steadily and how quickly the hands are followed, from the live results. */
export class BenchMeter {
  private readonly detections: number[] = []
  private readonly delays: number[] = []
  private readonly tremors: number[] = []
  private skipped = 0
  private losses = 0
  private previous: Float32Array | null = null
  private previousAt = 0
  private lost = false

  start(): void {
    trackingProbe.listener = (sample) => this.add(sample)
  }

  stop(): void {
    trackingProbe.listener = null
  }

  report(): BenchReport {
    const detections = [...this.detections].sort((a, b) => a - b)
    const delays = [...this.delays].sort((a, b) => a - b)
    const tremors = [...this.tremors].sort((a, b) => a - b)
    return {
      frames: detections.length,
      skipped: this.skipped,
      detectionMs: quantile(detections, 0.5),
      slowDetectionMs: quantile(detections, 0.95),
      delayMs: quantile(delays, 0.5),
      losses: this.losses,
      tremor: 1000 * quantile(tremors, 0.5),
    }
  }

  private add({ shownAt, inferenceMs, skipped, hands }: ProbeSample): void {
    this.detections.push(inferenceMs)
    this.skipped += skipped
    const { path, visible } = simulationBridge.hands[0]
    if (visible) this.delays.push(path.delay)
    if (hands.length === 0) {
      this.lost = this.previous !== null
      return
    }
    const [hand] = hands
    const { previous } = this
    if (previous) {
      const gap = shownAt - this.previousAt
      const at = (array: Float32Array, landmark: number, axis: number) => array[landmark * LANDMARK_STRIDE + axis]
      const palm = Math.hypot(
        at(hand, Landmark.MIDDLE_MCP, 0) - at(hand, Landmark.WRIST, 0),
        at(hand, Landmark.MIDDLE_MCP, 1) - at(hand, Landmark.WRIST, 1),
      )
      let moved = 0
      for (let i = 0; i < hand.length; i += LANDMARK_STRIDE) {
        moved += Math.hypot(hand[i] - previous[i], hand[i + 1] - previous[i + 1])
      }
      moved /= (hand.length / LANDMARK_STRIDE) * Math.max(palm, 1e-3)
      if (this.lost && gap < HAND_GAP_MS) this.losses++
      else if (moved / (gap / 1000) < STILL_SPEED) this.tremors.push(moved)
    }
    this.lost = false
    this.previous = hand.slice()
    this.previousAt = shownAt
  }
}

function save(blob: Blob, name: string): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}

/**
 * Records the webcam for the length of the script and saves the clip as a download. The
 * clip never leaves the machine.
 */
export async function recordClip(onProgress: (seconds: number) => void): Promise<void> {
  if (!trackingVideo()) await enableTracking()
  const stream = trackingVideo()?.srcObject
  if (!(stream instanceof MediaStream)) throw new Error('The webcam is not available.')
  const mimeType = VIDEO_TYPES.find((type) => MediaRecorder.isTypeSupported(type))
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: VIDEO_BITRATE })
  const chunks: Blob[] = []
  recorder.ondataavailable = ({ data }) => chunks.push(data)
  const stopped = new Promise((resolve) => (recorder.onstop = resolve))
  const startedAt = performance.now()
  recorder.start(1000)
  const timer = window.setInterval(() => {
    const seconds = (performance.now() - startedAt) / 1000
    onProgress(seconds)
    // The camera can be turned off halfway; what there is so far is still saved.
    if (seconds >= SCRIPT_SECONDS && recorder.state !== 'inactive') recorder.stop()
  }, 100)
  await stopped
  window.clearInterval(timer)
  const type = recorder.mimeType || 'video/webm'
  save(new Blob(chunks, { type }), `kinesis-hand.${type.includes('mp4') ? 'mp4' : 'webm'}`)
}

/** Plays a clip as if it were the webcam, and measures how it is followed. */
export async function replayClip(file: Blob): Promise<BenchReport> {
  const url = URL.createObjectURL(file)
  const meter = new BenchMeter()
  disableTracking()
  try {
    meter.start()
    await enableTracking(url)
    const video = trackingVideo()
    if (!video) throw new Error('This clip cannot be played.')
    await new Promise<void>((resolve) => {
      video.addEventListener('ended', () => resolve(), { once: true })
      video.addEventListener('emptied', () => resolve(), { once: true })
    })
    return meter.report()
  } finally {
    meter.stop()
    disableTracking()
    URL.revokeObjectURL(url)
  }
}
