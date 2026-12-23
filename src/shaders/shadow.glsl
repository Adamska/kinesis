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

// The same is done once more along the lines of sight, so that matter hides what is behind
// it. x = distance from the eye to the front of the cloud, y = depth of the cloud.
uniform vec2 uSight;

/** Depth into the cloud from the eye, from 0 at its front to 1 at its back. */
float sightDepth(vec3 place) {
  return (-(viewMatrix * vec4(place, 1.0)).z - uSight.x) / uSight.y;
}

#ifdef SHADOW_RECEIVER
uniform sampler2D uShadowLow;
uniform sampler2D uShadowHigh;
uniform sampler2D uVeilLow;
uniform sampler2D uVeilHigh;

// Lanczos factors that damp the ringing of the truncated series.
const vec3 SHADOW_DAMPING = vec3(0.9, 0.637, 0.3);

/** Integral of a stored series from its start to `depth`, in [0, 1]. */
float seriesDepth(vec4 low, vec4 high, float depth) {
  float turn = SHADOW_TAU * depth;
  float total = low.x * depth;
  total += SHADOW_DAMPING.x * (low.y * sin(turn) + low.z * (1.0 - cos(turn))) / SHADOW_TAU * 2.0;
  total += SHADOW_DAMPING.y * (low.w * sin(2.0 * turn) + high.x * (1.0 - cos(2.0 * turn))) / SHADOW_TAU;
  total += SHADOW_DAMPING.z * (high.y * sin(3.0 * turn) + high.z * (1.0 - cos(3.0 * turn))) / (1.5 * SHADOW_TAU);
  return max(total, 0.0);
}

/** Optical depth between the eye and `place`, which is at `clip` on screen. */
float veilDepth(vec3 place, vec4 clip, float bias) {
  vec2 uv = clamp(clip.xy / clip.w * 0.5 + 0.5, 0.0, 1.0);
  float depth = clamp(sightDepth(place) - bias / uSight.y, 0.0, 1.0);
  return seriesDepth(texture2D(uVeilLow, uv), texture2D(uVeilHigh, uv), depth);
}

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
  return seriesDepth(texture2D(uShadowLow, uv), texture2D(uShadowHigh, uv), depth);
}
#endif
