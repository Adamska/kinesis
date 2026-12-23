uniform sampler2D uPressure;

/** One Jacobi iteration of the pressure that keeps the fluid from piling up. */
void main() {
  ivec3 cell = fluidCell(gl_FragCoord.xy);
  float around =
    fluidAt(uPressure, cell + ivec3(1, 0, 0)).x + fluidAt(uPressure, cell - ivec3(1, 0, 0)).x +
    fluidAt(uPressure, cell + ivec3(0, 1, 0)).x + fluidAt(uPressure, cell - ivec3(0, 1, 0)).x +
    fluidAt(uPressure, cell + ivec3(0, 0, 1)).x + fluidAt(uPressure, cell - ivec3(0, 0, 1)).x;
  float divergence = fluidAt(uPressure, cell).y;
  gl_FragColor = vec4((around - divergence) / 6.0, divergence, 0.0, 1.0);
}
