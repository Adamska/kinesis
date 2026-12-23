uniform sampler2D uFluid;
// The fluid carried one step along by itself (see fluidCarry.frag).
uniform sampler2D uCarried;
uniform sampler2D uCurl;
uniform float uDelta;
uniform vec3 uForcePosition[FORCE_COUNT];
uniform vec3 uForceVelocity[FORCE_COUNT];
uniform vec3 uForceAxis[FORCE_COUNT];
// x = pinch strength, w = sculpt progress (see velocity.frag).
uniform vec4 uForceDrive[FORCE_COUNT];
// Velocities of the posed joints, laid out like uHandJoints (see handVolume.glsl).
uniform vec3 uHandJointVelocities[FORCE_COUNT * HAND_JOINTS];

const float MAX_SPEED = 7.0;
// What is stirred up dies down at this rate per second.
const float CALM_RATE = 0.15;
// The grid smooths small eddies away; this gives them their spin back.
const float SWIRL = 2.0;
// The pressure cannot see motion that flips from one cell to the next, so nothing would
// stop it from building up. It is evened out at this rate per second, which hardly
// touches an eddy a few cells wide.
const float EVEN_RATE = 4.0;
// A hand is solid: it drags the fluid it touches along at its own speed. Its skin is
// softened over SOLID_EDGE so that a thin finger is felt between two cells.
const float SOLID_RATE = 45.0;
const float SOLID_EDGE = 0.06;
// Seen from the front, a hand moving sideways would cut the fluid with its edge, like a
// blade, and move next to nothing. It therefore counts as this much deeper than it is, so
// that it sweeps up what is in front of it and behind it too.
const float SWEEP_DEPTH = 5.0;
// It also takes along the fluid around it, less and less with distance.
const float WAKE_RADIUS = 0.5;
const float WAKE_RATE = 7.0;
// A hand of light that holds still lets the fluid run down over it.
const float POUR = 0.85;
const float POUR_RADIUS = 1.3;
// A point without a hand, such as the pointer, stirs a round blob.
const float STIR_RADIUS = 0.36;
const float STIR_RATE = 16.0;
const float WELL_RADIUS = 0.6;
const float WELL_SPEED = 1.6;
const float WELL_RATE = 4.0;
const float ORB_STIR_RATE = 14.0;

/**
 * MacCormack advection, after Selle et al.: carrying the fluid blurs it a little at every
 * step, which soon wears small eddies out. Carrying the result back again shows by how
 * much, and half of that is put back. Held within the values the fluid came from, so the
 * correction never makes up motion that was not there.
 */
vec3 carriedHere(ivec3 cell, vec3 place) {
  vec3 here = fluidAt(uFluid, cell).xyz;
  vec3 carried = fluidAt(uCarried, cell).xyz;
  vec3 back = fluidSample(uCarried, place + here * uDelta).xyz;
  ivec3 corner = ivec3(floor((place - here * uDelta + FLUID_HALF) / FLUID_CELL - 0.5));
  vec3 least = vec3(1e3);
  vec3 most = vec3(-1e3);
  for (int k = 0; k < 8; k++) {
    vec3 around = fluidAt(uFluid, corner + ivec3(k & 1, (k >> 1) & 1, k >> 2)).xyz;
    least = min(least, around);
    most = max(most, around);
  }
  carried = clamp(carried + 0.5 * (here - back), least, most);
  vec3 around = fluidAt(uCarried, cell + ivec3(1, 0, 0)).xyz + fluidAt(uCarried, cell - ivec3(1, 0, 0)).xyz
    + fluidAt(uCarried, cell + ivec3(0, 1, 0)).xyz + fluidAt(uCarried, cell - ivec3(0, 1, 0)).xyz
    + fluidAt(uCarried, cell + ivec3(0, 0, 1)).xyz + fluidAt(uCarried, cell - ivec3(0, 0, 1)).xyz;
  return mix(carried, around / 6.0, 1.0 - exp(-uDelta * EVEN_RATE));
}

void main() {
  ivec3 cell = fluidCell(gl_FragCoord.xy);
  vec3 place = fluidPlace(cell);

  vec3 velocity = carriedHere(cell, place) * exp(-uDelta * CALM_RATE);

  // Vorticity confinement, after Steinhoff and Fedkiw.
  vec3 curl = fluidAt(uCurl, cell).xyz;
  vec3 slope = vec3(
    fluidAt(uCurl, cell + ivec3(1, 0, 0)).w - fluidAt(uCurl, cell - ivec3(1, 0, 0)).w,
    fluidAt(uCurl, cell + ivec3(0, 1, 0)).w - fluidAt(uCurl, cell - ivec3(0, 1, 0)).w,
    fluidAt(uCurl, cell + ivec3(0, 0, 1)).w - fluidAt(uCurl, cell - ivec3(0, 0, 1)).w
  );
  velocity += cross(slope / (length(slope) + 0.05), curl) * SWIRL * FLUID_CELL * uDelta;

  for (int i = 0; i < FORCE_COUNT; i++) {
    vec3 offset = place - uForcePosition[i];
    float square = dot(offset, offset);
    float sculpt = uForceDrive[i].w;

    float speed = length(uForceVelocity[i]);
    float stir = (1.0 - sculpt) * smoothstep(0.03, 0.4, speed) * exp(-square / (STIR_RADIUS * STIR_RADIUS));
    velocity = mix(velocity, uForceVelocity[i], stir * (1.0 - exp(-uDelta * STIR_RATE)));

    // A pinch winds the fluid up around its axis, and it keeps turning once let go.
    float well = uForceDrive[i].x * exp(-square / (WELL_RADIUS * WELL_RADIUS));
    vec3 orbit = cross(uForceAxis[i], offset / (length(offset) + 0.15)) * WELL_SPEED;
    velocity = mix(velocity, orbit, well * (1.0 - exp(-uDelta * WELL_RATE)));

    if (sculpt <= 0.0) continue;
    int base = i * HAND_JOINTS;
    float palm = uHandPalm[i];
    vec3 outward = place - uHandJoints[base + 9];
    float reach = length(outward) / palm;
    velocity += pourCourse(i) * POUR * sculpt * exp(-reach * reach / (POUR_RADIUS * POUR_RADIUS)) * uDelta;
    if (reach > HAND_BOUND + SOLID_EDGE / palm) continue;
    float wake = sculpt * smoothstep(0.1, 0.8, length(uHandJointVelocities[base + 9]))
      * exp(-dot(outward, outward) / (WAKE_RADIUS * WAKE_RADIUS));
    velocity = mix(velocity, uHandJointVelocities[base + 9], wake * (1.0 - exp(-uDelta * WAKE_RATE)));
    vec3 squash = vec3(1.0, 1.0, 1.0 / SWEEP_DEPTH);
    float cover = 0.0;
    float total = 0.0;
    vec3 carried = vec3(0.0);
    for (int k = 0; k < HAND_BONES; k++) {
      ivec2 ends = base + HAND_BONE_ENDS[k];
      vec3 a = uHandJoints[ends.x];
      vec3 bone = (uHandJoints[ends.y] - a) * squash;
      vec3 from = (place - a) * squash;
      float t = clamp(dot(from, bone) / max(dot(bone, bone), 1e-8), 0.0, 1.0);
      float gap = length(from - bone * t) - HAND_BONE_RADII[k] * palm;
      float share = 1.0 - smoothstep(-0.5 * SOLID_EDGE, SOLID_EDGE, gap);
      cover = max(cover, share);
      carried += share * mix(uHandJointVelocities[ends.x], uHandJointVelocities[ends.y], t);
      total += share;
    }
    if (total > 0.0) velocity = mix(velocity, carried / total, cover * sculpt * (1.0 - exp(-uDelta * SOLID_RATE)));
  }

  // The ball between two hands pushes the fluid aside when it is thrown.
  vec3 fromOrb = place - uOrb.xyz;
  float ball = uOrb.w * smoothstep(0.3, 1.0, length(uOrbMotion.xyz)) * exp(-dot(fromOrb, fromOrb) / (ORB_REST * ORB_REST));
  velocity = mix(velocity, uOrbMotion.xyz, ball * (1.0 - exp(-uDelta * ORB_STIR_RATE)));

  // Still water at the edge of the box.
  vec3 edge = abs(place) / FLUID_HALF;
  velocity *= 1.0 - smoothstep(0.62, 1.0, max(edge.x, max(edge.y, edge.z)));
  velocity *= min(1.0, MAX_SPEED / max(length(velocity), 1e-4));
  gl_FragColor = vec4(velocity, 1.0);
}
