// A ball of fluid held between two sculpted hands (see orb.ts).

// xyz = center, w = how firmly it holds its particles, from 0 to 1.
uniform vec4 uOrb;
// xyz = unit axis from one palm to the other, w = half the ball's length along it.
uniform vec4 uOrbAxis;
// xyz = velocity of the ball, w = its radius across the axis.
uniform vec4 uOrbMotion;
// Burst of a ball coming apart, decaying from 1 to 0.
uniform float uOrbBurst;
// x = angle the ball has turned about its axis so far, y = how fast it turns.
uniform vec2 uOrbTurn;

// Share of all particles the ball draws on; only those that are free join it.
const float ORB_SHARE = 0.3;
// Radius the ball has at rest; smaller than this it is compressed, and glows for it.
const float ORB_REST = 0.42;

bool orbRecruit(vec2 cell) {
  return sculptHash(cell, 24u) < ORB_SHARE;
}

/** How far out in the ball the particle's place is, from 0 at its center to 1. */
float orbShell(vec2 cell) {
  // Slightly denser toward the center than a uniform ball, so it has a bright heart.
  return pow(sculptHash(cell, 27u), 0.45);
}

/** How fast the particle's place turns about the axis: the heart of the ball swirls faster. */
float orbSwirl(vec2 cell) {
  return mix(1.6, 0.55, orbShell(cell));
}

/**
 * The particle's own place inside the ball: a point of the unit ball that turns about
 * the axis, stretched to the ball's shape.
 */
vec3 orbHome(vec2 cell) {
  float height = 2.0 * sculptHash(cell, 25u) - 1.0;
  float turn = 6.283185307179586 * sculptHash(cell, 26u) + uOrbTurn.x * orbSwirl(cell);
  vec3 way = vec3(sqrt(1.0 - height * height) * vec2(cos(turn), sin(turn)), height);
  vec3 unit = way * orbShell(cell);
  vec3 axis = uOrbAxis.xyz;
  vec3 side = normalize(cross(axis, abs(axis.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 up = cross(axis, side);
  return uOrb.xyz + axis * unit.z * uOrbAxis.w + (side * unit.x + up * unit.y) * uOrbMotion.w;
}

/** How compressed the ball is, from 0 at rest to 1 squeezed to its smallest. */
float orbPressure() {
  return clamp(1.0 - min(uOrbAxis.w, uOrbMotion.w) / ORB_REST, 0.0, 1.0);
}
