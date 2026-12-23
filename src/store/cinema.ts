import { REDUCED_MOTION } from '../config/motion'

/** Seconds a charged fist collapses on itself before it detonates. */
export const IMPLODE_SECONDS = 0.6
/** Seconds the fluid stands still before it rushes into a hand that has just appeared. */
export const FREEZE_SECONDS = 0.22

const FREEZE_SCALE = 0.05
const IMPLODE_SCALE = 0.3
// A detonation starts in slow motion, holds it for a moment, then runs back up to speed.
const BLAST_SCALE = 0.2
const BLAST_HOLD_SECONDS = 0.3
const BLAST_RECOVER_SECONDS = 1.1
// A closing fist catches the fluid, and a snap of the fingers stops it, for a beat.
const GRIP_SCALE = 0.4
const GRIP_SECONDS = 0.14
const SNAP_SCALE = 0.08
const SNAP_SECONDS = 0.1
const SCALE_RATE = 28
const FLASH_DECAY = 4.2
const SHAKE_DECAY = 3.2
const RECOIL_DECAY = 2.4
const CUE_DECAY = 2.5
const HUSH_RATE = 14
/** Simulated seconds for the embers of a detonation to die out. */
const EMBER_SECONDS = 6.5

/**
 * Staging shared by the simulation, the camera, the post-processing and the sound:
 * what a moment such as a detonation does to time, light and the frame. Like the
 * simulation bridge it is mutated in place and polled, never rendered from.
 */
export interface Cinema {
  /** Speed of simulated time: 1 at rest, lower during a freeze or slow motion. */
  timeScale: number
  /** Camera shake, from 0 to 1. */
  shake: number
  /** Flash of a detonation, from 0 to 1. */
  flash: number
  /** How far a detonation has thrown the camera back, from 0 to 1. */
  recoil: number
  /** Embers left by a detonation, from 1 down to 0 as they die out. */
  embers: number
  /** Light and sound held back before a release, from 0 to 1. */
  hush: number
  /** Set to 1 when a hand is summoned out of the fluid, then decays. */
  summon: number
  /** Brightness of the whole scene, from 0 to 1; below 1 only during the opening. */
  exposure: number
  /** True while the opening plays (see Intro.ts). */
  opening: boolean
  /** Counts detonations, so that polling readers notice each of them once. */
  detonations: number
  /** Counts summons, likewise. */
  summons: number
  /** Counts fists that closed on the fluid, likewise. */
  grips: number
  /** Counts snaps of the fingers, likewise. */
  snaps: number
}

export const cinema: Cinema = {
  timeScale: 1,
  shake: 0,
  flash: 0,
  recoil: 0,
  embers: 0,
  hush: 0,
  summon: 0,
  exposure: 1,
  opening: false,
  detonations: 0,
  summons: 0,
  grips: 0,
  snaps: 0,
}

let freezeClock = Number.POSITIVE_INFINITY
let blastClock = Number.POSITIVE_INFINITY
let gripClock = Number.POSITIVE_INFINITY
let snapClock = Number.POSITIVE_INFINITY

const smoothstep = (x: number) => {
  const t = Math.min(Math.max(x, 0), 1)
  return t * t * (3 - 2 * t)
}

/** A hand takes shape: the fluid stands still for a beat before it rushes in. */
export function cueSummon(): void {
  freezeClock = 0
  cinema.summon = 1
  cinema.summons++
}

/** A charged fist goes off: flash, slow motion, a kick to the camera and embers. */
export function cueDetonation(): void {
  blastClock = 0
  cinema.flash = 1
  cinema.shake = REDUCED_MOTION ? 0 : 1
  cinema.recoil = REDUCED_MOTION ? 0 : 1
  cinema.embers = 1
  cinema.detonations++
}

/** A fist closes on the fluid it holds. */
export function cueGrip(): void {
  gripClock = 0
  cinema.grips++
  if (!REDUCED_MOTION) cinema.shake = Math.max(cinema.shake, 0.18)
}

/** Fingers snap: everything stops for an instant, and the world is another. */
export function cueSnap(): void {
  snapClock = 0
  cinema.flash = Math.max(cinema.flash, 0.35)
  cinema.snaps++
}

/** A released pinch: the same kick as a detonation, far lighter. */
export function cueShockwave(): void {
  if (REDUCED_MOTION) return
  cinema.shake = Math.max(cinema.shake, 0.22)
  cinema.recoil = Math.max(cinema.recoil, 0.18)
}

/**
 * Advances the staging by `dt` real seconds. `implode` is how far a fist has collapsed
 * toward its detonation, from 0 to 1. Returns the simulated seconds that went by.
 */
export function advanceCinema(dt: number, implode: number): number {
  freezeClock += dt
  blastClock += dt
  gripClock += dt
  snapClock += dt

  let scale = 1
  let hush = implode
  if (freezeClock < FREEZE_SECONDS) {
    scale = FREEZE_SCALE
    hush = Math.max(hush, 0.6)
  }
  scale = Math.min(scale, 1 + (IMPLODE_SCALE - 1) * implode * implode)
  if (blastClock < BLAST_HOLD_SECONDS + BLAST_RECOVER_SECONDS) {
    const recovered = smoothstep((blastClock - BLAST_HOLD_SECONDS) / BLAST_RECOVER_SECONDS)
    scale = Math.min(scale, BLAST_SCALE + (1 - BLAST_SCALE) * recovered)
  }
  if (gripClock < GRIP_SECONDS) scale = Math.min(scale, GRIP_SCALE)
  if (snapClock < SNAP_SECONDS) scale = Math.min(scale, SNAP_SCALE)
  if (REDUCED_MOTION) scale = 1

  cinema.timeScale += (scale - cinema.timeScale) * (1 - Math.exp(-dt * SCALE_RATE))
  cinema.hush += (hush - cinema.hush) * (1 - Math.exp(-dt * HUSH_RATE))
  cinema.flash *= Math.exp(-dt * FLASH_DECAY)
  cinema.shake *= Math.exp(-dt * SHAKE_DECAY)
  cinema.recoil *= Math.exp(-dt * RECOIL_DECAY)
  cinema.summon *= Math.exp(-dt * CUE_DECAY)

  const simulated = dt * cinema.timeScale
  cinema.embers = Math.max(cinema.embers - simulated / EMBER_SECONDS, 0)
  return simulated
}
