import { toggleSound } from '../../../audio/audioSession'
import { useSimulationStore } from '../../../store/useSimulationStore'
import { GestureIndicator } from '../GestureIndicator'
import { AudioControls } from './AudioControls'
import { DensitySwitch } from './DensitySwitch'
import { DockCell, DockToggle } from './DockCell'
import { LookControls } from './LookControls'
import { PaletteSwitch, TrackingPill, TurbulenceControl } from './PrimaryControls'
import { RecordToggle } from './RecordToggle'

const ROW = 'w-full flex-wrap justify-center sm:w-auto'

/**
 * One row for everyone: the world, the sound and the webcam. Expert mode adds the
 * studio controls above it, and says what the tracker makes of the hands.
 */
export function ControlDock() {
  const expert = useSimulationStore((state) => state.expert)
  const toggleExpert = useSimulationStore((state) => state.toggleExpert)
  const sound = useSimulationStore((state) => state.sound)

  return (
    <nav
      aria-label="Simulation controls"
      className="pointer-events-auto flex w-full max-w-sm flex-col items-center pl-px pt-px text-[10px] uppercase tracking-[0.16em] sm:w-auto sm:max-w-full"
    >
      {expert && (
        <div className={`${ROW} flex`}>
          <DockCell>
            <GestureIndicator />
          </DockCell>
          <DockCell>
            <LookControls />
          </DockCell>
          <DockCell label="Particles">
            <DensitySwitch />
          </DockCell>
          <DockCell>
            <TurbulenceControl />
          </DockCell>
          <DockCell label="Audio">
            <AudioControls />
          </DockCell>
          <DockCell label="Capture">
            <RecordToggle />
          </DockCell>
        </div>
      )}
      <div className={`${ROW} flex`}>
        <DockCell>
          <PaletteSwitch />
        </DockCell>
        {!expert && (
          <DockCell>
            <DockToggle label="Sound" pressed={sound} onToggle={() => void toggleSound()} />
          </DockCell>
        )}
        <DockCell>
          <TrackingPill />
        </DockCell>
        <DockCell>
          <DockToggle label={expert ? 'Less' : 'More'} pressed={expert} onToggle={toggleExpert} />
        </DockCell>
      </div>
    </nav>
  )
}
