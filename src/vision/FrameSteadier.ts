import { Landmark, LANDMARK_COUNT, LANDMARK_STRIDE } from './handTopology'

// MediaPipe follows a hand that moves by less than this between two frames, in palm lengths,
// without help. Only what goes beyond is compensated, so a hand followed at a good pace is
// left alone, and one that turns back is not missed by more than it has to be.
const TOLERANCE = 0.2
// Longest movement compensated between two frames, in frame heights.
const MAX_SHIFT = 0.5
const MAX_GAP_MS = 400

/**
 * MediaPipe looks for a hand it follows where the hand was one frame earlier. When frames
 * are far apart, on a busy machine, a fast hand has left that place and is lost, and seen
 * from the back or the side it takes long to be found again. This moves each picture
 * against the hand's expected movement, so that to MediaPipe the hand barely moves, and
 * moves the landmarks back afterwards.
 */
export class FrameSteadier {
  private pixels: Uint8ClampedArray<ArrayBuffer> | null = null
  /** How far the picture is moved, in whole pixels, and the length of the palm in pixels. */
  private shiftX = 0
  private shiftY = 0
  private x = 0
  private y = 0
  private speedX = 0
  private speedY = 0
  private palm = 0
  private at = 0
  private samples = 0

  reset(): void {
    this.shiftX = this.shiftY = 0
    this.speedX = this.speedY = 0
    this.samples = 0
  }

  /** The picture taken at `time`, in milliseconds, with the hand kept in place. */
  steady(image: ImageData, time: number): ImageData {
    const { width, height } = image
    const gap = Math.min(Math.max(time - this.at, 0), MAX_GAP_MS)
    if (this.samples > 1) {
      const moveX = this.speedX * gap * width
      const moveY = this.speedY * gap * height
      const length = Math.hypot(moveX, moveY)
      const excess = Math.min(length - TOLERANCE * this.palm, MAX_SHIFT * height)
      if (excess > 0) {
        this.shiftX -= Math.round((moveX * excess) / length)
        this.shiftY -= Math.round((moveY * excess) / length)
      }
    }
    const { shiftX, shiftY } = this
    if (shiftX === 0 && shiftY === 0) return image

    const source = image.data
    if (this.pixels?.length !== source.length) this.pixels = new Uint8ClampedArray(source.length)
    const target = this.pixels.fill(0)
    const from = Math.max(-shiftX, 0)
    const to = Math.min(width - shiftX, width)
    if (from < to) {
      for (let row = Math.max(shiftY, 0); row < Math.min(height + shiftY, height); row++) {
        const start = (row - shiftY) * width
        target.set(source.subarray((start + from) * 4, (start + to) * 4), (row * width + from + shiftX) * 4)
      }
    }
    return new ImageData(target, width, height)
  }

  /** Puts landmarks found in the steadied picture back where they are in the real one. */
  restore(hand: Float32Array, image: ImageData, time: number): void {
    let x = 0
    let y = 0
    for (let i = 0; i < hand.length; i += LANDMARK_STRIDE) {
      hand[i] -= this.shiftX / image.width
      hand[i + 1] -= this.shiftY / image.height
      x += hand[i] / LANDMARK_COUNT
      y += hand[i + 1] / LANDMARK_COUNT
    }
    const middle = Landmark.MIDDLE_MCP * LANDMARK_STRIDE
    this.palm = Math.hypot(
      (hand[middle] - hand[0]) * image.width,
      (hand[middle + 1] - hand[1]) * image.height,
      (hand[middle + 2] - hand[2]) * image.width,
    )
    const gap = time - this.at
    if (this.samples > 0 && gap > 0) {
      this.speedX = (x - this.x) / gap
      this.speedY = (y - this.y) / gap
    }
    this.x = x
    this.y = y
    this.at = time
    this.samples++
  }
}
