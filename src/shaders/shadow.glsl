// Volumetric shadows by Fourier opacity mapping (Jansen and Bavoil, 2010). The matter
// along each ray of a directional light is stored as the first Fourier coefficients of
// its density over depth, which add up under plain additive blending. The optical depth
// in front of any point is then the integral of that series: smooth in depth, with no
// layers to pop between.

// Axes of the light's view in world space: z points from the scene toward the light.
uniform vec3 uLightX;
uniform vec3 uLightY;
uniform vec3 uLightZ;
// Half the side of the cube around the origin that the light's view covers.
uniform float uShadowExtent;

const float SHADOW_TAU = 6.283185307179586;

/** xy in [-1, 1] across the light's view, z = depth from 0 (nearest the light) to 1. */
vec3 lightSpace(vec3 place) {
  vec3 lit = vec3(dot(place, uLightX), dot(place, uLightY), dot(place, uLightZ)) / uShadowExtent;
  return vec3(lit.xy, 0.5 - 0.5 * lit.z);
}

#ifdef SHADOW_RECEIVER
uniform sampler2D uShadowLow;
uniform sampler2D uShadowHigh;

// Lanczos factors that damp the ringing of the truncated series.
const vec3 SHADOW_DAMPING = vec3(0.9, 0.637, 0.3);

/**
 * Optical depth between the light and `place`. `bias` moves the point toward the light,
 * in world units: a truncated series smears a thin, dense sheet such as a hand over
 * about a quarter of the depth range, and without it the sheet would shadow itself.
 */
float opticalDepth(vec3 place, float bias) {
  vec3 lit = lightSpace(place);
  vec2 uv = lit.xy * 0.5 + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 0.0;
  float depth = clamp(lit.z - 0.5 * bias / uShadowExtent, 0.0, 1.0);
  vec4 low = texture2D(uShadowLow, uv);
  vec4 high = texture2D(uShadowHigh, uv);
  float turn = SHADOW_TAU * depth;
  float total = low.x * depth;
  total += SHADOW_DAMPING.x * (low.y * sin(turn) + low.z * (1.0 - cos(turn))) / (0.5 * SHADOW_TAU);
  total += SHADOW_DAMPING.y * (low.w * sin(2.0 * turn) + high.x * (1.0 - cos(2.0 * turn))) / SHADOW_TAU;
  total += SHADOW_DAMPING.z * (high.y * sin(3.0 * turn) + high.z * (1.0 - cos(3.0 * turn))) / (1.5 * SHADOW_TAU);
  return max(total, 0.0);
}
#endif
