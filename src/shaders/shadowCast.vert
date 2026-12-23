// Draws every particle into the light's view as a set of Fourier coefficients of the
// matter along each light ray (see ShadowVolume.ts).
uniform sampler2D uPositions;
uniform float uStateSize;
uniform vec4 uForceDrive[FORCE_COUNT];
uniform float uWeight;
uniform float uPointSize;

varying vec4 vLow;
varying vec4 vHigh;

// A sculpted hand packs most of the cloud into a thin skin. At full weight it would be
// a wall to the light, so each of its particles casts this share of a free one's shadow.
const float HAND_CAST = 0.22;

void main() {
  vec4 state = texture2D(uPositions, position.xy);
  vec3 lit = lightSpace(state.xyz);
  gl_Position = vec4(lit.xy, 0.0, 1.0);
  gl_PointSize = uPointSize;

  float hold;
  sculptHand(floor(position.xy * uStateSize), uForceDrive, hold);
  float weight = uWeight * mix(1.0, HAND_CAST, hold);

  float turn = SHADOW_TAU * clamp(lit.z, 0.0, 1.0);
  vLow = weight * vec4(1.0, cos(turn), sin(turn), cos(2.0 * turn));
  vHigh = weight * vec4(sin(2.0 * turn), cos(3.0 * turn), sin(3.0 * turn), 0.0);
}
