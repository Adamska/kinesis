import { useEffect, useRef, useState } from 'react'
import { cinema } from '../../store/cinema'
import { simulationBridge } from '../../store/useSimulationStore'
import { CLOSING_HAND, CLOSING_HAND_ASPECT } from '../../vision/closingHand'
import { FINGERTIPS, HAND_BONES, Landmark, LANDMARK_STRIDE } from '../../vision/handTopology'

/** What the ghost hand can show: how to bring a hand in, then one gesture after another. */
type Figure = 'raise' | 'hold' | 'fist' | 'pinch' | 'two'
type Lesson = Exclude<Figure, 'raise'>

const LESSONS: readonly Lesson[] = ['hold', 'fist', 'pinch', 'two']
// Read by screen readers only: on screen the hand does the talking.
const LABELS: Record<Figure, string> = {
  raise: 'Raise an open hand in front of the camera',
  hold: 'Hold your open hand still until the fluid takes its shape',
  fist: 'Close your fist and hold it until it goes off',
  pinch: 'Pinch thumb and index to gather the fluid, then let go',
  two: 'Bring both open hands close together to hold a ball of fluid',
}
// Seconds one loop of each figure lasts.
const PERIODS: Record<Figure, number> = { raise: 2.4, hold: 3, fist: 3.4, pinch: 2.8, two: 3.4 }
// A lesson nobody takes up gives way to the next after this long with a hand in view.
const LESSON_SECONDS = 28
// The coach steps back for a moment after a lesson is learned, and waits this long
// without a hand before it shows how to bring one in.
const PAUSE_SECONDS = 2.2
const ABSENT_SECONDS = 1.4
const STORAGE_KEY = 'kinesis.coached'
const SIZE = 148
const SIGNAL = '215 244 255'
const TAU = Math.PI * 2

const smooth = (from: number, to: number, x: number) => {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1)
  return t * t * (3 - 2 * t)
}

type Point = readonly [number, number]

// Center and height of the recorded open hand in its frame, so that the ghost can be
// drawn at any size around its own middle.
const OPEN = CLOSING_HAND[0]
const span = (axis: number) => {
  const values = OPEN.filter((_, index) => index % LANDMARK_STRIDE === axis)
  return [Math.min(...values), Math.max(...values)] as const
}
const [LEFT, RIGHT] = span(0)
const [TOP, BOTTOM] = span(1)
const HAND_HEIGHT = BOTTOM - TOP

/**
 * The 21 joints of a hand `closing` of the way to a fist and `pinching` of the way to a
 * pinch, mirrored like the view, in units of the open hand's height around its middle.
 */
function pose(closing: number, pinching: number): Point[] {
  const frame = closing * (CLOSING_HAND.length - 1)
  const from = CLOSING_HAND[Math.floor(frame)]
  const to = CLOSING_HAND[Math.min(Math.floor(frame) + 1, CLOSING_HAND.length - 1)]
  const blend = frame % 1
  const joints: [number, number][] = []
  for (let index = 0; index < from.length; index += LANDMARK_STRIDE) {
    const at = (axis: number) => from[index + axis] + (to[index + axis] - from[index + axis]) * blend
    joints.push([
      (((LEFT + RIGHT) / 2 - at(0)) * CLOSING_HAND_ASPECT) / HAND_HEIGHT,
      (at(1) - (TOP + BOTTOM) / 2) / HAND_HEIGHT,
    ])
  }
  if (pinching > 0) {
    // No pinch was recorded: thumb and index are bent toward a point between them.
    const mid = (a: Point, b: Point, share = 0.5): [number, number] => [
      a[0] + (b[0] - a[0]) * share,
      a[1] + (b[1] - a[1]) * share,
    ]
    const meet = mid(mid(joints[Landmark.THUMB_TIP], joints[Landmark.INDEX_TIP]), mid(joints[2], joints[5]), 0.3)
    const bend = (joint: number, share: number) => (joints[joint] = mid(joints[joint], meet, share * pinching))
    bend(3, 0.45)
    bend(Landmark.THUMB_TIP, 1)
    bend(6, 0.3)
    bend(7, 0.65)
    bend(Landmark.INDEX_TIP, 1)
  }
  return joints
}

interface Placement {
  x: number
  y: number
  scale: number
  alpha: number
  flip?: boolean
}

function drawHand(context: CanvasRenderingContext2D, joints: Point[], { x, y, scale, alpha, flip }: Placement): void {
  if (alpha <= 0.01) return
  const px = (joint: number) => x + joints[joint][0] * scale * (flip ? -1 : 1)
  const py = (joint: number) => y + joints[joint][1] * scale
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.lineWidth = 2.4
  context.strokeStyle = `rgb(${SIGNAL} / ${0.85 * alpha})`
  context.beginPath()
  for (const [from, to] of HAND_BONES) {
    context.moveTo(px(from), py(from))
    context.lineTo(px(to), py(to))
  }
  context.stroke()
  context.fillStyle = `rgb(255 255 255 / ${alpha})`
  for (const tip of FINGERTIPS) {
    context.beginPath()
    context.arc(px(tip), py(tip), 2, 0, TAU)
    context.fill()
  }
}

function ring(context: CanvasRenderingContext2D, x: number, y: number, radius: number, alpha: number, sweep = 1): void {
  if (alpha <= 0.01 || radius <= 0) return
  context.lineWidth = 1.5
  context.strokeStyle = `rgb(${SIGNAL} / ${alpha})`
  context.beginPath()
  context.arc(x, y, radius, -Math.PI / 2, -Math.PI / 2 + TAU * sweep)
  context.stroke()
}

function glow(context: CanvasRenderingContext2D, x: number, y: number, radius: number, alpha: number): void {
  if (alpha <= 0.01 || radius <= 0) return
  const gradient = context.createRadialGradient(x, y, 0, x, y, radius)
  gradient.addColorStop(0, `rgb(255 255 255 / ${alpha})`)
  gradient.addColorStop(1, `rgb(${SIGNAL} / 0)`)
  context.fillStyle = gradient
  context.beginPath()
  context.arc(x, y, radius, 0, TAU)
  context.fill()
}

/** Draws one figure at `t`, its progress through one loop from 0 to 1. */
function drawFigure(context: CanvasRenderingContext2D, figure: Figure, t: number): void {
  const center = SIZE / 2
  const scale = SIZE * 0.6
  // A veil of darkness behind the figure keeps it legible over bright matter.
  const veil = context.createRadialGradient(center, center, SIZE * 0.2, center, center, SIZE / 2)
  veil.addColorStop(0, 'rgb(5 6 8 / 0.5)')
  veil.addColorStop(1, 'rgb(5 6 8 / 0)')
  context.fillStyle = veil
  context.fillRect(0, 0, SIZE, SIZE)
  // Every loop fades in and out, so its restart is never a jump.
  const loop = smooth(0, 0.12, t) * (1 - smooth(0.9, 1, t))
  const palm = (joints: Point[], placement: Placement): Point => [
    placement.x + ((joints[0][0] + joints[9][0]) / 2) * placement.scale,
    placement.y + ((joints[0][1] + joints[9][1]) / 2) * placement.scale,
  ]

  if (figure === 'raise') {
    const rise = 1 - smooth(0, 0.5, t)
    drawHand(context, pose(0, 0), { x: center, y: center + 4 + rise * 30, scale, alpha: loop * (1 - 0.6 * rise) })
    return
  }
  if (figure === 'hold') {
    const joints = pose(0, 0)
    const placement = { x: center, y: center + 4, scale, alpha: loop }
    const filled = smooth(0.15, 0.72, t)
    glow(context, center, center, 60, 0.3 * smooth(0.7, 0.8, t) * loop)
    drawHand(context, joints, placement)
    ring(context, center, center, SIZE / 2 - 4, 0.75 * loop, filled)
    return
  }
  if (figure === 'fist') {
    const closing = smooth(0.1, 0.3, t)
    const charge = smooth(0.3, 0.82, t)
    const blast = smooth(0.82, 1, t)
    const joints = pose(closing, 0)
    const placement = { x: center, y: center + 4, scale, alpha: smooth(0, 0.12, t) * (1 - smooth(0.82, 0.9, t)) }
    const [x, y] = palm(joints, placement)
    // The fist's heartbeat quickens as it charges.
    const beat = 0.5 + 0.5 * Math.sin(TAU * (2 * charge + 6 * charge * charge))
    glow(context, x, y, 16 + 26 * charge, charge * (0.35 + 0.4 * beat) * (1 - blast))
    drawHand(context, joints, placement)
    ring(context, x, y, 10 + 54 * blast, blast > 0 ? 0.9 * (1 - blast) : 0)
    return
  }
  if (figure === 'pinch') {
    const pinching = smooth(0.1, 0.32, t) * (1 - smooth(0.68, 0.76, t))
    const release = smooth(0.72, 1, t)
    const joints = pose(0, pinching)
    const placement = { x: center, y: center + 4, scale, alpha: loop }
    const x = placement.x + joints[Landmark.INDEX_TIP][0] * scale
    const y = placement.y + joints[Landmark.INDEX_TIP][1] * scale
    glow(context, x, y, 8 + 14 * smooth(0.32, 0.68, t), pinching * 0.8)
    drawHand(context, joints, placement)
    ring(context, x, y, 6 + 40 * release, release > 0 ? 0.85 * (1 - release) : 0)
    return
  }
  // Two hands and the ball between them, squeezed and let out again.
  const gap = 30 + 9 * Math.cos(TAU * t)
  const joints = pose(0, 0)
  const small = scale * 0.55
  glow(context, center, center + 10, gap - 8, 0.75 * loop)
  ring(context, center, center + 10, gap - 12, 0.5 * loop)
  drawHand(context, joints, { x: center - gap - 10, y: center + 6, scale: small, alpha: loop })
  drawHand(context, joints, { x: center + gap + 10, y: center + 6, scale: small, alpha: loop, flip: true })
}

const coached = () => {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

/** Whether the visitor has just done what a lesson shows. */
function learned(lesson: Lesson, detonations: number): boolean {
  const { points, orb, telemetry } = simulationBridge
  if (lesson === 'hold') return points.some((point) => point.sculpt > 0.9)
  if (lesson === 'fist') return cinema.detonations > detonations
  if (lesson === 'pinch') return telemetry.source === 'tracking' && telemetry.gesture === 'pinch'
  return orb.strength > 0.5
}

/**
 * A ghost hand that shows the gestures one at a time, in place of instructions: how to
 * bring a hand in, then hold it open, make a fist, pinch, and use both hands. Each
 * lesson leaves as soon as the visitor has done it, and for good once all are done.
 */
export function GestureCoach() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [figure, setFigure] = useState<Figure | null>(null)
  const [done, setDone] = useState(coached)

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (done || !canvas || !context) return
    const ratio = Math.min(window.devicePixelRatio, 2)
    canvas.width = SIZE * ratio
    canvas.height = SIZE * ratio

    const remaining = new Set<Lesson>(LESSONS)
    const detonations = cinema.detonations
    let shown: Figure | null = null
    let startedAt = performance.now()
    let studied = 0
    let pausedUntil = 0
    let absentSince = performance.now() - ABSENT_SECONDS * 1000
    let last = performance.now()
    let frame = 0

    const show = (next: Figure | null, now: number) => {
      if (next === shown) return
      shown = next
      startedAt = now
      setFigure(next)
    }

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick)
      const dt = Math.min((now - last) / 1000, 0.1)
      last = now
      const present = simulationBridge.hands.some((hand) => hand.visible)
      if (present) absentSince = now

      // Whatever the visitor does counts, in any order.
      for (const lesson of remaining) {
        if (!learned(lesson, detonations)) continue
        remaining.delete(lesson)
        studied = 0
        pausedUntil = now + PAUSE_SECONDS * 1000
      }
      const [lesson] = LESSONS.filter((candidate) => remaining.has(candidate))
      if (lesson === undefined) {
        try {
          window.localStorage.setItem(STORAGE_KEY, '1')
        } catch {
          // Private browsing: the coach simply comes back next visit.
        }
        setDone(true)
        return
      }
      if (present && shown === lesson) studied += dt
      if (studied > LESSON_SECONDS) {
        remaining.delete(lesson)
        studied = 0
        pausedUntil = now + PAUSE_SECONDS * 1000
      }

      const absent = now - absentSince > ABSENT_SECONDS * 1000
      // Only the first figure of a loop may change, so none is cut off halfway.
      const period = shown ? PERIODS[shown] * 1000 : 1
      const fresh = shown === null || (now - startedAt) % period < 34
      if (now < pausedUntil) show(null, now)
      else if (fresh) show(absent ? 'raise' : lesson, now)

      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      context.clearRect(0, 0, SIZE, SIZE)
      if (shown) drawFigure(context, shown, ((now - startedAt) / (PERIODS[shown] * 1000)) % 1)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [done])

  if (done) return null
  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={figure ? LABELS[figure] : undefined}
      aria-hidden={figure === null}
      className="opacity-80"
      style={{ width: SIZE, height: SIZE }}
    />
  )
}
