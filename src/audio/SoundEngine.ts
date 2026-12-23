import type { WorldVoice } from '../config/palettes'

const MASTER_LEVEL = 0.55
const GLIDE = 0.08
// Seconds the reverb rings for.
const REVERB_SECONDS = 2.8
const REVERB_LEVEL = 0.5
// The background is a soft chord well above the bass, as multiples of the world's root. It
// is barely there while nothing moves, and swells as the fluid is stirred. Each note
// breathes at its own slow pace, in hertz, so it never drones.
const PAD = [
  { ratio: 4, level: 1, breath: 0.07 },
  { ratio: 6, level: 0.6, breath: 0.11 },
  { ratio: 8, level: 0.45, breath: 0.053 },
] as const
const PAD_REST = 0.006
const PAD_STIRRED = 0.022
// Crackles a second from fresh embers.
const CRACKLE_RATE = 18

export interface SoundState {
  /** Speed of the fastest force point, in world units per second. */
  speed: number
  pinch: number
  impulse: number
  /** Horizontal position of the dominant force point in [-1, 1], for panning. */
  pan: number
  /** Overload of a fist, from 0 to 1, and its heartbeat. */
  charge: number
  pulse: number
  /** Sound held back before a release, from 0 to 1. */
  hush: number
  /** Embers of the last detonation, from 1 down to 0. */
  embers: number
  /** Running counts of moments, such as hands summoned: a change is an event. */
  summons: number
  detonations: number
  grips: number
  snaps: number
  /** The ball between two hands: how firmly it is held, how hard it is squeezed, its burst. */
  orb: number
  squeeze: number
  orbBurst: number
  /** The voice of the world on screen. */
  voice: WorldVoice
}

const clampPan = (pan: number) => Math.max(-1, Math.min(1, pan))

/**
 * Generative score driven by the force field and the staging. Every sound has a cause on
 * screen: a soft pad and the hiss of the flow follow the stirring, a fist's heartbeat and whine build until everything goes quiet and it
 * goes off with a deep blast whose embers crackle out, a hand arrives with a chime, and
 * the ball between two hands hums higher the harder it is squeezed. Each world has its
 * own key and colour.
 */
export class SoundEngine {
  readonly context = new AudioContext()

  private readonly master = this.context.createGain()
  /** Everything but the blasts goes through here, so that it can be hushed before one. */
  private readonly bus = this.context.createGain()
  private readonly reverb = this.context.createGain()
  private readonly noise: AudioBuffer
  private readonly pad: OscillatorNode[] = []
  private readonly padGain = this.context.createGain()
  private readonly stirFilter = this.context.createBiquadFilter()
  private readonly stirGain = this.context.createGain()
  private readonly stirPan = this.context.createStereoPanner()
  private readonly well = this.context.createOscillator()
  private readonly wellGain = this.context.createGain()
  private readonly whine = this.context.createOscillator()
  private readonly whineFilter = this.context.createBiquadFilter()
  private readonly whineGain = this.context.createGain()
  private readonly hum: OscillatorNode[] = []
  private readonly humGain = this.context.createGain()
  private readonly sources: AudioScheduledSourceNode[] = []
  private previous: Pick<SoundState, 'impulse' | 'pulse' | 'summons' | 'detonations' | 'grips' | 'snaps' | 'orbBurst'> | null = null
  private root = 0

  constructor() {
    const { context } = this
    const compressor = context.createDynamicsCompressor()
    this.master.gain.value = 0
    this.master.connect(compressor).connect(context.destination)
    this.bus.connect(this.master)
    this.noise = this.createNoise()

    const convolver = context.createConvolver()
    convolver.buffer = this.createImpulseResponse()
    const wet = context.createGain()
    wet.gain.value = REVERB_LEVEL
    this.reverb.connect(convolver).connect(wet).connect(this.master)

    this.padGain.gain.value = 0
    this.padGain.connect(this.bus)
    this.padGain.connect(this.reverb)
    for (const { level, breath } of PAD) {
      const oscillator = context.createOscillator()
      const swell = context.createGain()
      const lfo = context.createOscillator()
      const depth = context.createGain()
      oscillator.type = 'sine'
      swell.gain.value = level * 0.55
      lfo.frequency.value = breath
      depth.gain.value = level * 0.45
      lfo.connect(depth).connect(swell.gain)
      oscillator.connect(swell).connect(this.padGain)
      this.pad.push(oscillator)
      this.sources.push(oscillator, lfo)
    }

    const hiss = this.loopNoise()
    this.stirFilter.type = 'bandpass'
    this.stirFilter.Q.value = 1.2
    this.stirGain.gain.value = 0
    hiss.connect(this.stirFilter).connect(this.stirGain).connect(this.stirPan).connect(this.bus)
    this.sources.push(hiss)

    this.well.type = 'sine'
    this.wellGain.gain.value = 0
    this.well.connect(this.wellGain).connect(this.bus)
    this.sources.push(this.well)

    this.whine.type = 'sawtooth'
    this.whineFilter.type = 'bandpass'
    this.whineFilter.Q.value = 7
    this.whineGain.gain.value = 0
    this.whine.connect(this.whineFilter).connect(this.whineGain).connect(this.bus)
    this.sources.push(this.whine)

    this.humGain.gain.value = 0
    this.humGain.connect(this.bus)
    this.humGain.connect(this.reverb)
    for (let voice = 0; voice < 3; voice++) {
      const oscillator = context.createOscillator()
      oscillator.type = 'sine'
      oscillator.connect(this.humGain)
      this.hum.push(oscillator)
      this.sources.push(oscillator)
    }

    this.sources.forEach((source) => source.start())
    this.master.gain.setTargetAtTime(MASTER_LEVEL, context.currentTime, 0.4)
  }

  /** `delta` is the time since the last update, in seconds. */
  update(state: SoundState, delta: number): void {
    const { speed, pinch, pan, charge, hush, voice } = state
    const now = this.context.currentTime
    const motion = Math.min(speed / 5, 1)
    const previous = this.previous ?? state

    // The world's key: the pad and everything tuned to it glide over to a new one.
    if (voice.root !== this.root) {
      this.root = voice.root
      this.pad.forEach((oscillator, index) => oscillator.frequency.setTargetAtTime(voice.root * PAD[index].ratio, now, 0.6))
    }
    this.bus.gain.setTargetAtTime(1 - 0.92 * hush, now, 0.04)
    this.padGain.gain.setTargetAtTime(PAD_REST + PAD_STIRRED * motion, now, 0.5)
    this.stirFilter.frequency.setTargetAtTime((0.5 + voice.air) * (350 + 2200 * motion), now, GLIDE)
    this.stirGain.gain.setTargetAtTime(0.035 * motion * motion, now, GLIDE)
    this.stirPan.pan.setTargetAtTime(clampPan(pan) * 0.8, now, GLIDE)
    this.well.frequency.setTargetAtTime(62 + 40 * pinch, now, 0.2)
    this.wellGain.gain.setTargetAtTime(0.09 * pinch * pinch, now, 0.15)

    // A charging fist: a whine that climbs, and a thump on each heartbeat.
    const whine = voice.root * 4 * 2 ** (1.6 * charge)
    this.whine.frequency.setTargetAtTime(whine, now, 0.1)
    this.whineFilter.frequency.setTargetAtTime(whine * 2, now, 0.1)
    this.whineGain.gain.setTargetAtTime(0.028 * charge * charge, now, 0.1)
    if (charge > 0.03 && state.pulse >= 0.6 && previous.pulse < 0.6) this.thump(52, 0.12 + 0.28 * charge, 0.16, pan)

    // The ball between two hands hums a fifth, higher and with a faster beat when squeezed.
    const hum = voice.root * 4 * 2 ** (0.9 * state.squeeze)
    this.hum[0].frequency.setTargetAtTime(hum, now, 0.08)
    this.hum[1].frequency.setTargetAtTime(hum * 1.498, now, 0.08)
    this.hum[2].frequency.setTargetAtTime(hum + 1.5 + 6 * state.squeeze, now, 0.08)
    this.humGain.gain.setTargetAtTime(0.035 * state.orb * (1 + state.squeeze), now, 0.12)
    if (state.orbBurst > 0.3 && previous.orbBurst <= 0.3) this.pop(state.orbBurst, pan)

    if (state.summons !== previous.summons) this.chime(voice, pan)
    if (state.detonations !== previous.detonations) this.detonate(pan)
    else if (state.impulse > 0.9 && previous.impulse <= 0.9) this.blast(pan)
    if (state.grips !== previous.grips) this.grip(pan)
    if (state.snaps !== previous.snaps) this.snap(voice, pan)
    this.scatter(CRACKLE_RATE * state.embers * state.embers, delta, () => this.crackle())

    this.previous = {
      impulse: state.impulse,
      pulse: state.pulse,
      summons: state.summons,
      detonations: state.detonations,
      grips: state.grips,
      snaps: state.snaps,
      orbBurst: state.orbBurst,
    }
  }

  async dispose(): Promise<void> {
    this.master.gain.setTargetAtTime(0, this.context.currentTime, 0.1)
    await new Promise((resolve) => window.setTimeout(resolve, 300))
    this.sources.forEach((source) => source.stop())
    await this.context.close()
  }

  /** Plays `play` at random, `rate` times a second on average. */
  private scatter(rate: number, delta: number, play: () => void): void {
    const expected = rate * delta
    const count = Math.floor(expected) + (Math.random() < expected % 1 ? 1 : 0)
    for (let index = 0; index < Math.min(count, 4); index++) play()
  }

  private createNoise(): AudioBuffer {
    const buffer = this.context.createBuffer(1, this.context.sampleRate * 2, this.context.sampleRate)
    const samples = buffer.getChannelData(0)
    for (let index = 0; index < samples.length; index++) samples[index] = Math.random() * 2 - 1
    return buffer
  }

  /** Decaying noise, different in each ear: the response of a large, soft room. */
  private createImpulseResponse(): AudioBuffer {
    const { sampleRate } = this.context
    const length = Math.floor(sampleRate * REVERB_SECONDS)
    const buffer = this.context.createBuffer(2, length, sampleRate)
    for (let channel = 0; channel < 2; channel++) {
      const samples = buffer.getChannelData(channel)
      let smoothed = 0
      for (let index = 0; index < length; index++) {
        const t = index / length
        // Smoothing the noise more and more as it decays darkens the tail.
        smoothed += (Math.random() * 2 - 1 - smoothed) * (1 - 0.85 * t)
        samples[index] = smoothed * (1 - t) ** 3
      }
    }
    return buffer
  }

  private loopNoise(): AudioBufferSourceNode {
    const source = this.context.createBufferSource()
    source.buffer = this.noise
    source.loop = true
    return source
  }

  private panned(pan: number, destination: AudioNode = this.bus): StereoPannerNode {
    const panner = this.context.createStereoPanner()
    panner.pan.value = clampPan(pan)
    panner.connect(destination)
    return panner
  }

  /** A note of the world's scale, `octaves` above its root. */
  private note(voice: WorldVoice, step: number, octaves: number): number {
    return voice.root * 2 ** (octaves + voice.scale[step % voice.scale.length] / 12)
  }

  /** One ember: a few milliseconds of bright noise somewhere in the room. */
  private crackle(): void {
    const { context } = this
    const now = context.currentTime + Math.random() * 0.03
    const seconds = 0.006 + 0.014 * Math.random()
    const source = context.createBufferSource()
    const filter = context.createBiquadFilter()
    const gain = context.createGain()
    source.buffer = this.noise
    filter.type = 'bandpass'
    filter.frequency.value = 2500 + 5000 * Math.random()
    filter.Q.value = 3
    gain.gain.setValueAtTime(0.03 + 0.07 * Math.random(), now)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds)
    const panner = this.panned(Math.random() * 2 - 1)
    source.connect(filter).connect(gain).connect(panner)
    source.start(now, Math.random() * 1.9, seconds + 0.01)
    source.onended = () => panner.disconnect()
  }

  /** A sine that drops from `pitch`: a heartbeat, or the body of a blast. */
  private thump(pitch: number, level: number, seconds: number, pan: number, destination: AudioNode = this.bus): void {
    const { context } = this
    const now = context.currentTime
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    oscillator.frequency.setValueAtTime(pitch * 1.7, now)
    oscillator.frequency.exponentialRampToValueAtTime(pitch * 0.55, now + seconds)
    gain.gain.setValueAtTime(level, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + seconds * 1.2)
    const panner = this.panned(pan * 0.5, destination)
    oscillator.connect(gain).connect(panner)
    oscillator.start(now)
    oscillator.stop(now + seconds * 1.3)
    oscillator.onended = () => panner.disconnect()
  }

  /** Noise through a closing lowpass: the rush of a blast, from `from` hertz down to `to`. */
  private rush(from: number, to: number, level: number, seconds: number, pan: number, wet = 0): void {
    const { context } = this
    const now = context.currentTime
    const source = this.loopNoise()
    const filter = context.createBiquadFilter()
    const gain = context.createGain()
    filter.type = 'lowpass'
    filter.frequency.setValueAtTime(from, now)
    filter.frequency.exponentialRampToValueAtTime(to, now + seconds * 0.8)
    gain.gain.setValueAtTime(level, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + seconds)
    const panner = this.panned(pan * 0.6, this.master)
    source.connect(filter).connect(gain).connect(panner)
    if (wet > 0) {
      const send = context.createGain()
      send.gain.value = wet
      gain.connect(send).connect(this.reverb)
    }
    source.start(now)
    source.stop(now + seconds + 0.1)
    source.onended = () => panner.disconnect()
  }

  /** A shockwave: a sweeping burst with a thump under it. */
  private blast(pan: number): void {
    this.rush(5000, 160, 0.5, 1.1, pan)
    this.thump(56, 0.7, 0.5, pan, this.master)
  }

  /** A fist going off: a crack, a long roar into the room, and a bass that drops away. */
  private detonate(pan: number): void {
    this.rush(9000, 90, 0.75, 2.4, pan, 0.6)
    this.rush(12000, 4000, 0.4, 0.08, pan)
    this.thump(46, 0.95, 1.5, pan, this.master)
    this.thump(92, 0.5, 0.35, pan, this.master)
  }

  /** A fist closing: a soft, dull catch. */
  private grip(pan: number): void {
    this.rush(900, 160, 0.12, 0.12, pan)
    this.thump(84, 0.22, 0.1, pan)
  }

  /** Fingers snapping: a dry crack in the room, then the first notes of the new world. */
  private snap(voice: WorldVoice, pan: number): void {
    this.rush(9000, 2500, 0.3, 0.05, pan, 0.5)
    this.chime(voice, pan)
  }

  /** The ball between two hands coming apart. */
  private pop(strength: number, pan: number): void {
    this.rush(3200, 300, 0.3 * strength, 0.4, pan, 0.4)
    this.thump(110, 0.35 * strength, 0.22, pan, this.master)
  }

  /** A hand arrives: a few glassy notes up the world's scale, into the room. */
  private chime(voice: WorldVoice, pan: number): void {
    const { context } = this
    const panner = this.panned(pan * 0.5)
    const send = context.createGain()
    send.gain.value = 0.9
    panner.connect(send).connect(this.reverb)
    let last: OscillatorNode | null = null
    for (let step = 0; step < 4; step++) {
      const at = context.currentTime + 0.12 + step * 0.06
      const pitch = this.note(voice, step + 1, 3)
      for (const [ratio, level] of [
        [1, 0.05],
        [2.01, 0.018],
      ] as const) {
        const oscillator = context.createOscillator()
        const gain = context.createGain()
        oscillator.frequency.value = pitch * ratio
        gain.gain.setValueAtTime(0, at)
        gain.gain.linearRampToValueAtTime(level, at + 0.006)
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.9)
        oscillator.connect(gain).connect(panner)
        oscillator.start(at)
        oscillator.stop(at + 1)
        last = oscillator
      }
    }
    if (last) last.onended = () => panner.disconnect()
  }
}
