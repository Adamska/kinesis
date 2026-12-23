# Kinesis

A real-time fluid of up to a million particles simulated entirely on the GPU and steered by both hands from a webcam. Everything runs client-side in the browser: the physics in fragment shaders, the hand tracking in WebAssembly.

**Live demo: [kinesis-chi.vercel.app](https://kinesis-chi.vercel.app)**

![Kinesis controlling 250k particule points with hand-tracking](https://github.com/user-attachments/assets/1dd3d6c4-ef08-41ec-afac-8d51c5d7cad5)

The simulation starts at full fidelity on page load with no permissions required. It opens on its own: out of the dark, a spark bursts into a hand of light that reaches out of the screen, closes into a fist and goes off. Then an autonomous attractor drives the field until you take over with the pointer, a touch screen or webcam tracking. Any click or key cuts the opening short, and `?intro=0` skips it.

## Quick start

```bash
npm install
npm run dev
```

| Script | Purpose |
| --- | --- |
| `npm run dev` | Start the Vite dev server |
| `npm run build` | Type-check, then build for production |
| `npm run preview` | Serve the production build locally |
| `npm run typecheck` | Run `tsc --noEmit` |
| `npm run lint` | Run ESLint |

Requires Node 20.19+ (or 22.12+) and a browser with WebGL2. The webcam and microphone need a secure context (`https` or `localhost`).

## Controls

| Input | Stir | Singularity | Shockwave | Second vortex |
| --- | --- | --- | --- | --- |
| Pointer or touch | Move | Press and hold | Release | Second finger |
| Webcam | Move a hand | Pinch thumb to index | Open the pinch | Second hand |

With the webcam, a hand moves through the cloud as through a fluid: it pushes it aside, drags a wake and leaves vortices turning behind it, and tilting the palm turns the spin axis of its vortex. Holding a fully open hand still for half a second draws part of the fluid onto the hand itself: particles spiral in and settle on the skin of a realistic 3D hand posed like yours, which then moves, turns and bends with your hand wherever you take it, palm, edge or back toward the camera. Closing it into a fist overloads it: the fist squeezes, trembles, heats up and throbs faster and faster while the fluid around it is drawn into a vortex, and after two seconds it explodes. Opening the hand before then cancels the charge and keeps the hand; taking it out of view lets the particles go quietly. A reticle marks every steered point; it tightens as a pinch closes and sends out a ring with each shockwave.

Two hands of light held near each other gather a ball of fluid between the palms, with arcs of light running to it from every fingertip. Bringing the hands together squeezes it small, bright and fast; drawing them apart stretches it until it snaps. Swinging it and stopping short throws it: it flies on and bursts.

Five worlds share the simulation: Abyss, Lava, Mercury, Ink and Aurora. Each has its own colors, its own way of moving, its own light and its own key (see [Worlds](#worlds)).

The interface stays out of the picture. It shows for a few seconds at the start, when the pointer goes to the top or bottom edge of the window, on touch and on keyboard navigation, and fades while you play; until the webcam is on, the button that turns it on never leaves. The dock holds the world, the sound and the webcam toggle. `More` (or `D`) opens expert mode, which keeps everything up and adds the readouts, the hand preview with the camera feed, the gesture table and the studio controls: light trails, particle count, turbulence, microphone and clip recording. With the webcam on, a ghost hand above the dock shows one gesture at a time (raise a hand, hold it open, make a fist, pinch, use both hands), moves on as soon as you have done it and leaves for good after the last.

| Key | Action | Key | Action |
| --- | --- | --- | --- |
| `1` - `5` | World | `T` | Light trails |
| `Space` | Shockwave | | |
| `[` `]` | Turbulence | `A` | Sound |
| `W` | Webcam tracking | `M` | Microphone |
| `D` | Details (expert mode) | `R` | Record a clip |
| `H` | Hide the interface | `F` | Fullscreen |
| `?` | Shortcut sheet | | |

World, turbulence and particle count are mirrored in the query string (`?palette=lava&turbulence=1.40&particles=1m`), so any configuration can be shared as a link. Three more parameters are read but never written: `intro=0` skips the opening, `debug` starts in expert mode, and `quality=low|medium|high` pins the [quality level](#performance-notes).

## Architecture

```
 webcam ─> HandTracker ⇄ landmark worker ──┐   hands, palm normals
 pointer > PointerField (two contacts) ────┼─> ForceDirector ──> simulationBridge
 Lorenz ─> AutonomousFlow ─────────────────┘   two force points        │
                                                                       │ read every frame
            ┌──────────────────────────────────────────────────────────┘
            v
   SimulationEngine.step()     velocity pass ─> position pass   (N x N, RGBA16F)
            │
            v
   ParticleField               vertex texture fetch, bokeh, additive HDR
            │
            v
   PostProcessing              trails ─> lensing, flash ─> bloom ─> vignette ─> ACES
            │
            v
   ForceReticles               drawn last, untouched by post-processing
```

Every input source resolves into two force points, each with a position, a velocity, a spin axis, a pinch strength and a shockwave impulse. `ForceDirector` picks the highest-priority live source each frame (tracked hands, then pointer contacts, then the autonomous attractor), smooths the hand-off and writes the result to `simulationBridge`.

`simulationBridge` is a plain mutable object, not React state. The vision worker, the render loop and the audio timer read and write it in place; the HUD polls it on a timer and writes text nodes directly. No `setState` runs inside `useFrame` or the vision loop. Zustand holds only what the user changes by clicking.

`cinema` (`store/cinema.ts`) is a second object of the same kind for the staging: the speed of simulated time, the flash, the camera shake and recoil, the embers and the hush before a blast. The simulation, the camera, the post-processing and the sound all read it, so a moment such as a detonation is staged once and plays everywhere. Simulated time can run slower than real time; hands, camera and interface always run in real time.

### Source layout

```
src/
  gpgpu/        SimulationEngine, force points, the ball between two hands, uniforms, seed state
  shaders/      curl noise, velocity and position passes, particles, shadows, fluid, arcs,
                reticle, trail, lensing
  post/         TrailPass (feedback), SpacetimePass
                (lensing, shockwave refraction, flash)
  input/        ForceDirector, HandSculptor, TwinOrb, Intro (the opening), PointerField,
                AutonomousFlow, DeviceTilt, keyboard shortcuts
  vision/       HandTracker, LandmarkWorker and its worker, gesture extraction, hand path,
                hand slots, One Euro filter, session lifecycle, recorded hand poses
  audio/        SoundEngine (generative synth), MicListener (envelope and onsets)
  capture/      Clip recorder
  scene/        Stage, ParticleField, ShadowVolume, EnergyArcs, CameraRig,
                ForceReticles, post-processing stack
  store/        Zustand store, simulation bridge, staging (cinema), URL settings
  components/   HUD: dock, ghost hand, telemetry, hand preview, status panels, shortcut sheet
  config/       Worlds (palettes), particle budgets, quality levels, motion preferences, ranges
```

## GPGPU pipeline

### State layout

Each particle owns one texel in two N x N half-float render targets, with N from 256 to 1024.

| Target | `rgb` | `a` |
| --- | --- | --- |
| Position | World position | Kinetic energy |
| Velocity | Velocity in units per second | Turbulence phase in `[0, 1)` |

Both are `RGBA16F`. Half floats are color-renderable on every WebGL2 device, while `RGBA32F` targets are still missing on many mobile GPUs. Each quantity has a read/write pair because a pass cannot sample the target it renders into; the pair is swapped after every pass.

### Per-frame passes

1. **Velocity** (`velocity.frag`) reads both targets and writes the new velocity.
2. **Position** (`position.frag`) integrates `position += velocity * dt` using the velocity just computed (semi-implicit Euler), and updates the energy scalar.

Two full-screen triangles per frame, one fragment per particle. The time step is clamped to 1/30 s so a stalled tab cannot destabilize the orbits.

### Velocity model

- **Curl noise.** The carrier flow is the curl of a vector potential built from three decorrelated simplex fields. Gradients are analytic, so each octave costs three noise evaluations instead of the eighteen a finite-difference curl needs. Because `div(curl(psi)) = 0`, the flow has no sources or sinks.
- **Inertial drag.** Particles relax toward the carrier flow with a per-particle response time between 0.25 s and 0.7 s, and follow the fluid the hands stir much faster, within 0.03 s to 0.14 s. Like inertial tracers in real turbulence, they are flung out of vortex cores and gather into filaments.
- **Confinement.** A harmonic spring acts only beyond a rest radius, so the interior flow stays incompressible while escapees are pulled back.
- **Pinch.** A Plummer-softened gravity well per force point, `a = -GM r / (r^2 + e^2)^(3/2)`. Velocities are steered toward the circular orbital speed around that point's spin axis, plus a slow inward drift, so matter spirals into a dense spinning disc. The second point spins the other way by default; with the webcam each axis follows its palm normal.
- **Shockwave.** The impulse decays from 1 to 0 on the CPU. In the shader, `1 - impulse` is the blast's normalized age: a Gaussian shell rides the expanding front and kicks whatever it sweeps outward.
- **Sculpt.** Once an open hand has been shown for a moment, 42% of the particles each get a fixed spot on the skin of a rigged hand model: a triangle drawn from an area-weighted table, then a point inside it. They travel at the velocity of that spot (each skinned vertex's velocity is tracked on the CPU, then interpolated across the triangle), plus a correction proportional to the gap and a swirl around the palm normal, and the pull overrides the other forces as they settle. A particle that has reached its spot lands on it exactly at every step, so the hand keeps its shape while it moves instead of smearing behind it, and the speed of settled particles barely adds to their glow. Particles join one after another as a ramp rises over 1.1 s and let go in reverse order. Settled particles are lit by the skin they rest on: each takes the normal of its triangle on the posed mesh, under a wrapped key light from the upper left, an ambient floor and a rim on skin seen edge-on, and skin turned away from the eye fades out, so the far side of the hand no longer shows through and its relief reads.
- **Film.** 40% of a hand's particles do not stay put: they form a film that runs over the skin along 512 streams traced from the fingertips to the wrist (`handStreams.ts`). Gravity drives it, so it runs the other way when the hand points down, and it lags behind the hand's own motion, so it sloshes. The top of the film runs twice as fast as its bottom.
- **Fluid.** The cloud is carried by an incompressible fluid solved on the GPU (`FluidGrid.ts`), on a grid of 48, 64 or 96 cells a side laid out as slices of a 2D texture. Each step carries the fluid's motion along (MacCormack advection), restores its small eddies (vorticity confinement), lets the hands drag it, and makes it divergence-free with a warm-started Jacobi pressure solve. The hand is a moving solid made of 21 capsules with the speed of its own joints, and counts as deeper than it is, so a hand moving sideways sweeps up the points in front of it and behind it instead of cutting through them. It pushes the fluid aside, it closes up behind the hand and rolls into vortices that drift on after the hand has gone. A hand that holds still lets the fluid run down over it. The pointer, a pinch well and a thrown ball stir the same fluid.
- **Skin contact.** The grid is too coarse to keep single particles out of a finger, so close to the skin the velocity pass turns them along it (`aroundHand` in `velocity.frag`), and a current stopped between two fingers spills over to the front or the back of the hand.
- **Overload.** A fist held while sculpting raises a charge from 0 to 1 over 2 s; on the CPU it also drives a heartbeat that quickens from 1.5 to 8 Hz and a gravity well at 30% of pinch strength. Settled particles squeeze toward the palm center, tighter on each beat, take a random kick 40 times a second that grows with the square of the charge, and heat up with the beat; they are dimmed further than on an open hand, since the fist packs them tighter, so the heat shows in their color. At full charge it does not go off at once: for 0.6 s the fist collapses on itself and draws everything in while time slows and light and sound are held back. Then the sculpt drops to 0, so every particle is free, and the blast throws each one a distance of its own, so the cloud fills evenly instead of leaving a shell or flying out past the camera. One particle in twenty is an ember: it is thrown farther, stays hot, hangs in the air, sinks slowly and fades over about six seconds. See [Staging](#staging) for what the camera, the light and time do, and [Hand model](#hand-model) for how the mesh is posed.
- **Ball.** Two sculpted hands within reach of each other draw 30% of the free particles into a ball between the palms (`orb.glsl`, `TwinOrb.ts`). Each has its own place in it, a point of the unit ball that turns about the axis between the palms, faster near the heart. The ball fills the gap between the hands: a sphere up to its rest size, then stretched along the axis and thinned across it at constant volume, until it snaps. The current around the hands leaves its particles alone, or it would carve the ball to the shape of the gap. A ball swung faster than 1.6 units per second and then slowed to half that speed is thrown: it flies on with a little drag, pulls itself back into a sphere and bursts after 1.3 s or at the edge of the cloud.
- **Worlds.** Each world scales the speed, the fineness and the pace of the curl noise, can draw its eddies out along an axis, and adds a slow convection through the whole cloud, another Hill's vortex (see [Worlds](#worlds)).

### Rendering

`ParticleField` draws one `THREE.Points` object. The `position` attribute does not hold positions: `xy` is the particle's texel address and `z` a random seed. The vertex shader fetches the live state from the simulation textures.

- Point sprites are stretched into ellipses along screen-space velocity, further around a sculpted hand so the liquid reads as strands, with opacity scaled down by the same factor so a streak emits the same total light as a dot.
- Depth of field follows a thin-lens model: the circle of confusion grows with distance from the focal plane, and defocused particles become wider, dimmer bokeh discs. Focus rests on the center of the cloud and racks to the point a user steers.
- Color comes from an Inigo Quilez cosine palette indexed by speed and stored energy. Switching palettes interpolates the coefficients.
- Particles settled on a sculpted hand are drawn dimmer, since the hand packs a large share of the cloud into a small volume, and less so as a fist charges. The film catches more light than the skin beneath it, and the forearm fades out below the wrist. Free particles behind the hand lose 85% of their light: blending is additive and there is no depth buffer, so the shader tests the line of sight against the hand's capsules, and fluid visibly passes in front of, behind and between the fingers. The vertex shader repeats the simulation's choice of recruits from an integer hash of the particle's texel, so both agree exactly.
- Blending is additive into a half-float buffer, so overlapping particles accumulate past 1.0. Denser budgets draw each particle dimmer and smaller to keep the overall exposure constant.
- Behind the cloud, a faint radial glow takes the mid tone of the current palette and follows palette changes. The final pass is dithered, so the very dark gradient does not band at 8 bits.
- **Shadows.** The cloud shades itself. `ShadowVolume` draws every particle once more from the light into a Fourier opacity map (Jansen and Bavoil): two 256 x 256 half-float targets hold seven coefficients of the density along each light ray, and the vertex shader reconstructs how much matter lies between a particle and the light. Matter in full shadow keeps 16% of its light, and the skin of a hand takes only 30% of the cloud's shadow, so the hand stays legible inside it. A second map, drawn from the eye, gives the cloud a body while a hand is in it: matter hides what is behind it, more or less so in each world, without sorting a single particle. The two maps are then redrawn on alternate frames. At rest the cloud is pure light and only the first map is drawn.
- **Core light.** A pinch, a hand of light and above all a charging fist light the matter around them from inside, with an inverse-square falloff; skin facing the core takes a hotter tone.
- **Arcs.** `EnergyArcs` draws ten ribbons, one from each fingertip to the ball two hands hold: quadratic Bezier curves bowed away from the palm, displaced by sums of sines so they writhe without jumping, with pulses of light running into the ball.

### Post-processing

- **Trails.** A feedback pass keeps the brighter of the new frame and a decayed copy of the previous output, so moving matter leaves light streaks. The decay is derived from frame time. The trails give way while a hand is sculpted: the hand is sharp, and its afterglow would read as ghost copies.
- **Lensing.** Around each pinch well, a thin point-mass lens bends the image: an Einstein ring forms around a dark horizon. Along each shockwave front, the image is refracted with a slight color split. A detonation adds a flash with a horizontal streak, in the hottest tone of the world. The pass switches itself off when nothing is pinched, blasting or flashing.
- **Bloom.** Thresholded at luminance 1.0, which makes it selective: only dense or energetic regions glow. Lensing runs before it, so the glow follows the bent light.

## Staging

- **Opening.** `Intro` plays the first seconds with no camera. The cloud is seeded shrunk to a spark, bursts, and a hand takes shape in it, reaches toward the viewer, closes and goes off. The hand is not a special effect: recorded landmarks of a hand closing (`closingHand.ts`) are fed through the same gesture extractor as the webcam, so the opening shows exactly what a visitor's own hand will do.
- **Summon.** When an open hand is about to take shape, the fluid stands almost still for 0.22 s, then rushes in.
- **Detonation.** Slow motion at 20% speed for 0.3 s, back to full speed over 1.1 s, a flash, and embers.
- **Camera.** `CameraRig` moves in a little as a hand takes shape and as a fist charges, is thrown back and shaken by a detonation (much less by a plain shockwave), and shifts slightly with the hand for parallax.

## Worlds

| World | Motion | Light | Key |
| --- | --- | --- | --- |
| Abyss | The reference: two octaves of curl noise | Cold glow, short trails | A, open fifths |
| Lava | Slow and thick, rising up the middle and sinking back down the outside | Strong bloom, glow from below | Low E, dark |
| Mercury | A few broad, lazy swells | Little bloom, crisp | D, airy and beating |
| Ink | Fine plumes that sink | Long trails | G, minor |
| Aurora | Faster, drawn out vertically into curtains | Strong bloom, glow from above | B, bright |

A world is one entry in `config/palettes.ts`: a cosine palette, the motion of its fluid, how it is filmed and how it sounds. Changing world eases all of it over.

## Hand tracking

MediaPipe `HandLandmarker` (CPU delegate, GPU fallback) runs in a dedicated Web Worker and tracks up to two hands. `HandTracker` takes each camera frame from an offscreen `<video>` as it is decoded (`requestVideoFrameCallback`, with a timer fallback), wraps it in a `VideoFrame` (an `ImageBitmap` where that is missing) and transfers it to the worker. A frame is only sent once the previous result has come back, so inference runs exactly once per camera frame and never piles up.

- **Preloading.** The runtime and model start downloading and compiling when the pointer reaches the webcam toggle, or during idle time on fast connections. The worker outlives the camera, so turning tracking off and on again is instant.
- **Test bench.** `?bench` opens a panel that records 30 s of webcam to a file on your machine, then replays that file in place of the webcam and reports detection time, delay, skipped frames, lost hands and tremor. Nothing is uploaded. Reading back a decoded file is slower than reading the webcam, so compare one replay with another, not with live tracking.
- **Hand slots.** MediaPipe returns hands in no stable order; each detection is matched to the slot whose last palm position is nearest, so a hand keeps its force point.
- **Motion.** The mirrored palm position, its depth and the 63 coordinates of the pose pass through One Euro filters, exponential smoothers whose cutoff rises with speed; depth is steadied more, since the detector's depth is about four times noisier than its image plane. Position and pose are then played back together on one cubic Hermite path (`HandPath.ts`), so the fingers never lag behind the palm. Samples are stamped with the time their camera frame was shown rather than the time inference finished, which would turn its varying duration into judder. Playback stays just far enough behind the camera for the next sample to have arrived, and when one is late anyway, the hand does not jump to it: it keeps its position and speed, and the difference decays like a critically damped spring. What comes out still carries a trace of every camera frame, so `HandGlide` follows the palm, and the joints of the finished pose, with a critically damped spring, which gives the hand the smoothness of the mouse pointer; the spring aims slightly ahead to win back part of its delay. It is linear and the same for every joint, so the shape of the hand does not shiver. Movement is timed by the screen refresh a frame belongs to, not by when its code happens to run. Frames are dated by when they were captured, not by the screen refresh that delivered them.
- **Holding on.** Once a hand is found, presence and tracking are accepted at a lower confidence (0.3 and 0.2) than a first detection (0.5), so motion blur does not drop it. MediaPipe looks for a hand where it was one frame earlier, and on a busy machine a fast hand has left that place by then; seen from the back or edge-on, it can take most of a second to be found again. `FrameSteadier` therefore moves each picture against the hand's expected movement. On a clip of a real hand sweeping, with every other frame left out, that brought the frames without a hand from 29 to none. The full landmarker, which has to find hands from scratch, takes over only once it sees both hands in the same picture: the search for a second hand can be wrong, and used to cost the first one. A frame in which the hand jumps and changes sides at once is a misread and is skipped, two in a row at most.
- **Off the GPU.** The particles keep the GPU busy, and a detection that uses it waits behind them: with 262,144 particles on a loaded M1 Max it found 3 to 6 hands per second, against 10 to 18 on the CPU. MediaPipe still passes images through WebGL with the CPU delegate, only to read them back, so `framePixels.ts` hands it the pixels directly.
- **Inference cost.** With room for a second hand, MediaPipe searches the whole frame for one every time. While a single hand is up, a landmarker limited to one hand follows it, and the full one only looks for a second hand every 0.7 s, or every 4 s while the first one is moving, because that search would show as a hitch in the motion. A landmarker that fails is replaced without stopping the tracking. A hand detected twice is counted once. On a machine with six cores or more, `HandScout` looks for it in a second worker instead, about four times a second, so the search never holds up the hand being followed.
- **Tracking gaps.** When every hand leaves the frame, the force points stay where they were for 2.5 s before the attractor takes over, and the attractor never gathers or bursts while tracking is on. A point that changes source starts at its new input rather than sweeping across the cloud.
- **Orientation.** The palm normal is the cross product of the wrist-to-index and wrist-to-pinky knuckle vectors, with the landmark depth made isotropic by the frame aspect ratio.
- **Gestures.** Metrics are measured in 3D, so turning the hand to its edge does not change them, and divided by palm length, which makes them independent of distance from the camera. Pinch is the thumb-to-index distance through a smoothstep, counted only while the other three fingers stay extended, so a fist is not a pinch; a dead zone keeps relaxed, half-closed fingers from opening a well. A shockwave fires only when a pinch held for 150 ms is opened, never on a single noisy frame or during a fast sweep. Sculpting engages when all four fingers are extended and the thumb is spread, with no pinch, for 200 ms while the palm is not sweeping fast; once engaged it survives any movement and a relaxed pose. A fist (mean fingertip reach under 1.3 palm lengths) starts the overload; a reopening past 1.45 that lasts 150 ms cancels it, so one frame folded by motion blur neither starts nor cancels it. The charge only shows once the fist has lasted 200 ms, since a hand falling toward the camera passes for one for a moment. Losing the hand ends the sculpt without an explosion. The last pose is held for 700 ms through motion-blur dropouts, and a sculpted hand found again within 4 s takes its shape back without being held open again. Snapping the fingers, the middle finger slapping from the thumb into the palm while the index stays out, brings on the next world.

### Hand model

The sculpted hand is "Hand realistic" by Dan Ulrich from Blender Studio's Human Base Meshes (CC0, 600 KB, in `src/assets/hand/`), a sculpted hand with knuckles, tendons and nails. It was rigged for this project: MediaPipe's own landmark detector placed its joints on renders of the mesh, and its 25 bones follow the WebXR hand joint names, which line up with MediaPipe's 21 landmarks (see `src/assets/hand/README.md`). It is loaded when a webcam session starts.

- **Pose.** Directions come from MediaPipe's image landmarks and their relative depth. Its metric world landmarks look like the natural choice, but against renders of a known hand they were less accurate (median palm error 26° against 13° on tilted hands), and on a hand seen edge-on they flip between front and back from one frame to the next. The palm moves as one rigid block, as the metacarpals of a real hand do: only its orientation comes from the landmarks, while the wrist, the base of the thumb and the knuckles keep the model's layout. The fingers and thumb are rebuilt by forward kinematics: each phalanx takes its direction from the landmarks, within what its joint can do, but keeps the model's length, so the hand bends like the user's while staying anatomically proportioned and connected through detection noise. MediaPipe tends to report the thumb splayed far out, so its metacarpal swings 90% of the way toward the measured direction, at most 50°, and the rest of the thumb turns with it; the base of the thumb stays attached to the palm. The palm is set to a fixed world size, slightly larger when the hand is closer.
- **Fist.** The detector cannot see where the fingers of a fist go: on a rigid closed fist it let the reach of the index drift between 0.9 and 1.6 palm lengths, as if it were raised. Once the hand is clearly closed, its fingers are therefore drawn in a fixed fist until it clearly opens, except one that is really held out.
- **Skinning.** Each bone's frame has y along the segment and x across the knuckles (along the palm normal for the thumb). The 10,524 vertices follow their bones by linear blend skinning on the CPU, and the result is uploaded as a float texture that the velocity pass and the particle shader read with `texelFetch` (`handSurface.glsl`).
- **Handedness.** Given frames that are not mirrored, as here, MediaPipe labels the subject's own hand. The view is mirrored, and a mirrored right hand is shaped like a left one, so a right label selects the mirrored (left) model. The label must hold for six frames before the model switches sides, and it is locked while the hand is sculpted: it is most reliable on the open palm a sculpt starts from, and a label flipping as the hand turns would show the palm where the back should be.

Camera frames are processed locally and never leave the device. The WASM runtime and model (about 22 MB in total) are fetched from the jsDelivr and Google Storage CDNs the first time tracking is enabled.

## Sound

The synth is generated in the browser, with no samples, and runs on its own 30 Hz timer, reading the bridge and the staging like the HUD does. Every sound has a cause on screen:

- A soft chord in the world's key, two octaves above its root, is barely there at rest and swells as the fluid is stirred. Filtered noise follows the stirring speed and pans with it.
- A sub tone deepens as a pinch closes, and every shockwave fires a sweeping blast with a thump.
- A charging fist has a whine that climbs and a thump on each heartbeat. As it collapses everything is hushed, then it goes off: a crack, a long roar into a synthesized reverb, and a bass that drops away. The embers crackle out.
- A hand taking shape is announced by a few glassy notes, and the ball between two hands hums a fifth, higher and with a faster beat the harder it is squeezed.

Turning the webcam on turns the sound on with it, since that click allows audio to start. A visitor who turns the sound off is not asked twice: the choice is kept in `localStorage`.

With the microphone on, an envelope follower blends low-band and broadband energy: loud passages raise the turbulence, and sharp onsets such as claps or kicks fire shockwaves. Echo cancellation keeps the synth from triggering itself.

## Performance notes

- The particle budget is picked from the reported GPU: 65,536 on mobile and software renderers, 102,400 on integrated GPUs, 262,144 on discrete GPUs and Apple silicon. A million particles is available on request.
- Simulation cost is fixed by the budget, regardless of screen size. Fill rate is the variable cost, so `AdaptiveResolution` lowers the device pixel ratio when the frame rate drops.
- Three quality levels set how finely the fluid is solved (48, 64 or 96 cells a side) and, from `medium` up, add the cloud's shadows, which draw every particle a second time. A desktop starts at `high` and a touch device at `low`. Once the resolution is halfway down its range and the frame rate still declines, the level drops by one, and it never comes back up, so the picture does not flip back and forth. `?quality=` pins a level. On an M1 Max, with 262,144 particles, a moving hand and a 2880 x 1800 picture, the page used roughly half of the GPU at every level (48%, 58% and 55%; the GPU's clock varies with the load, so these are not exactly comparable), at 60 frames per second.
- The simulation and input code allocate nothing per frame; vectors are reused scratch objects.
- A service worker serves the pinned MediaPipe runtime, the versioned models and the hashed build assets from cache, so later visits load tracking without the network.
- Inference and audio pause while the tab is hidden.
- Render targets, geometries, materials, textures, the camera and microphone streams, the audio graph and the MediaPipe tasks are all disposed on unmount.

## Accessibility

With `prefers-reduced-motion`, the field starts calmer, the camera stops swaying, trails are off and the autonomous flow fires no shockwaves; there is no opening, no slow motion, no camera shake and no recoil. Every control is reachable from the keyboard, the interface comes back on keyboard navigation, the ghost hand's figures carry a text description for screen readers, and so does the canvas.

## License

[MIT](LICENSE)
