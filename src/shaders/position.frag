uniform sampler2D uPosition;
uniform sampler2D uVelocity;
uniform float uDelta;
uniform vec3 uForcePosition[FORCE_COUNT];
// x = pinch strength, y = shockwave impulse, w = sculpt progress.
uniform vec4 uForceDrive[FORCE_COUNT];
// x = overload charge, y = its heartbeat (see velocity.frag).
uniform vec4 uForceCharge[FORCE_COUNT];
// Embers of the last explosion, from 1 down to 0 as they die out.
uniform float uEmbers;

varying vec2 vUv;

const float ESCAPE_RADIUS = 6.0;
const float FIELD_RADIUS = 0.7;
const float ENERGY_CEILING = 16.0;
// Particles settled on a sculpted hand glow, so the form stands out from the flow.
const float SCULPT_GLOW = 1.4;
const float SCULPT_CALM = 0.15;
// While the embers of an explosion last, what it heated cools this much more slowly.
const float EMBER_COOLING = 0.05;
const float EMBER_HEAT = 4.0;
const float ORB_GLOW = 0.9;
const float ORB_HEAT = 3.0;

void main() {
  vec4 state = texture2D(uPosition, vUv);
  vec4 motion = texture2D(uVelocity, vUv);
  vec3 velocity = motion.xyz;

  vec3 location = state.xyz + velocity * uDelta;
  location *= min(1.0, ESCAPE_RADIUS / max(length(location), 1e-4));

  // Settled particles ride along with a moving hand; their speed is not agitation, so
  // it barely lights them, and the hand does not flare as it is carried around.
  float hold;
  vec2 cell = floor(gl_FragCoord.xy);
  int hand = sculptHand(cell, uForceDrive, hold);
  // The blast heats the particles it will leave as embers well past the others.
  float kindled = emberOf(cell, 2.0, uEmbers);
  float agitation = 0.5 * dot(velocity, velocity) * (1.0 + EMBER_HEAT * kindled);
  float excitation = mix(agitation, min(agitation * SCULPT_CALM, SCULPT_CALM), hold);
  for (int i = 0; i < FORCE_COUNT; i++) {
    vec3 toParticle = location - uForcePosition[i];
    float proximity = exp(-dot(toParticle, toParticle) / (FIELD_RADIUS * FIELD_RADIUS));
    excitation += 2.0 * proximity * max(uForceDrive[i].x, uForceDrive[i].y);
  }

  excitation += SCULPT_GLOW * hold;
  // The ball between two hands glows, hotter the harder it is squeezed.
  if (orbRecruit(cell) && hand < 0) {
    vec3 fromOrb = location - uOrb.xyz;
    float inside = exp(-dot(fromOrb, fromOrb) / (0.6 * ORB_REST * ORB_REST));
    excitation += uOrb.w * inside * (ORB_GLOW + ORB_HEAT * orbPressure()) + 3.0 * uOrbBurst * inside;
  }
  // A charging fist heats up and throbs with its heartbeat.
  if (hand >= 0) {
    vec3 charge = uForceCharge[hand].xyz;
    excitation += CHARGE_GLOW * hold * charge.x * charge.x * (0.55 + 0.45 * charge.y);
  }

  // Energy charges fast and bleeds off slowly, so wakes stay luminous for a moment
  // after the force field has moved on.
  float rate = excitation > state.w ? 10.0 : 2.2 * mix(1.0, EMBER_COOLING, kindled * (1.0 - hold));
  float energy = mix(state.w, excitation, 1.0 - exp(-uDelta * rate));

  gl_FragColor = vec4(location, min(energy, ENERGY_CEILING));
}
