uniform sampler2D uPosition;
uniform sampler2D uVelocity;
// Velocity of the fluid that fills the space of the cloud (see FluidGrid.ts).
uniform sampler2D uFluid;
uniform float uTime;
uniform float uDelta;
uniform float uTurbulence;
// The world's own way of moving (see palettes.ts): x = speed of its currents, y =
// fineness of its eddies, z = time its currents have run for, w = convection speed.
uniform vec4 uWorld;
// Scale of the eddies along each axis.
uniform vec3 uWorldStretch;
uniform vec3 uForcePosition[FORCE_COUNT];
uniform vec3 uForceAxis[FORCE_COUNT];
// x = pinch strength, y = shockwave impulse, w = sculpt progress (see sculpt.glsl).
uniform vec4 uForceDrive[FORCE_COUNT];
// x = overload charge, y = its heartbeat, z = 1 while the shockwave is an explosion,
// w = collapse of a fully charged fist just before it goes off.
uniform vec4 uForceCharge[FORCE_COUNT];
// Embers of the last explosion, from 1 down to 0 as they die out.
uniform float uEmbers;
// Velocities of the posed hand model's skinned vertices, laid out like its positions
// (see handSurface.glsl).
uniform sampler2D uHandVelocities;
// Velocities of the posed joints, laid out like uHandJoints (see handVolume.glsl).
uniform vec3 uHandJointVelocities[FORCE_COUNT * HAND_JOINTS];

varying vec2 vUv;

const float TAU = 6.283185307179586;

const float FLOW_SPEED = 0.1;
const float REST_RADIUS = 1.55;
const float CONFINEMENT_STIFFNESS = 6.0;
const float MAX_SPEED = 9.0;

const float PINCH_MASS = 4.2;
const float PINCH_CORE = 0.3;
const float PINCH_RADIUS = 0.8;
const float PINCH_INFLOW = 0.45;
const float PINCH_STEERING = 3.0;

const float SHOCK_REACH = 2.2;
const float SHOCK_WIDTH = 0.55;
const float SHOCK_GAIN = 14.0;
// An exploding fist throws matter harder and farther than a released pinch.
const float BLAST_GAIN = 1.5;
const float BLAST_REACH = 1.25;
// While a fist explodes, most of the cloud sits in the fist and takes the full kick at
// once. Each particle is therefore thrown at the speed that carries it to its own
// distance, drawn so that the blast fills a ball of radius BLAST_RANGE evenly: uncapped
// it would fly out past the camera, and at one speed for all it would leave a shell
// around a lump. BLAST_COAST is roughly how long the blast frees it from the flow, by
// the share BLAST_FREEDOM.
const float BLAST_RANGE = 1.75;
const float BLAST_COAST = 0.3;
const float BLAST_FREEDOM = 0.7;
// Embers are thrown farther, to between these distances, clear of the cloud.
const vec2 EMBER_RANGE = vec2(1.5, 2.3);

// What an explosion throws out hangs in the air as embers: they fly out, stop short,
// and from then on the confinement lets go of them to this share and they sink at up to
// EMBER_FALL units per second.
// Share of the carrier flow that still reaches an ember: little, or they would gather
// into its filaments instead of hanging apart.
const float EMBER_DRIFT = 0.3;
const float EMBER_CONFINEMENT = 0.05;
const float EMBER_FALL = 0.34;
// The ball two hands hold between them draws its particles to their places in it at up
// to ORB_MAX_SPEED, turns them around its axis, and throws them out when it bursts.
const float ORB_STIFFNESS = 9.0;
const float ORB_MAX_SPEED = 4.5;
const float ORB_RATE = 14.0;
// Acceleration a bursting ball gives what it held.
const float ORB_BURST = 150.0;

// A fist about to go off collapses to this share of its size.
const float IMPLODE_SQUEEZE = 0.88;

// Gathering into a hand: particles travel with their spot on its surface and close
// the gap to it at a speed proportional to the gap, spiralling in around the palm
// normal while far away.
const float SCULPT_STIFFNESS = 5.0;
const float SCULPT_SWIRL = 1.6;
const float SCULPT_MAX_SPEED = 5.5;
const float SCULPT_RATE = 12.0;
// Share of the carrier flow left on settled particles, so the surface shimmers.
const float SCULPT_SHIMMER = 0.35;
// Particles that have reached their spot lock onto it: nearer than SCULPT_LOCK_FROM
// they start to, and nearer than SCULPT_LOCK_TO they land on it exactly at every step,
// so the hand moves as one with no smearing.
const float SCULPT_LOCK_FROM = 0.1;
const float SCULPT_LOCK_TO = 0.03;

// A particle answers the fluid sooner the stronger the current, down to between these
// response times, in seconds. The spread keeps a wake grainy instead of one solid sheet.
const vec2 WIND_RESPONSE = vec2(0.03, 0.14);
const float WIND_FULL = 0.35;
// The grid is too coarse to keep single particles out of a finger. Within SKIN_REACH of
// the skin they are turned along it, and out of it if they got in.
const float SKIN_REACH = 0.14;
const float SKIN_RATE = 16.0;
// Range, per world unit, over which neighboring bones blend, so nothing jumps where a
// particle passes from one finger to the next.
const float BONE_BLEND = 26.0;
const float SKIN_PUSH = 22.0;
const float SKIN_PUSH_MAX = 2.2;
// Clearance kept from the skin, different for each particle.
const float SKIN_CLEAR = 0.05;
// Share of its speed a stopped current keeps by spilling sideways.
const float SPILL_SHARE = 0.7;
// Thickness of the layer of particles across the skin, in world units.
const float SCULPT_SKIN = 0.012;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

/** World position of a spot on the skin, spread a little across and above it. */
vec3 sculptPosition(int hand, vec2 cell, SkinSpot spot) {
  vec3 normal = skinNormal(hand, spot);
  float depth = sculptHash(cell, 6u);
  vec3 place = skinAt(uHandVertices, hand, spot);
  if (!sculptFilm(cell)) return place + normal * (depth - 0.5) * SCULPT_SKIN;
  vec3 scatter = vec3(sculptHash(cell, 12u), sculptHash(cell, 13u), sculptHash(cell, 14u)) - 0.5;
  return place + normal * depth * FILM_LIFT + cross(normal, scatter) * FILM_WIDTH;
}

/** Keeps free particles out of a hand: the current that meets the skin runs along it. */
vec3 aroundHand(int hand, vec2 cell, vec3 location, vec3 velocity, float strength) {
  int base = hand * HAND_JOINTS;
  float palm = uHandPalm[hand];
  vec3 outward = location - uHandJoints[base + 9];
  if (length(outward) > HAND_BOUND * palm + SKIN_REACH) return velocity;

  float nearest = 1e3;
  float total = 0.0;
  vec3 normal = vec3(0.0);
  vec3 motion = vec3(0.0);
  for (int k = 0; k < HAND_BONES; k++) {
    ivec2 ends = base + HAND_BONE_ENDS[k];
    vec3 a = uHandJoints[ends.x];
    vec3 bone = uHandJoints[ends.y] - a;
    float t = clamp(dot(location - a, bone) / max(dot(bone, bone), 1e-8), 0.0, 1.0);
    vec3 offset = location - a - bone * t;
    float gap = max(length(offset), 1e-4);
    float d = gap - HAND_BONE_RADII[k] * palm;
    if (d > SKIN_REACH + 0.1) continue;
    nearest = min(nearest, d);
    float weight = exp(-d * BONE_BLEND);
    normal += weight * offset / gap;
    motion += weight * mix(uHandJointVelocities[ends.x], uHandJointVelocities[ends.y], t);
    total += weight;
  }
  if (nearest >= SKIN_REACH) return velocity;

  normal = normalize(normal + vec3(1e-6));
  motion /= total;
  float near = 1.0 - smoothstep(0.0, SKIN_REACH, nearest);
  vec3 relative = velocity - motion;
  float speed = length(relative);
  relative -= normal * min(dot(relative, normal), 0.0);
  // Where the current is stopped, as between two fingers, it spills over to the front or
  // the back of the hand, whichever side it is on, instead of piling up.
  float side = dot(outward, uForceAxis[hand]) + (sculptHash(cell, 21u) - 0.5) * 0.1;
  vec3 spill = uForceAxis[hand] * (side < 0.0 ? -1.0 : 1.0);
  spill -= normal * dot(spill, normal);
  relative += spill * max(speed * SPILL_SHARE - length(relative), 0.0);
  float inside = max(SKIN_CLEAR * sculptHash(cell, 20u) - nearest, 0.0);
  vec3 target = motion + relative + normal * min(inside * SKIN_PUSH, SKIN_PUSH_MAX);
  float rate = nearest < 0.0 ? 2.0 * SKIN_RATE : SKIN_RATE;
  return mix(velocity, target, near * strength * (1.0 - exp(-uDelta * rate)));
}

void main() {
  vec4 state = texture2D(uPosition, vUv);
  vec4 motion = texture2D(uVelocity, vUv);
  vec3 location = state.xyz;
  vec3 velocity = motion.xyz;
  float phase = motion.w;

  // Two octaves of curl noise; each octave is divergence-free, so is their sum.
  vec3 site = location * uWorldStretch * uWorld.y;
  vec3 flow = curlNoise(site * 0.55 + vec3(0.0, 0.0, uWorld.z * 0.07));
  flow += 0.5 * curlNoise(site * 1.4 + vec3(uWorld.z * 0.11, 17.0, 0.0));
  float flowMagnitude = length(flow);
  flow *= FLOW_SPEED * uWorld.x * uTurbulence * (1.0 + 0.3 * sin(TAU * phase));
  // Convection: Hill's spherical vortex, which is divergence-free too. It runs up the
  // axis of the cloud and back down its outside, or the other way.
  vec3 beside = vec3(location.x, 0.0, location.z);
  float girth = (2.0 * dot(beside, beside) + location.y * location.y) / (REST_RADIUS * REST_RADIUS);
  flow += uWorld.w * (1.0 - smoothstep(1.0, 1.6, girth))
    * (vec3(0.0, 1.0 - girth, 0.0) + beside * location.y / (REST_RADIUS * REST_RADIUS));

  // Each force point contributes a well, a shockwave and a drag term. The wells
  // are summed first because their total decides how loosely matter couples to the
  // carrier flow.
  float wells[FORCE_COUNT];
  float wellTotal = 0.0;
  for (int i = 0; i < FORCE_COUNT; i++) {
    vec3 offset = location - uForcePosition[i];
    wells[i] = uForceDrive[i].x * exp(-dot(offset, offset) / (PINCH_RADIUS * PINCH_RADIUS));
    wellTotal += wells[i];
  }
  wellTotal = min(wellTotal, 1.0);

  // Stokes drag toward the carrier flow. Each particle has its own response time, so
  // the cloud behaves like inertial tracers and concentrates into filaments between
  // vortices. Inside a pinch well the coupling loosens so orbits keep their speed.
  // Hot matter thrown out by an explosion is an ember for as long as the embers last.
  vec2 cell = floor(gl_FragCoord.xy);
  float ember = emberOf(cell, state.w, uEmbers);
  float responseTime = mix(0.25, 0.7, hash(vUv));
  // The fluid that hands and pointer stir carries every particle it reaches.
  vec3 wind = fluidSample(uFluid, location).xyz;
  float windy = smoothstep(0.0, WIND_FULL, length(wind));
  float response = mix(responseTime, mix(WIND_RESPONSE.x, WIND_RESPONSE.y, hash(vUv + 0.53)), windy);
  float coupling = (1.0 - exp(-uDelta / response)) * (1.0 - 0.92 * wellTotal);
  // While a fist's blast runs, the flow holds matter back less, so the blast spreads
  // what the fist held over the whole cloud instead of leaving it in a lump.
  for (int i = 0; i < FORCE_COUNT; i++) coupling *= 1.0 - BLAST_FREEDOM * uForceCharge[i].z * min(uForceDrive[i].y * 3.0, 1.0);
  // Embers sink slowly, each at its own pace.
  vec3 sinking = vec3(0.0, -EMBER_FALL * mix(0.45, 1.0, hash(vUv + 0.37)) * ember, 0.0);
  velocity += ((flow + wind) * mix(1.0, EMBER_DRIFT, ember) + sinking - velocity) * coupling;

  vec3 acceleration = vec3(0.0);
  float speedLimit = MAX_SPEED;

  // Harmonic confinement acts only past the rest radius, leaving the interior flow
  // incompressible while pulling escapees back with a spring force.
  float radius = length(location);
  float excess = max(radius - REST_RADIUS, 0.0);
  acceleration -= location * (CONFINEMENT_STIFFNESS * excess / max(radius, 1e-4)) * mix(1.0, EMBER_CONFINEMENT, ember);

  for (int i = 0; i < FORCE_COUNT; i++) {
    vec3 toParticle = location - uForcePosition[i];
    float dist = length(toParticle);
    vec3 radial = toParticle / max(dist, 1e-4);
    float well = wells[i];

    // Pinch: Plummer-softened gravity well, a = -GM r / (r^2 + e^2)^(3/2). The
    // matching circular orbital speed is v_c(r) = r sqrt(GM / (r^2 + e^2)^(3/2)).
    // Steering toward v_c along the tangent (axis x radial) with a slow inward drift
    // feeds the cloud angular momentum, so it spirals into a dense disc instead of
    // collapsing to a point.
    float softened = dist * dist + PINCH_CORE * PINCH_CORE;
    float gravity = PINCH_MASS / (softened * sqrt(softened));
    vec3 tangent = cross(uForceAxis[i], radial);
    vec3 orbit = tangent * dist * sqrt(gravity)
      - radial * PINCH_INFLOW * smoothstep(PINCH_CORE, 3.0 * PINCH_CORE, dist);
    acceleration -= toParticle * gravity * well;
    velocity += (orbit - velocity) * well * (1.0 - exp(-uDelta * PINCH_STEERING));

    // Shockwave: the impulse decays from 1 to 0 on the CPU, so (1 - impulse) is the
    // normalized age of the blast. A Gaussian shell rides the expanding front and
    // kicks whatever it sweeps over radially outward.
    float impulse = uForceDrive[i].y;
    float blast = uForceCharge[i].z;
    float lot = hash(vUv + 0.71);
    float range = mix(BLAST_RANGE * pow(lot, 1.0 / 3.0), mix(EMBER_RANGE.x, EMBER_RANGE.y, lot), emberOf(cell, 2.0, 1.0));
    float thrown = range / (BLAST_COAST + responseTime);
    speedLimit = min(speedLimit, mix(MAX_SPEED, thrown, blast));
    float front = (1.0 - impulse) * SHOCK_REACH * mix(1.0, BLAST_REACH, blast);
    float shell = exp(-pow((dist - front) / (SHOCK_WIDTH * mix(1.0, BLAST_REACH, blast)), 2.0));
    acceleration += radial * impulse * SHOCK_GAIN * mix(1.0, BLAST_GAIN, blast) * shell;
  }

  // Sculpt: an open hand draws its share of particles onto its own surface and keeps
  // them there as it moves. Their pull overrides the other forces in proportion to
  // how settled they are.
  float hold;
  int hand = sculptHand(cell, uForceDrive, hold);
  float lock = 0.0;
  vec3 landing = vec3(0.0);
  if (hand >= 0 && hold > 0.0) {
    SkinSpot spot = sculptSpot(cell, uHandFlow[hand].x);
    vec3 targetVelocity = skinAt(uHandVelocities, hand, spot);
    vec3 target = sculptPosition(hand, cell, spot);
    // Where the particle was due one step ago, to tell whether it had reached its spot:
    // the hand's motion and a stream starting over must not shake it off.
    SkinSpot last = sculptSpot(cell, uHandFlow[hand].y);
    vec3 due = sculptPosition(hand, cell, last) - skinAt(uHandVelocities, hand, last) * uDelta;
    // A charging fist squeezes toward the palm center, tighter on each beat.
    float charge = uForceCharge[hand].x;
    vec3 center = uForcePosition[hand];
    float squeeze = mix(CHARGE_SQUEEZE * charge * (0.6 + 0.4 * uForceCharge[hand].y), IMPLODE_SQUEEZE, uForceCharge[hand].w);
    target = center + (target - center) * (1.0 - squeeze);
    due = center + (due - center) * (1.0 - squeeze);
    vec3 toTarget = target - location;
    lock = hold * (1.0 - smoothstep(SCULPT_LOCK_TO, SCULPT_LOCK_FROM, distance(due, location)));
    landing = toTarget / max(uDelta, 1e-4);
    float gap = length(toTarget);
    vec3 seek = toTarget * SCULPT_STIFFNESS
      + cross(uForceAxis[hand], toTarget) * SCULPT_SWIRL * smoothstep(0.05, 0.8, gap);
    seek *= min(1.0, SCULPT_MAX_SPEED / max(length(seek), 1e-4));
    acceleration *= 1.0 - hold;
    velocity = mix(velocity, targetVelocity + seek + flow * SCULPT_SHIMMER, hold * (1.0 - exp(-uDelta * SCULPT_RATE)));
    // Tremor: a random kick drawn anew 40 times a second, growing with the charge.
    if (charge > 0.0) {
      uint tick = uint(uTime * 40.0) * 3u + 16u;
      vec3 kick = vec3(sculptHash(cell, tick), sculptHash(cell, tick + 1u), sculptHash(cell, tick + 2u)) - 0.5;
      velocity += kick * CHARGE_TREMOR * charge * charge * hold;
      landing += kick * CHARGE_TREMOR * charge * charge * 3.0;
    }
  }

  velocity += acceleration * uDelta;
  velocity *= min(1.0, speedLimit / max(length(velocity), 1e-4));

  // The ball between two hands takes the free particles it draws on, and the current
  // around the hands leaves those be: it would carve the ball to the shape of the gap.
  // The same goes for what a bursting ball throws out, until it is clear of where the
  // ball was.
  bool drawn = orbRecruit(cell) && hold < 1.0;
  float bound = drawn ? uOrb.w * (1.0 - hold) : 0.0;
  vec3 fromOrb = location - uOrb.xyz;
  float thrown = drawn ? min(1.0, uOrbBurst * 6.0) * exp(-dot(fromOrb, fromOrb) / 0.5) : 0.0;
  for (int i = 0; i < FORCE_COUNT; i++) {
    float strength = uForceDrive[i].w * (1.0 - hold) * (1.0 - max(bound, thrown));
    if (strength > 0.0) velocity = aroundHand(i, cell, location, velocity, strength);
  }
  if (drawn) {
    if (bound > 0.0) {
      vec3 home = orbHome(cell);
      vec3 seek = (home - location) * ORB_STIFFNESS;
      seek *= min(1.0, ORB_MAX_SPEED / max(length(seek), 1e-4));
      // Its place turns about the axis; moving with it keeps the particle from lagging.
      vec3 spin = cross(uOrbAxis.xyz, home - uOrb.xyz) * uOrbTurn.y * orbSwirl(cell);
      velocity = mix(velocity, uOrbMotion.xyz + seek + spin, bound * (1.0 - exp(-uDelta * ORB_RATE)));
    }
    // Only what the ball held is thrown: it is all within reach of its center.
    float within = exp(-dot(fromOrb, fromOrb) / 0.5);
    velocity += normalize(fromOrb + vec3(1e-5)) * uOrbBurst * ORB_BURST * within * mix(0.4, 1.0, hash(vUv + 0.19)) * uDelta;
  }

  // Exempt from the speed limit: the skin moves as fast as the hand does.
  velocity = mix(velocity, landing, lock);

  phase = fract(phase + uDelta * (0.08 + 0.06 * flowMagnitude));

  gl_FragColor = vec4(velocity, phase);
}
