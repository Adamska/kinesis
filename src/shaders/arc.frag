uniform vec3 uColor;
uniform float uStrength;
uniform float uTime;

varying float vSide;
varying float vAlong;
varying float vArc;

const float PI = 3.141592653589793;

void main() {
  // A white-hot thread inside a soft sheath.
  float thread = exp(-vSide * vSide * 60.0);
  float sheath = exp(-vSide * vSide * 5.0);
  // Pulses of light travel along the arc, from the fingertip into the ball.
  float pulse = 0.6 + 0.4 * sin(vAlong * 22.0 - uTime * 11.0 + vArc * 1.9);
  // It leaves the fingertip at full strength and melts into the ball.
  float taper = smoothstep(0.0, 0.06, vAlong) * pow(1.0 - vAlong, 0.6);
  float glow = (2.4 * thread + 0.25 * sheath) * pulse * taper * uStrength;
  gl_FragColor = vec4(mix(uColor, vec3(1.0), thread * 0.7) * glow, 1.0);
}
