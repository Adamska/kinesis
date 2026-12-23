import { PALETTES } from '../config/palettes'
import { cinema } from '../store/cinema'
import { simulationBridge, useSimulationStore } from '../store/useSimulationStore'
import type { MicListener } from './MicListener'
import type { SoundEngine } from './SoundEngine'

const UPDATE_INTERVAL_MS = 1000 / 30
// Where the visitor's own choice about the sound is kept, so that it outlives the visit.
const SOUND_KEY = 'kinesis.sound'
// Radius the ball between two hands has at rest (see TwinOrb.ts).
const ORB_REST = 0.42

let engine: SoundEngine | null = null
let mic: MicListener | null = null
let timer = 0
let lastTick = 0

/**
 * Audio runs on its own 30 Hz timer, reading the simulation bridge like the HUD does;
 * nothing here touches the render loop. Both modules load on demand.
 */
function tick(): void {
  const now = performance.now()
  const delta = Math.min((now - lastTick) / 1000, 0.1)
  lastTick = now

  if (engine) {
    let speed = 0
    let pinch = 0
    let impulse = 0
    let pan = 0
    let charge = 0
    let pulse = 0
    for (const point of simulationBridge.points) {
      const pointSpeed = point.velocity.length()
      if (pointSpeed >= speed) pan = point.position.x / 2
      speed = Math.max(speed, pointSpeed)
      pinch = Math.max(pinch, point.pinch)
      impulse = Math.max(impulse, point.impulse)
      if (point.charge > charge) pulse = point.pulse
      charge = Math.max(charge, point.charge)
    }
    const { orb } = simulationBridge
    const { palette } = useSimulationStore.getState()
    engine.update(
      {
        speed,
        pinch,
        impulse,
        pan,
        charge,
        pulse,
        hush: cinema.hush,
        embers: cinema.embers,
        summons: cinema.summons,
        detonations: cinema.detonations,
        grips: cinema.grips,
        snaps: cinema.snaps,
        orb: orb.strength,
        squeeze: Math.min(Math.max(1 - Math.min(orb.length, orb.radius) / ORB_REST, 0), 1),
        orbBurst: orb.burst,
        voice: PALETTES[palette].voice,
      },
      delta,
    )
  }

  if (mic) {
    if (mic.sample(delta, now)) simulationBridge.burstRequested = true
    simulationBridge.audioLevel = mic.level
  } else simulationBridge.audioLevel = 0
}

function syncTimer(): void {
  const running = engine !== null || mic !== null
  if (running && !timer) {
    lastTick = performance.now()
    timer = window.setInterval(tick, UPDATE_INTERVAL_MS)
  } else if (!running && timer) {
    window.clearInterval(timer)
    timer = 0
    simulationBridge.audioLevel = 0
  }
}

function remember(on: boolean): void {
  try {
    window.localStorage.setItem(SOUND_KEY, on ? 'on' : 'off')
  } catch {
    // Private browsing: the choice lasts for this visit only.
  }
}

function silenced(): boolean {
  try {
    return window.localStorage.getItem(SOUND_KEY) === 'off'
  } catch {
    return false
  }
}

/** Turns the sound on or off. A visitor's own choice is remembered; `remembered` is false for ours. */
export async function toggleSound(remembered = true): Promise<void> {
  const { setSound } = useSimulationStore.getState()
  if (engine) {
    const closing = engine
    engine = null
    setSound(false)
    if (remembered) remember(false)
    syncTimer()
    await closing.dispose()
    return
  }
  const { SoundEngine } = await import('./SoundEngine')
  // Two calls in a row must not start two engines.
  if (engine) return
  engine = new SoundEngine()
  setSound(true)
  if (remembered) remember(true)
  syncTimer()
}

/**
 * The piece is meant to be heard: turning the webcam on, which takes a click or a key
 * and so may start audio, turns the sound on with it, unless the visitor has ever
 * turned the sound off themselves.
 */
export function soundAlongWithTracking(): void {
  if (engine || silenced()) return
  void toggleSound(false)
}

export async function toggleMic(): Promise<void> {
  const { setMic } = useSimulationStore.getState()
  if (mic) {
    mic.dispose()
    mic = null
    setMic('off')
    syncTimer()
    return
  }
  setMic('starting')
  try {
    const { MicListener } = await import('./MicListener')
    mic = await MicListener.open()
    setMic('on')
    syncTimer()
  } catch {
    setMic('denied')
  }
}

/** Silences everything while the tab is hidden and resumes on return. */
export function bindAudioVisibility(): () => void {
  const onChange = () => {
    if (!engine) return
    if (document.hidden) void engine.context.suspend()
    else void engine.context.resume()
  }
  document.addEventListener('visibilitychange', onChange)
  return () => document.removeEventListener('visibilitychange', onChange)
}

export function shutdownAudio(): void {
  void engine?.dispose()
  engine = null
  mic?.dispose()
  mic = null
  syncTimer()
}
