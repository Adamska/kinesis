import type { HandLandmarker } from '@mediapipe/tasks-vision'

export type CameraFrame = VideoFrame | ImageBitmap

let buffer: Uint8ClampedArray<ArrayBuffer> | null = null
let context: OffscreenCanvasRenderingContext2D | null = null

/**
 * Pixels of a camera frame in main memory. A video frame is copied straight from the
 * camera's buffer; browsers that cannot do that draw the frame on a software canvas.
 */
export async function readPixels(frame: CameraFrame): Promise<ImageData> {
  if ('copyTo' in frame) {
    const { width, height } = frame.visibleRect ?? { width: frame.codedWidth, height: frame.codedHeight }
    const size = width * height * 4
    if (buffer?.length !== size) buffer = new Uint8ClampedArray(size)
    try {
      await frame.copyTo(buffer, { format: 'RGBA', layout: [{ offset: 0, stride: width * 4 }] })
      return new ImageData(buffer, width, height)
    } catch {
      // This browser does not convert the camera's format. The canvas below does.
    }
  }
  const width = 'copyTo' in frame ? frame.displayWidth : frame.width
  const height = 'copyTo' in frame ? frame.displayHeight : frame.height
  context ??= new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('No 2D canvas is available to read the camera frame.')
  if (context.canvas.width !== width) context.canvas.width = width
  if (context.canvas.height !== height) context.canvas.height = height
  context.drawImage(frame, 0, 0)
  return context.getImageData(0, 0, width, height)
}

/**
 * Keeps a CPU landmarker off the GPU. MediaPipe hands every image over as a WebGL
 * texture, and with the CPU delegate all it does with that texture is to read it back.
 * Nothing is computed in between, but reading back waits for everything the GPU has
 * queued, here the whole particle simulation. The upload is therefore skipped and the
 * read answered with the pixels themselves. Anything else still goes to WebGL.
 */
export function bypassGpu(landmarker: HandLandmarker, canvas: OffscreenCanvas): HandLandmarker {
  const gl = canvas.getContext('webgl2')
  if (!gl) return landmarker
  let pixels: ImageData | null = null

  const upload = gl.texImage2D.bind(gl) as (...args: unknown[]) => void
  gl.texImage2D = (...args: unknown[]) => {
    const source = args[args.length - 1]
    pixels = source instanceof ImageData ? source : null
    if (!pixels) upload(...args)
  }

  const read = gl.readPixels.bind(gl) as (...args: unknown[]) => void
  gl.readPixels = (...args: unknown[]) => {
    const [x, y, width, height, format, type, target, offset = 0] = args
    if (!pixels) {
      read(...args)
      return
    }
    const whole = x === 0 && y === 0 && width === pixels.width && height === pixels.height
    if (!whole || format !== gl.RGBA || type !== gl.UNSIGNED_BYTE || !(target instanceof Uint8Array)) {
      // Not the plain read-back this stands in for. The worker replaces a landmarker that
      // throws, in the end by one that does run on the GPU.
      throw new Error('MediaPipe read the camera frame in an unexpected way.')
    }
    target.set(pixels.data, offset as number)
  }
  return landmarker
}
