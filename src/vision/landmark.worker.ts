import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision'
import { FrameSteadier } from './FrameSteadier'
import { bypassGpu, readPixels, type CameraFrame } from './framePixels'
import { Landmark, LANDMARK_COUNT, LANDMARK_STRIDE, MAX_HANDS } from './handTopology'
import type { WorkerRequest, WorkerResponse, WorkerRole } from './landmarkProtocol'

// The WASM runtime must match the installed @mediapipe/tasks-vision version exactly.
const WASM_ROOT = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm'
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'

const PROGRESS_INTERVAL_MS = 100
const WARMUP_SIZE = 128

interface WorkerScope {
  ModuleFactory?: unknown
  postMessage(message: WorkerResponse, transfer?: Transferable[]): void
  addEventListener(type: 'message', listener: (event: MessageEvent<WorkerRequest>) => void): void
}

const scope = self as unknown as WorkerScope

// With room for a second hand, MediaPipe searches the whole frame for one every time,
// which takes several times as long as following a hand. While a single hand is up, a
// landmarker limited to one hand follows it, and the full one only looks for a second
// hand now and then. That search holds up the next frame, which would show as a hitch in
// a moving hand, so a scout does it in a worker of its own where the machine has room for
// one. Without a scout it waits for the hand to be still, up to a limit.
const SEARCH_STILL_MS = 700
const SEARCH_MOVING_MS = 4000
// Speed under which a hand is still, in palm lengths per second.
const STILL_SPEED = 0.6
// Frames in a row with a single hand before the lighter landmarker takes over.
const SINGLE_FRAMES = 3
// Two detections closer than this share of a palm are the same hand found twice.
const DUPLICATE_DISTANCE = 0.4
// Replacements of a landmarker, without a working frame in between, before giving up.
const MAX_REBUILDS = 3

interface Slot {
  readonly numHands: number
  landmarker: HandLandmarker | null
  rebuilds: number
  /** Timestamp of its latest image. */
  time: number
}

const pair: Slot = { numHands: MAX_HANDS, landmarker: null, rebuilds: 0, time: 0 }
const solo: Slot = { numHands: 1, landmarker: null, rebuilds: 0, time: 0 }
let create: ((numHands: number, delegate: 'GPU' | 'CPU') => Promise<HandLandmarker>) | null = null
let fatal: unknown = null
let role: WorkerRole = 'leader'
let scouted = false
let following = false
let singleFrames = 0
let secondSeen = false
const steadier = new FrameSteadier()
let searchedAt = 0
let lastHand: Float32Array | null = null
let lastHandAt = 0
let speed = 0
let receivedBytes = 0
let lastProgressAt = 0

/** Streams a download so the main thread can show how much has arrived. */
async function download(url: string, type: string): Promise<Blob> {
  const response = await fetch(url)
  if (!response.ok || !response.body) throw new Error(`Request for ${url} failed with ${response.status}`)

  const reader = response.body.getReader()
  const chunks: BlobPart[] = []
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    receivedBytes += value.byteLength
    const now = performance.now()
    if (now - lastProgressAt > PROGRESS_INTERVAL_MS) {
      lastProgressAt = now
      scope.postMessage({ type: 'progress', bytes: receivedBytes })
    }
  }
  scope.postMessage({ type: 'progress', bytes: receivedBytes })
  return new Blob(chunks, { type })
}

async function initialize(): Promise<void> {
  scope.postMessage({ type: 'stage', stage: 'download' })
  const fileset = await FilesetResolver.forVisionTasks(WASM_ROOT, true)
  const [runtime, model] = await Promise.all([
    download(fileset.wasmBinaryPath, 'application/wasm'),
    download(MODEL_URL, 'application/octet-stream'),
  ])

  scope.postMessage({ type: 'stage', stage: 'compile' })
  // MediaPipe is handed the bytes that were just downloaded, so nothing is fetched twice.
  const wasmBinaryPath = URL.createObjectURL(runtime)
  const modelAssetBuffer = new Uint8Array(await model.arrayBuffer())
  // The loader script leaves a factory on the global scope and MediaPipe clears it after
  // each use, but a module only ever runs once. Putting the factory back lets a second
  // landmarker be created, and the GPU take over when the CPU fails.
  await import(/* @vite-ignore */ fileset.wasmLoaderPath)
  const factory = scope.ModuleFactory
  const build = async (numHands: number, delegate: 'GPU' | 'CPU') => {
    scope.ModuleFactory = factory
    const canvas = new OffscreenCanvas(1, 1)
    const landmarker = await HandLandmarker.createFromOptions(
      { ...fileset, wasmBinaryPath },
      {
        baseOptions: { modelAssetBuffer: modelAssetBuffer.slice(), delegate },
        canvas,
        runningMode: 'VIDEO',
        numHands,
        minHandDetectionConfidence: 0.5,
        // Finding a hand takes a clear view; keeping one tolerates motion blur and
        // large jumps between frames, so a fast hand is not dropped.
        minHandPresenceConfidence: 0.3,
        minTrackingConfidence: 0.2,
      },
    )
    return delegate === 'CPU' ? bypassGpu(landmarker, canvas) : landmarker
  }
  // The runtime's URL stays valid, because a landmarker that fails later is rebuilt from it.
  create = build
  // Alone, the GPU is faster. Here it also draws the particles, and a detection waits
  // behind them at each of its many round trips: on a busy GPU that means a few hands per
  // second and freezes. The CPU keeps a steady pace whatever the GPU is doing.
  const load = (numHands: number) => build(numHands, 'CPU').catch(() => build(numHands, 'GPU'))
  pair.landmarker = await load(pair.numHands)
  if (role === 'leader') solo.landmarker = await load(solo.numHands)

  // The first inference sets up the delegate; paying for it here keeps
  // the first real camera frame fast.
  scope.postMessage({ type: 'stage', stage: 'warmup' })
  const blank = new ImageData(WARMUP_SIZE, WARMUP_SIZE)
  for (const slot of role === 'leader' ? [pair, solo] : [pair]) runSlot(slot, blank, performance.now())
  scope.postMessage({ type: 'ready' })
}

interface Detection {
  hands: Float32Array[]
  left: boolean[]
}

/** Landmarks of the detected hands, without a hand that was found twice. */
function run(landmarker: HandLandmarker, image: ImageData, now: number): Detection {
  const result = landmarker.detectForVideo(image, now)
  const hands: Float32Array[] = []
  const left: boolean[] = []
  for (const [index, hand] of result.landmarks.entries()) {
    if (hand.length < LANDMARK_COUNT) continue
    const packed = new Float32Array(LANDMARK_COUNT * LANDMARK_STRIDE)
    for (let landmark = 0; landmark < LANDMARK_COUNT; landmark++) {
      packed[landmark * LANDMARK_STRIDE] = hand[landmark].x
      packed[landmark * LANDMARK_STRIDE + 1] = hand[landmark].y
      packed[landmark * LANDMARK_STRIDE + 2] = hand[landmark].z
    }
    if (hands.some((other) => isSameHand(other, packed))) continue
    hands.push(packed)
    left.push(result.handedness[index]?.[0]?.categoryName === 'Left')
  }
  return { hands, left }
}

function palmLength(hand: Float32Array): number {
  const middle = Landmark.MIDDLE_MCP * LANDMARK_STRIDE
  return Math.max(Math.hypot(hand[middle] - hand[0], hand[middle + 1] - hand[1], hand[middle + 2] - hand[2]), 1e-4)
}

function meanDistance(a: Float32Array, b: Float32Array): number {
  let distance = 0
  for (let i = 0; i < a.length; i += LANDMARK_STRIDE) distance += Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1])
  return distance / LANDMARK_COUNT
}

function isSameHand(a: Float32Array, b: Float32Array): boolean {
  return meanDistance(a, b) < DUPLICATE_DISTANCE * palmLength(a)
}

/** Runs a landmarker. One that throws stays broken, so it is replaced in the background. */
function runSlot(slot: Slot, image: ImageData, now: number): Detection | null {
  const { landmarker } = slot
  if (!landmarker) return null
  // MediaPipe fails for good on a timestamp it has already seen, and the same frame can
  // be shown to a landmarker twice.
  slot.time = Math.max(now, slot.time + 1)
  try {
    const found = run(landmarker, image, slot.time)
    slot.rebuilds = 0
    return found
  } catch (error) {
    console.warn(`The hand landmarker for ${slot.numHands} hand(s) failed and is being replaced.`, error)
    slot.landmarker = null
    try {
      landmarker.close()
    } catch {
      // It is already unusable, and nothing else holds on to it.
    }
    void rebuild(slot, error)
    return null
  }
}

async function rebuild(slot: Slot, cause: unknown): Promise<void> {
  if (!create || ++slot.rebuilds > MAX_REBUILDS) {
    // Without the light landmarker tracking is only slower; without the full one it ends.
    if (slot === pair) fatal = cause
    return
  }
  try {
    // A delegate that fails twice in a row is not trusted a third time.
    slot.landmarker = await create(slot.numHands, slot.rebuilds === 1 ? 'CPU' : 'GPU')
  } catch (error) {
    await rebuild(slot, error)
  }
}

/** The single hand the light landmarker sees, if any. */
function follow(image: ImageData, now: number, takenAt: number): Detection | null {
  const found = runSlot(solo, steadier.steady(image, takenAt), now)
  following = found !== null && found.hands.length > 0
  if (!found || !following) {
    lastHand = null
    steadier.reset()
    return null
  }
  const [hand] = found.hands
  steadier.restore(hand, image, takenAt)
  speed = lastHand ? handSpeed(lastHand, hand, (now - lastHandAt) / 1000) : Infinity
  // The original is transferred away with the result.
  lastHand = hand.slice()
  lastHandAt = now
  return found
}

/** Mean speed of the landmarks, in palm lengths per second. */
function handSpeed(from: Float32Array, to: Float32Array, seconds: number): number {
  return meanDistance(from, to) / palmLength(to) / Math.max(seconds, 1e-3)
}

/** Follows a single hand with the light landmarker, and anything else with the full one. */
function track(image: ImageData, now: number, takenAt: number): Detection {
  if (following) {
    // A second hand is taken on only once both are seen in the same picture. The full
    // landmarker does not know the hand being followed and has to find it from scratch,
    // which from the back or edge-on it often cannot: letting go of it first would lose it.
    if (secondSeen) {
      secondSeen = false
      const both = runSlot(pair, image, now)
      if (both && both.hands.length > 1) {
        followBoth()
        return both
      }
    }
    const followed = follow(image, now, takenAt)
    if (followed) return followed
    singleFrames = 0
  }
  const found = runSlot(pair, image, now)
  // While the full landmarker is being replaced, the light one keeps the hand alive.
  if (!found) return follow(image, now, takenAt) ?? { hands: [], left: [] }
  searchedAt = now
  singleFrames = found.hands.length === 1 ? singleFrames + 1 : 0
  // The light landmarker takes over only once it sees the hand itself.
  if (singleFrames >= SINGLE_FRAMES) return follow(image, now, takenAt) ?? found
  return found
}

/** Looks for a second hand beside the one being followed, when that is due. */
function search(image: ImageData, now: number): void {
  if (scouted || !following || now - searchedAt < (speed < STILL_SPEED ? SEARCH_STILL_MS : SEARCH_MOVING_MS)) return
  searchedAt = now
  const found = runSlot(pair, image, now)
  if (found && found.hands.length > 1) followBoth()
}

/** Leaves both hands to the full landmarker, which has just seen them. */
function followBoth(): void {
  following = false
  secondSeen = false
  singleFrames = 0
  steadier.reset()
}

async function detect(frame: CameraFrame): Promise<void> {
  const startedAt = performance.now()
  try {
    if (fatal) throw fatal
    // Frames are dated by the camera: a busy machine takes them up at uneven intervals.
    const takenAt = 'timestamp' in frame ? frame.timestamp / 1000 : startedAt
    const image = await readPixels(frame)
    const found = role === 'scout' ? (runSlot(pair, image, startedAt) ?? { hands: [], left: [] }) : track(image, startedAt, takenAt)
    const inferenceMs = performance.now() - startedAt
    scope.postMessage(
      { type: 'result', ...found, following, inferenceMs },
      found.hands.map((array) => array.buffer),
    )
    // After the result, so that this frame at least is not held up by it.
    search(image, startedAt)
  } finally {
    frame.close()
  }
}

scope.addEventListener('message', ({ data }) => {
  if (data.type === 'frame') {
    detect(data.frame).catch((error: unknown) => {
      // Thrown outside the promise, so that it reaches the page as a worker error.
      setTimeout(() => {
        throw error
      })
    })
    return
  }
  if (data.type === 'scouted') {
    scouted = data.scouted
    return
  }
  if (data.type === 'second-hand') {
    secondSeen = true
    return
  }
  role = data.role
  initialize().catch((error: unknown) => {
    scope.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) })
  })
})
