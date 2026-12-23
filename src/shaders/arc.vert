// One arc of light from a fingertip to the ball two hands hold: a ribbon along a curve
// from uFrom to uCenter that bows through uControl and wanders smoothly (see
// EnergyArcs.tsx).
uniform vec3 uFrom[ARC_COUNT];
uniform vec3 uControl[ARC_COUNT];
uniform vec3 uCenter;
uniform float uTime;
uniform float uWidth;
uniform vec2 uResolution;

attribute float aAlong;
attribute float aSide;
attribute float aArc;

varying float vSide;
varying float vAlong;
varying float vArc;

const float PI = 3.141592653589793;
// How far an arc strays from its curve, as a share of its length.
const float WANDER = 0.07;

/** A smooth wandering offset: sums of sines, so the arc writhes without ever jumping. */
vec3 wander(float t, float arc) {
  float a = arc * 2.39996;
  return vec3(
    sin(t * 7.0 + uTime * 2.3 + a) + 0.35 * sin(t * 17.0 - uTime * 3.7 + 2.0 * a),
    sin(t * 8.0 - uTime * 2.9 + 1.7 * a) + 0.35 * sin(t * 15.0 + uTime * 4.1 + a),
    sin(t * 6.0 + uTime * 1.9 + 3.1 * a) + 0.35 * sin(t * 19.0 - uTime * 3.1 + a)
  );
}

vec3 path(float t) {
  int arc = int(aArc + 0.5);
  vec3 from = uFrom[arc];
  vec3 control = uControl[arc];
  // A quadratic Bezier curve.
  vec3 place = mix(mix(from, control, t), mix(control, uCenter, t), t);
  return place + wander(t, aArc) * WANDER * distance(from, uCenter) * sin(PI * t);
}

void main() {
  vec4 here = projectionMatrix * viewMatrix * vec4(path(aAlong), 1.0);
  vec4 ahead = projectionMatrix * viewMatrix * vec4(path(aAlong + 0.02), 1.0);
  vec2 heading = (ahead.xy / ahead.w - here.xy / here.w) * uResolution;
  vec2 across = normalize(vec2(-heading.y, heading.x) + vec2(1e-6, 0.0));
  // Offset by a width in pixels, whatever the distance.
  here.xy += across * aSide * uWidth / uResolution * 2.0 * here.w;
  gl_Position = here;
  vSide = aSide;
  vAlong = aAlong;
  vArc = aArc;
}
