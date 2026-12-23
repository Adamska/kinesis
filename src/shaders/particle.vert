uniform sampler2D uPositions;
uniform sampler2D uVelocities;
uniform vec2 uResolution;
uniform float uParticleSize;
uniform float uDensityGain;
uniform float uFocusDistance;
uniform float uAperture;
uniform float uStateSize;
// Only w, the sculpt progress, is read here (see sculpt.glsl).
uniform vec4 uForceDrive[FORCE_COUNT];
uniform vec3 uForcePosition[FORCE_COUNT];
// x = overload charge, w = collapse of a fist about to go off (see velocity.frag).
uniform vec4 uForceCharge[FORCE_COUNT];
// Embers of the last explosion, from 1 down to 0 as they die out.
uniform float uEmbers;
uniform float uTime;
// Brightness of the whole cloud, below 1 only while the scene opens.
uniform float uExposure;
// How much of the cloud's own shadows is applied, from 0 to 1 (see shadow.glsl).
uniform float uShadowStrength;
// How solid the matter of this world is: how much of what lies behind it it hides.
uniform float uBody;
// A light at the heart of each force point: xyz = position, w = intensity.
uniform vec4 uCore[FORCE_COUNT];

varying vec2 vAxis;
varying float vStretch;
varying float vTone;
varying float vIntensity;
varying float vOpacity;
varying float vDefocus;
varying float vSkin;

const float TAU = 6.283185307179586;
const float MIN_POINT_SIZE = 2.0;
const float STRETCH_GAIN = 0.55;
const float MAX_STRETCH = 4.0;
// Fluid pouring over a hand is drawn as long strands, within these distances of the
// middle knuckle, in palm lengths.
const float STRAND_GAIN = 4.5;
const float STRAND_NEAR = 1.0;
const float STRAND_FAR = 2.2;
const float MAX_BOKEH_GROWTH = 1.6;
// Lighting of a sculpted hand. Each settled particle takes the normal of the skin
// triangle it rests on: a key light from the upper left, wrapped so the shadow side
// is soft, an ambient floor and a rim that brightens the skin seen edge-on. Skin
// turned away from the eye fades to SKIN_BACK, so the far side of the hand no longer
// shows through its near side, and knuckles, tendons and the hollow of the palm read.
const float SKIN_WRAP = 0.35;
const float SKIN_AMBIENT = 0.12;
const float SKIN_DIFFUSE = 1.35;
const float SKIN_RIM = 0.15;
const float SKIN_RIM_POWER = 3.0;
const float SKIN_BACK = 0.03;
// The liquid running over the hand catches more light than the skin beneath it.
const float SKIN_LIGHT = 0.8;
const float FILM_LIGHT = 1.9;
// Share of its light that skin behind another part of the hand loses.
const float SKIN_HIDDEN = 0.9;
// Where skin turns edge-on its particles crowd together on screen and would draw a bright
// outline around a hollow hand. Each therefore counts for the area it shows the eye, no
// less than SKIN_EDGE, and SKIN_FACE makes up for it.
const float SKIN_EDGE = 0.03;
const float SKIN_FACE = 1.7;
const float SKIN_MOST_STRETCH = 4.0;
// Skin is drawn in larger grains than the fluid, so that they close into a surface.
const float SKIN_GRAIN = 1.75;
// Reach of the middle fingertip from the wrist in a closed and in an open hand, in palm
// lengths.
const vec2 CLOSED_REACH = vec2(1.0, 1.7);
// The forearm melts into the fluid between these distances from the wrist toward the
// knuckles, in palm lengths, instead of ending on the model's cut edge.
const float CUFF_FROM = -0.3;
const float CUFF_TO = 0.12;
// Share of their light that free particles behind a hand lose.
const float HAND_SHADOW = 0.95;
// Fluid crowds against the skin and would trace a bright outline around the hand. The
// shadow therefore reaches past the hand, which also sets it off from the cloud.
const vec2 SKIN_COVER = vec2(0.7, 1.0);
const vec2 HAND_CONTACT = vec2(1.0, 1.7);
// Those in front of it are thinned out by this much, so that it shows through them.
const float FRONT_LIGHT = -0.35;
// Shadows the cloud casts on itself. Matter in full shadow keeps SHADOW_FLOOR of its
// light, as if lit by the rest of the cloud, and SHADOW_GAIN makes up for the light the
// shadows take away overall. The biases, in world units, keep a sheet of matter from
// shadowing itself: larger for the dense skin of a hand.
const float SHADOW_FLOOR = 0.16;
const float SHADOW_GAIN = 1.4;
const float SKIN_SHADOW = 0.3;
const float SHADOW_TONE = 0.16;
// Matter hides what is behind it, down to VEIL_FLOOR of its light, and what it hides also
// takes a colder tone. VEIL_GAIN makes up for the light lost overall. The hand is the
// subject: it shows through what floats in front of it better than the cloud does.
const float VEIL_FLOOR = 0.3;
const float VEIL_GAIN = 0.55;
const float VEIL_TONE = 0.03;
const float VEIL_HAND = 0.3;
const float CLOUD_BIAS = 0.1;
const float SKIN_BIAS = 0.4;
// The light at the heart of a force point falls off over CORE_RADIUS. It lights the
// skin that faces it and makes the fluid around it glow.
const float CORE_RADIUS = 0.32;
const float CORE_SKIN = 0.35;
// Skin lit by the core also takes a hotter tone of the palette.
const float CORE_TONE = 0.3;
const float CORE_FLUID = 0.6;
const float CORE_WRAP = 0.3;

// Particles gathered in the ball between two hands are drawn this much dimmer, and
// dimmer still as it shrinks, like those of a hand.
const float ORB_DIM = 0.2;
// Share of the cloud's shadow that the ball shrugs off.
const float ORB_LIT = 0.6;

// Embers glimmer: each swells and fades at its own slow pace, by up to this share.
const float EMBER_GLIMMER = 0.55;
// They are also brighter and larger than the matter around them.
const float EMBER_LIGHT = 9.0;
const float EMBER_SIZE = 0.3;
// Right after a fist goes off, everything it held sits in one spot; matter within
// BLAST_CORE of it is dimmed to BLAST_DIM until the blast has spread it out.
const float BLAST_CORE = 0.55;
const float BLAST_DIM = 0.1;
// A fist collapsing before it goes off packs its light into a point; its particles
// are dimmed to this, so that it glares without burning the whole frame out.
const float IMPLODE_DIM = 0.035;

/**
 * Whether a hand stands between the eye and a particle, from 0 to 1, or, below 0, how
 * squarely the particle floats in front of the hand. `edge` is where that starts and stops,
 * in radii of the finger in the way.
 */
float handHides(int hand, vec3 place, vec2 edge) {
  int base = hand * HAND_JOINTS;
  float palm = uHandPalm[hand];
  vec3 sight = place - cameraPosition;
  float reach = length(sight);
  sight /= reach;
  vec3 center = uHandJoints[base + 9] - cameraPosition;
  if (length(center - sight * dot(center, sight)) > HAND_BOUND * palm) return 0.0;
  float hidden = 0.0;
  float before = 0.0;
  for (int k = 0; k < HAND_BONES; k++) {
    // Closest approach of the line of sight to the bone.
    vec3 a = uHandJoints[base + HAND_BONE_ENDS[k].x] - cameraPosition;
    vec3 bone = uHandJoints[base + HAND_BONE_ENDS[k].y] - cameraPosition - a;
    vec3 across = bone - sight * dot(bone, sight);
    vec3 start = a - sight * dot(a, sight);
    float t = clamp(-dot(start, across) / max(dot(across, across), 1e-8), 0.0, 1.0);
    float radius = HAND_BONE_RADII[k] * palm;
    float over = 1.0 - smoothstep(edge.x * radius, edge.y * radius, length(start + across * t));
    before = max(before, over);
    float behind = smoothstep(0.4 * radius, 1.4 * radius, reach - dot(a + bone * t, sight));
    hidden = max(hidden, over * behind);
  }
  return hidden > 0.01 ? hidden : -before;
}

void main() {
  // The position attribute is repurposed: xy addresses this particle's texel in the
  // state textures and z carries a per-particle random seed.
  vec4 state = texture2D(uPositions, position.xy);
  vec4 motion = texture2D(uVelocities, position.xy);
  float seed = position.z;

  vec4 viewPosition = modelViewMatrix * vec4(state.xyz, 1.0);
  gl_Position = projectionMatrix * viewPosition;

  vec2 cell = floor(position.xy * uStateSize);
  float hold;
  int hand = sculptHand(cell, uForceDrive, hold);

  vSkin = hold;
  // A settled particle moves with the hand; neither its streak nor its color follows
  // that motion, so the hand keeps its detail and its brightness while it moves.
  vec3 drift = motion.xyz * (1.0 - 0.9 * hold);
  vec3 viewVelocity = mat3(modelViewMatrix) * drift;
  float planarSpeed = length(viewVelocity.xy);
  vAxis = planarSpeed > 1e-4 ? viewVelocity.xy / planarSpeed : vec2(1.0, 0.0);
  float strand = 0.0;
  for (int i = 0; i < FORCE_COUNT; i++) {
    float reach = distance(state.xyz, uHandJoints[i * HAND_JOINTS + 9]) / uHandPalm[i];
    strand = max(strand, uForceDrive[i].w * (1.0 - hold) * (1.0 - smoothstep(STRAND_NEAR, STRAND_FAR, reach)));
  }
  vStretch = 1.0 + min(planarSpeed * mix(STRETCH_GAIN, STRAND_GAIN, strand), MAX_STRETCH - 1.0);

  // projectionMatrix[1][1] = cot(fov / 2), so this is the on-screen height in pixels
  // of one world unit at the particle's depth.
  float pixelsPerUnit = projectionMatrix[1][1] * uResolution.y * 0.5 / max(-viewPosition.z, 0.1);
  float ember = emberGlow(cell, state.w, uEmbers) * (1.0 - hold);
  float diameter = uParticleSize * mix(0.6, 1.4, seed) * pixelsPerUnit * (1.0 + EMBER_SIZE * ember) * mix(1.0, SKIN_GRAIN, hold);

  // Thin-lens depth of field: the circle of confusion grows linearly with distance
  // from the focal plane. Out-of-focus particles become wider, dimmer discs.
  float confusion = abs(-viewPosition.z - uFocusDistance) * uAperture * pixelsPerUnit;
  float blurred = min(diameter + confusion, diameter * MAX_BOKEH_GROWTH + MIN_POINT_SIZE);
  vDefocus = clamp(confusion / max(blurred, 1e-3), 0.0, 1.0);
  float size = max(blurred, MIN_POINT_SIZE);
  gl_PointSize = size * vStretch;

  float speed = min(length(drift), mix(100.0, 0.3, hold));
  float heat = 1.0 - exp(-state.w * 0.45);
  vTone = clamp(0.05 + 0.5 * min(speed / 1.2, 1.0) + 0.5 * heat + 0.1 * (seed - 0.5), 0.0, 1.0);

  float shimmer = 0.8 + 0.2 * sin(TAU * (motion.w + seed));
  shimmer *= 1.0 + EMBER_GLIMMER * ember * sin(uTime * mix(2.0, 5.0, seed) + TAU * fract(seed * 61.0));
  vIntensity = (1.1 + 1.6 * heat * heat) * shimmer * (1.0 + EMBER_LIGHT * ember);

  // Sprites below MIN_POINT_SIZE are clamped up, defocus widens them and stretching
  // spreads them over a streak. Scaling opacity by the area ratios keeps emitted light
  // constant.
  vOpacity = (diameter * diameter) / (size * size) / vStretch * uDensityGain * uExposure;

  // The cloud's own shadow on this particle, and the glow of the nearest core.
  float shade = exp(-opticalDepth(state.xyz, mix(CLOUD_BIAS, SKIN_BIAS, hold)));
  float lit = mix(SHADOW_FLOOR, 1.0, shade) * SHADOW_GAIN;
  lit = mix(1.0, lit, uShadowStrength);
  float veil = exp(-uBody * veilDepth(state.xyz, gl_Position, mix(CLOUD_BIAS, SKIN_BIAS, hold)));
  // What the ball between two hands holds is light of its own: the ball's shadow on
  // itself barely darkens it, and a hand in front of it does not hide it.
  float balled = hand < 0 && orbRecruit(cell) ? uOrb.w : 0.0;
  lit = mix(lit, 1.0, ORB_LIT * balled);
  // Matter in the light is also a shade warmer than matter in shadow.
  vTone = clamp(vTone + SHADOW_TONE * (shade - 0.5) * uShadowStrength * (1.0 - hold), 0.0, 1.0);
  float glow = 0.0;
  for (int i = 0; i < FORCE_COUNT; i++) {
    vec3 toCore = uCore[i].xyz - state.xyz;
    glow += uCore[i].w / (1.0 + dot(toCore, toCore) / (CORE_RADIUS * CORE_RADIUS));
  }
  vOpacity *= mix(lit * (1.0 + CORE_FLUID * glow), 1.0, hold);
  float seen = mix(VEIL_FLOOR, 1.0, veil) * (1.0 + VEIL_GAIN * uBody);
  vOpacity *= mix(1.0, mix(seen, pow(veil, VEIL_HAND), hold), uShadowStrength * (1.0 - max(ORB_LIT * balled, ember)));
  vTone = clamp(vTone - VEIL_TONE * (1.0 - veil) * uShadowStrength * (1.0 - hold), 0.0, 1.0);

  // The ball between two hands packs its particles tighter the harder it is squeezed.
  if (balled > 0.0) {
    vec3 fromOrb = state.xyz - uOrb.xyz;
    float inside = exp(-dot(fromOrb, fromOrb) / (0.6 * ORB_REST * ORB_REST));
    float size = min(uOrbAxis.w, uOrbMotion.w) / ORB_REST;
    vOpacity *= mix(1.0, ORB_DIM * clamp(size * size, 0.08, 1.0), balled * inside);
  }

  // Particles settled on a sculpted hand are packed densely; dim them to match.
  if (hand >= 0) {
    SkinSpot spot = sculptSpot(cell, uHandFlow[hand].x);
    vec3 worldNormal = skinNormal(hand, spot);
    vec3 normal = mat3(viewMatrix) * worldNormal;
    float facing = dot(normal, normalize(-viewPosition.xyz));
    // The thin fluid around a hand barely dims its skin: the hand is the subject.
    float key = max((dot(worldNormal, uLightZ) + SKIN_WRAP) / (1.0 + SKIN_WRAP), 0.0) * mix(1.0, min(lit, 1.0), SKIN_SHADOW);
    float rim = pow(1.0 - abs(facing), SKIN_RIM_POWER);
    float light = (SKIN_AMBIENT + SKIN_DIFFUSE * key + SKIN_RIM * rim) * mix(SKIN_BACK, 1.0, smoothstep(-0.2, 0.15, facing));
    float shown = mix(SKIN_EDGE, SKIN_FACE, clamp(facing, 0.0, 1.0));
    // The core lights the skin turned toward it, from whichever side.
    vec3 toCore = uCore[hand].xyz - state.xyz;
    float reach = length(toCore);
    float lambert = max((dot(worldNormal, toCore / max(reach, 1e-4)) + CORE_WRAP) / (1.0 + CORE_WRAP), 0.0);
    float cored = uCore[hand].w * lambert / (1.0 + reach * reach / (CORE_RADIUS * CORE_RADIUS));
    // How far the hand is closed, by how near the middle fingertip is to the wrist.
    int base = hand * HAND_JOINTS;
    float closed = 1.0 - smoothstep(CLOSED_REACH.x, CLOSED_REACH.y, distance(uHandJoints[base + 12], uHandJoints[base]) / uHandPalm[hand]);
    closed = max(closed, uForceCharge[hand].x);
    light += CORE_SKIN * (1.0 - 0.8 * closed) * cored;
    vTone = clamp(vTone + CORE_TONE * min(cored * 2.0, 1.0) * hold, 0.0, 1.0);
    // Skin drawn tight over a bent knuckle has few particles, and creased skin many.
    light *= shown * clamp(skinStretch(hand, spot, uHandPalm[hand]), 0.25, SKIN_MOST_STRETCH);
    light *= sculptFilm(cell) ? FILM_LIGHT * spot.presence : SKIN_LIGHT;
    // What a finger covers does not show through it, so a fist reads as one.
    light *= 1.0 - SKIN_HIDDEN * max(handHides(hand, state.xyz, SKIN_COVER), 0.0);
    vec3 wrist = uHandJoints[hand * HAND_JOINTS];
    vec3 palm = uHandJoints[hand * HAND_JOINTS + 9] - wrist;
    light *= smoothstep(CUFF_FROM, CUFF_TO, dot(state.xyz - wrist, palm) / max(dot(palm, palm), 1e-8));
    float dim = mix(mix(SCULPT_DIM, CHARGE_DIM, closed), IMPLODE_DIM, uForceCharge[hand].w);
    vOpacity *= mix(1.0, dim * mix(light, 1.0, uForceCharge[hand].w), hold);
  }
  for (int i = 0; i < FORCE_COUNT; i++) {
    vec3 fromBlast = state.xyz - uForcePosition[i];
    float core = uForceCharge[i].z * uForceDrive[i].y * exp(-dot(fromBlast, fromBlast) / (BLAST_CORE * BLAST_CORE));
    vOpacity *= mix(1.0, BLAST_DIM, min(core * 2.0, 1.0));
    float shown = uForceDrive[i].w * (1.0 - hold) * (1.0 - balled);
    if (shown > 0.0) {
      float hides = handHides(i, state.xyz, HAND_CONTACT);
      vOpacity *= 1.0 + shown * (hides > 0.0 ? -HAND_SHADOW * hides : -FRONT_LIGHT * hides);
    }
  }
}
