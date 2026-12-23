import { simulationBridge } from '../store/useSimulationStore'
import { CaptureClock } from './CaptureClock'
import { GestureExtractor } from './GestureExtractor'
import type { CameraFrame } from './framePixels'
import { HandScout } from './HandScout'
import { assignHandSlots } from './handSlots'
import type { LoadStage } from './landmarkProtocol'
import type { LandmarkWorker } from './LandmarkWorker'
import { trackingProbe } from './trackingProbe'

export type TrackerStage = 'permission' | LoadStage

export interface TrackerEvents {
  onStage: (stage: TrackerStage) => void
  onFailure: (error: unknown) => void
}

const POLL_INTERVAL_MS = 1000 / 30
const DEFAULT_ASPECT = 4 / 3

function openCamera(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    // The detector works at a lower resolution than this, so larger frames gain nothing.
    video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60 } },
  })
}

/** The video's current frame. A VideoFrame gives access to its pixels without the GPU. */
async function grabFrame(video: HTMLVideoElement): Promise<CameraFrame> {
  return 'VideoFrame' in window ? new VideoFrame(video) : createImageBitmap(video)
}

/**
 * Owns the camera stream for one tracking session. Camera frames are taken from an
 * offscreen video as they are decoded and transferred to the landmark worker, where
 * MediaPipe runs. Neither startup nor inference ever occupies the main thread, and
 * results go straight into the simulation bridge without touching React.
 */
export class HandTracker {
  readonly video = document.createElement('video')

  private readonly worker: LandmarkWorker
  private readonly gestures = simulationBridge.hands.map((hand) => new GestureExtractor(hand))
  private readonly events: TrackerEvents
  private readonly clock = new CaptureClock()
  private readonly recording: string | null
  private scout: HandScout | null = null
  private following = false
  private skipped = 0
  private stream: MediaStream | null = null
  private cameraOpen = false
  private detachStage: () => void
  private timer = 0
  private disposed = false
  private awaitingResult = false
  private frameCallbacksSeen = false
  private frameReady = false
  private lastVideoTime = -1
  /** When the pending frame was shown, and when the one being detected was. */
  private frameAt = 0
  private sentAt = 0

  /** Reads the webcam or, given the URL of a `recording`, plays that instead. */
  constructor(worker: LandmarkWorker, events: TrackerEvents, recording: string | null = null) {
    this.worker = worker
    this.recording = recording
    this.events = events
    this.detachStage = worker.onStage((stage) => this.cameraOpen && events.onStage(stage))
  }

  async start(): Promise<void> {
    this.events.onStage('permission')
    // The permission prompt and the model, which may already be preloaded, are
    // independent, so they are awaited together.
    const [camera, model] = await Promise.allSettled([
      (this.recording ? Promise.resolve(null) : openCamera()).then((stream) => {
        this.stream = stream
        this.cameraOpen = true
        this.events.onStage(this.worker.stage)
      }),
      this.worker.ready,
    ])
    const failure = [camera, model].find((result) => result.status === 'rejected')
    if (failure || this.disposed) {
      this.dispose()
      if (failure) throw failure.reason
      return
    }

    this.video.muted = true
    this.video.playsInline = true
    if (this.recording) this.video.src = this.recording
    else this.video.srcObject = this.stream
    await this.video.play()
    this.worker.attach(
      (hands, left, following, inferenceMs) => this.receive(hands, left, following, inferenceMs),
      (error) => this.events.onFailure(error),
    )
    this.startSampling()
    if (HandScout.affordable) this.scout = new HandScout(this.worker)
  }

  dispose(): void {
    this.disposed = true
    window.clearTimeout(this.timer)
    this.detachStage()
    this.worker.attach(null)
    this.scout?.dispose()
    this.scout = null
    this.stream?.getTracks().forEach((track) => track.stop())
    this.stream = null
    this.video.srcObject = null
    this.video.removeAttribute('src')
    this.gestures.forEach((gesture) => gesture.release())
    simulationBridge.telemetry.inferenceMs = 0
    simulationBridge.telemetry.downloadedBytes = 0
  }

  /**
   * Video frame callbacks fire as each camera frame is decoded, which removes up to a
   * full polling interval of latency. A timer poll covers browsers without them and
   * stands down as soon as the first callback arrives.
   */
  private startSampling(): void {
    const { video } = this
    if ('requestVideoFrameCallback' in video) {
      const onFrame = (_: number, { captureTime }: VideoFrameCallbackMetadata) => {
        if (this.disposed) return
        this.frameCallbacksSeen = true
        if (this.frameReady) this.skipped++
        this.frameReady = true
        this.frameAt = this.clock.date(performance.now(), captureTime)
        video.requestVideoFrameCallback(onFrame)
        this.capture()
      }
      video.requestVideoFrameCallback(onFrame)
    }
    this.poll()
  }

  // Without frame callbacks the best available signal is the playback clock. On a live
  // stream it advances continuously, so this path may resend a frame occasionally.
  private readonly poll = (): void => {
    if (this.disposed || this.frameCallbacksSeen) return
    this.timer = window.setTimeout(this.poll, POLL_INTERVAL_MS)
    if (this.video.currentTime === this.lastVideoTime) return
    this.lastVideoTime = this.video.currentTime
    this.frameReady = true
    this.frameAt = performance.now()
    this.capture()
  }

  /** Sends the pending camera frame once the worker is idle and the page is visible. */
  private capture(): void {
    const { video } = this
    const decoded = video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
    if (document.hidden || this.awaitingResult || !this.frameReady || !decoded) return
    this.frameReady = false
    this.awaitingResult = true
    this.sentAt = this.frameAt

    grabFrame(video).then(
      (frame) => {
        if (this.disposed) {
          frame.close()
          return
        }
        // The scout takes its copy first: the frame itself is handed over for good.
        if (this.following) this.scout?.look(frame, performance.now())
        this.worker.detect(frame)
      },
      () => {
        this.awaitingResult = false
      },
    )
  }

  private receive(hands: Float32Array[], left: boolean[], following: boolean, inferenceMs: number): void {
    this.awaitingResult = false
    this.following = following
    if (this.disposed) return
    const telemetry = simulationBridge.telemetry
    telemetry.inferenceMs += (inferenceMs - telemetry.inferenceMs) * 0.2
    const aspect = this.video.videoWidth / this.video.videoHeight || DEFAULT_ASPECT
    const now = performance.now()
    trackingProbe.listener?.({ shownAt: this.sentAt, now, inferenceMs, skipped: this.skipped, hands })
    this.skipped = 0
    assignHandSlots(hands, simulationBridge.hands).forEach((landmarks, slot) => {
      const index = landmarks ? hands.indexOf(landmarks) : -1
      this.gestures[slot].update(landmarks, left[index] ?? false, aspect, now, this.sentAt)
    })
    // A frame that was decoded while the worker was busy is sent right away.
    this.capture()
  }
}
