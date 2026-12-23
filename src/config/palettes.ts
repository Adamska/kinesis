export type Triplet = readonly [number, number, number]

/** How the fluid of a world moves when nothing disturbs it. */
export interface WorldMotion {
  /** Speed of the currents, relative to the abyss. */
  flow: number
  /** Fineness of the eddies: above 1 they are smaller and more numerous. */
  grain: number
  /** How fast the currents change. */
  pace: number
  /**
   * Speed, in units a second, of a slow convection through the whole cloud: positive
   * rises up the middle and sinks back down the outside, negative the reverse.
   */
  lift: number
  /** Scale of the eddies along each axis; below 1 draws them out along that axis. */
  stretch: Triplet
}

/** How a world is filmed. */
export interface WorldLook {
  /** Strength of the bloom around bright matter. */
  bloom: number
  /** Seconds for the afterglow of moving matter to fade to 1/e. */
  afterglow: number
  /** Height of the backdrop's glow on screen, from 0 at the bottom to 1 at the top. */
  horizon: number
  /** How solid its matter turns around a hand: 0 for pure light, about 1 for matter that hides what is behind it. */
  body: number
}

/** How a world sounds (see SoundEngine.ts). */
export interface WorldVoice {
  /** Root of the world's key, in hertz; what is heard sits two octaves or more above it. */
  root: number
  /** Semitones above the root of the notes the fluid rings at, lowest first. */
  scale: readonly number[]
  /** Brightness of the flow's hiss, from 0 for a muffled rumble to 1 for an airy hiss. */
  air: number
}

/** A world: a palette together with the way its matter moves, is filmed and sounds. */
export interface CosinePalette {
  label: string
  shortLabel: string
  a: Triplet
  b: Triplet
  c: Triplet
  d: Triplet
  motion: WorldMotion
  look: WorldLook
  voice: WorldVoice
}

/** Coefficients for color(t) = a + b * cos(2 pi (c t + d)), with t rising from rest to peak energy. */
export const PALETTES = {
  // Cold light drifting in deep water.
  abyss: {
    label: 'Bioluminescent Abyss',
    shortLabel: 'Abyss',
    a: [0.14, 0.5, 0.56],
    b: [0.18, 0.48, 0.36],
    c: [0.5, 0.62, 0.55],
    d: [0.5, 0.5, 0.5],
    motion: { flow: 1, grain: 1, pace: 1, lift: 0, stretch: [1, 1, 1] },
    look: { bloom: 0.55, afterglow: 0.04, horizon: 0.46, body: 0.8 },
    voice: { root: 55, scale: [0, 7, 12, 15, 19, 24], air: 0.45 },
  },
  // Thick and slow, rising up the middle and crusting over as it sinks back.
  lava: {
    label: 'Molten Lava',
    shortLabel: 'Lava',
    a: [0.6, 0.3, 0.1],
    b: [0.45, 0.4, 0.16],
    c: [0.5, 0.5, 0.6],
    d: [0.5, 0.5, 0.45],
    motion: { flow: 0.75, grain: 0.8, pace: 0.6, lift: 0.14, stretch: [1, 1, 1] },
    look: { bloom: 0.85, afterglow: 0.07, horizon: 0.24, body: 1 },
    voice: { root: 41.2, scale: [0, 5, 7, 12, 17, 19], air: 0.15 },
  },
  // Heavy and sleek: a few broad, lazy swells.
  mercury: {
    label: 'Liquid Mercury',
    shortLabel: 'Mercury',
    a: [0.55, 0.55, 0.55],
    b: [0.45, 0.43, 0.39],
    c: [0.5, 0.5, 0.5],
    d: [0.48, 0.5, 0.53],
    motion: { flow: 0.6, grain: 0.6, pace: 0.5, lift: 0, stretch: [1, 1, 1] },
    look: { bloom: 0.4, afterglow: 0.025, horizon: 0.46, body: 1.3 },
    voice: { root: 73.4, scale: [0, 7, 12, 19, 24, 31], air: 0.8 },
  },
  // Fine plumes unfurling as they sink, as ink does in still water.
  ink: {
    label: 'Ink in Water',
    shortLabel: 'Ink',
    a: [0.35, 0.3, 0.6],
    b: [0.35, 0.3, 0.4],
    c: [0.5, 0.55, 0.45],
    d: [0.5, 0.5, 0.5],
    motion: { flow: 0.85, grain: 1.5, pace: 0.5, lift: -0.1, stretch: [1, 1, 1] },
    look: { bloom: 0.5, afterglow: 0.09, horizon: 0.6, body: 1 },
    voice: { root: 49, scale: [0, 3, 7, 10, 15, 19], air: 0.3 },
  },
  // Tall curtains of light swaying under the sky.
  aurora: {
    label: 'Polar Aurora',
    shortLabel: 'Aurora',
    a: [0.4, 0.55, 0.5],
    b: [0.4, 0.4, 0.4],
    c: [0.6, 0.8, 0.6],
    d: [0.4, 0.6, 0.45],
    motion: { flow: 1.25, grain: 1.1, pace: 1.3, lift: 0.04, stretch: [1, 0.3, 1] },
    look: { bloom: 0.75, afterglow: 0.06, horizon: 0.72, body: 0.35 },
    voice: { root: 61.7, scale: [0, 7, 14, 16, 19, 26], air: 0.65 },
  },
} as const satisfies Record<string, CosinePalette>

export type PaletteId = keyof typeof PALETTES

export const PALETTE_IDS = Object.keys(PALETTES) as PaletteId[]
export const DEFAULT_PALETTE: PaletteId = 'abyss'

// Names that links shared before a world was renamed still use.
const FORMER_IDS: Record<string, PaletteId> = { corona: 'lava' }

/** The world a name from a link stands for, if any. */
export function resolvePalette(name: string | null): PaletteId | null {
  if (name === null) return null
  if (PALETTE_IDS.some((id) => id === name)) return name as PaletteId
  return FORMER_IDS[name] ?? null
}

const SWATCH_STOPS = 6

/** CSS gradient that previews a palette from rest (left) to peak energy (right). */
export function paletteGradient({ a, b, c, d }: CosinePalette): string {
  const stops = Array.from({ length: SWATCH_STOPS }, (_, index) => {
    const t = 0.1 + (0.9 * index) / (SWATCH_STOPS - 1)
    const channels = a.map((offset, channel) => {
      const value = offset + b[channel] * Math.cos(2 * Math.PI * (c[channel] * t + d[channel]))
      return Math.round(255 * Math.min(Math.max(value, 0), 1) ** (1 / 2.2))
    })
    return `rgb(${channels.join(' ')})`
  })
  return `linear-gradient(90deg, ${stops.join(', ')})`
}
