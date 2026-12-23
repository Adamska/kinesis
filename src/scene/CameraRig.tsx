import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import { REDUCED_MOTION } from '../config/motion'
import { DeviceTilt } from '../input/DeviceTilt'
import { cinema } from '../store/cinema'
import { simulationBridge } from '../store/useSimulationStore'

const ORBIT_DISTANCE = 5
const PORTRAIT_FIT = 0.85
const SWAY = REDUCED_MOTION ? 0 : 1
const AZIMUTH_SWAY = 0.45 * SWAY
const ELEVATION_SWAY = 0.12 * SWAY
const TILT_AZIMUTH = 0.5
const TILT_ELEVATION = 0.3
// The camera moves in as a hand takes shape and a little more as its fist charges,
// by these shares of its distance, and is thrown back by a detonation.
const PUSH_SCULPT = 0.1
const PUSH_CHARGE = 0.05
const PUSH_RATE = 2.2
const RECOIL = 0.16
// Shake of a detonation: offset in world units and roll in radians at full strength.
const SHAKE_OFFSET = 0.085
const SHAKE_ROLL = 0.014
// A tracked hand moving sideways or up turns the camera slightly the other way around
// the cloud, so the depth of the volume shows as parallax behind the hand.
const PARALLAX_AZIMUTH = 0.11 * SWAY
const PARALLAX_ELEVATION = 0.06 * SWAY
const PARALLAX_RATE = 1.8

/**
 * Slow orbital sway that reveals the depth of the volume without stealing the pointer.
 * On handheld devices, tilting the screen adds parallax on top of the sway.
 */
export function CameraRig() {
  const elapsed = useRef(0)
  const rig = useRef({ push: 0, x: 0, y: 0 })
  const tilt = useMemo(() => new DeviceTilt(), [])

  useEffect(() => {
    const handheld = window.matchMedia('(pointer: coarse)').matches
    if (!handheld || REDUCED_MOTION) return
    return tilt.attach()
  }, [tilt])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    elapsed.current += dt
    tilt.update(dt)
    let sculpt = 0
    let charge = 0
    for (const point of simulationBridge.points) {
      sculpt = Math.max(sculpt, point.sculpt)
      charge = Math.max(charge, point.charge)
    }
    let handX = 0
    let handY = 0
    let hands = 0
    for (const hand of simulationBridge.hands) {
      if (!hand.visible) continue
      handX += hand.motion[0]
      handY += hand.motion[1]
      hands++
    }
    const { current } = rig
    current.push += (PUSH_SCULPT * sculpt + PUSH_CHARGE * charge - current.push) * (1 - Math.exp(-dt * PUSH_RATE))
    const ease = 1 - Math.exp(-dt * PARALLAX_RATE)
    current.x += ((hands ? handX / hands : 0) - current.x) * ease
    current.y += ((hands ? handY / hands : 0) - current.y) * ease

    // Narrow viewports pull the camera back so the cloud keeps fitting horizontally.
    const distance =
      ORBIT_DISTANCE * Math.max(1, PORTRAIT_FIT / state.viewport.aspect) * (1 - current.push + RECOIL * cinema.recoil)
    const t = elapsed.current
    const azimuth = AZIMUTH_SWAY * Math.sin(t * 0.07) + TILT_AZIMUTH * tilt.x - PARALLAX_AZIMUTH * current.x
    const elevation = ELEVATION_SWAY * Math.sin(t * 0.05 + 1) + TILT_ELEVATION * tilt.y - PARALLAX_ELEVATION * current.y
    const { camera } = state
    camera.position.set(
      distance * Math.sin(azimuth) * Math.cos(elevation),
      distance * Math.sin(elevation),
      distance * Math.cos(azimuth) * Math.cos(elevation),
    )
    camera.lookAt(0, 0, 0)
    // Shake: sums of sines at unrelated rates, so it rumbles without ever jumping.
    const shake = cinema.shake * cinema.shake
    if (shake > 1e-4) {
      camera.translateX(SHAKE_OFFSET * shake * (Math.sin(t * 41) + 0.6 * Math.sin(t * 67.3 + 1)))
      camera.translateY(SHAKE_OFFSET * shake * (Math.sin(t * 47.9 + 2) + 0.6 * Math.sin(t * 73.1)))
      camera.rotateZ(SHAKE_ROLL * shake * Math.sin(t * 33.7 + 0.5))
    }
  }, -1)

  return null
}
