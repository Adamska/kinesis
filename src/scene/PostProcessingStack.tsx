import { useFrame } from '@react-three/fiber'
import { Bloom, EffectComposer, ToneMapping, Vignette } from '@react-three/postprocessing'
import { EffectPass, ToneMappingMode, type EffectComposer as Composer } from 'postprocessing'
import { useEffect, useMemo, useRef } from 'react'
import { HalfFloatType } from 'three'
import { PALETTES } from '../config/palettes'
import { TrailPass } from '../post/TrailPass'
import { useSpacetime } from '../post/useSpacetime'
import { simulationBridge, useSimulationStore } from '../store/useSimulationStore'

function useTrails(): TrailPass {
  const trails = useSimulationStore((state) => state.trails)
  const pass = useMemo(() => new TrailPass(), [])
  useEffect(() => () => pass.dispose(), [pass])
  useEffect(() => {
    pass.enabled = trails
    pass.reset()
  }, [pass, trails])
  // A sculpted hand is sharp, so its afterglow would read as ghost copies of the hand
  // whenever it moves. The trails give way as the hand takes shape.
  useFrame(() => {
    pass.strength = 1 - Math.max(...simulationBridge.points.map((point) => point.sculpt))
    pass.afterglow = PALETTES[useSimulationStore.getState().palette].look.afterglow
  })
  return pass
}

/**
 * Particles write unclamped radiance into a half-float buffer. Trails accumulate first,
 * then lensing bends the result so the glow follows the bent light. Only fragments whose
 * luminance exceeds 1.0 feed the bloom, so the glow is selective: dense or energetic
 * regions bleed light while the resting cloud stays crisp.
 */
export function PostProcessingStack() {
  const trails = useTrails()
  const spacetime = useSpacetime()
  const composer = useRef<Composer>(null)
  const bloom = useSimulationStore((state) => PALETTES[state.palette].look.bloom)

  // The dark, palette-tinted backdrop is a very shallow gradient that bands at 8 bits.
  // Dithering after the final color conversion breaks the bands up. The composer
  // rebuilds its effect passes when its children change, so this is checked each frame.
  useFrame(() => {
    for (const pass of composer.current?.passes ?? []) {
      if (pass instanceof EffectPass && !pass.dithering) pass.dithering = true
    }
  })

  return (
    <EffectComposer ref={composer} multisampling={0} frameBufferType={HalfFloatType}>
      <primitive object={trails} />
      <primitive object={spacetime} />
      <Bloom mipmapBlur luminanceThreshold={1.0} luminanceSmoothing={0.15} intensity={bloom} radius={0.7} />
      <Vignette offset={0.3} darkness={0.65} />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
    </EffectComposer>
  )
}
