import type { CameraFrame } from './framePixels'
import { LandmarkWorker } from './LandmarkWorker'

const INTERVAL_MS = 220
// Two workers and the renderer each keep a core busy; below this many the scout would
// slow down the very hand it is meant to leave alone.
const MIN_CORES = 6

async function duplicate(frame: CameraFrame): Promise<CameraFrame> {
  return 'clone' in frame ? frame.clone() : createImageBitmap(frame)
}

/**
 * Looks for a second hand in a worker of its own while the leading worker follows the
 * first. Searching a whole frame takes several times as long as following a hand, and in
 * the leading worker it showed as a hitch every time. Without a scout, on a small machine
 * or after a failure, the leader goes back to searching by itself.
 */
export class HandScout {
  private readonly leader: LandmarkWorker
  private worker: LandmarkWorker | null = null
  private busy = true
  private lookedAt = Number.NEGATIVE_INFINITY

  static get affordable(): boolean {
    return (navigator.hardwareConcurrency ?? 0) >= MIN_CORES
  }

  constructor(leader: LandmarkWorker) {
    this.leader = leader
    const worker = new LandmarkWorker('scout')
    this.worker = worker
    worker.attach(
      (hands) => {
        this.busy = false
        if (hands.length > 1) leader.announceSecondHand()
      },
      (error) => this.fail(error),
    )
    worker.ready.then(
      () => {
        if (this.worker !== worker) return
        this.busy = false
        leader.setScouted(true)
      },
      (error: unknown) => this.fail(error),
    )
  }

  /** Looks at a copy of `frame` if it is time to. */
  look(frame: CameraFrame, now: number): void {
    if (this.busy || !this.worker || now - this.lookedAt < INTERVAL_MS) return
    this.busy = true
    this.lookedAt = now
    duplicate(frame).then(
      (copy) => {
        if (this.worker) this.worker.detect(copy)
        else copy.close()
      },
      () => {
        this.busy = false
      },
    )
  }

  dispose(): void {
    if (!this.worker) return
    this.worker.terminate()
    this.worker = null
    this.leader.setScouted(false)
  }

  private fail(error: unknown): void {
    if (!this.worker) return
    console.warn('The search for a second hand falls back to the leading worker.', error)
    this.dispose()
  }
}
