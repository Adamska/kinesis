// A capture time this far from now is on some other clock and is not used.
const MAX_AGE_MS = 1000
// The shortest delay seen creeps up this much per frame, so it adapts when a camera slows.
const RELAX_MS = 0.02

/**
 * Times camera frames by when they were taken. Frame callbacks only fire as the screen
 * refreshes, so timing frames by them is off by up to a refresh, differently for each
 * frame, and a hand moving evenly seems to speed up and slow down. The time of capture is
 * even; the shortest delay seen until the callback is added back, so frames are still
 * dated by when they could first be used.
 */
export class CaptureClock {
  private delay = Number.POSITIVE_INFINITY

  date(now: number, capturedAt: number | undefined): number {
    if (capturedAt === undefined || Math.abs(now - capturedAt) > MAX_AGE_MS) return now
    this.delay = Math.min(this.delay + RELAX_MS, now - capturedAt)
    return Math.min(capturedAt + this.delay, now)
  }
}
