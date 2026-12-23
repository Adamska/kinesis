varying vec4 vLow;
varying vec4 vHigh;

layout(location = 0) out highp vec4 outLow;
layout(location = 1) out highp vec4 outHigh;

void main() {
  vec2 point = gl_PointCoord * 2.0 - 1.0;
  float falloff = 1.0 - smoothstep(0.2, 1.0, dot(point, point));
  outLow = vLow * falloff;
  outHigh = vHigh * falloff;
}
