uniform sampler2D uFluid;
uniform sampler2D uPressure;

// The last frame's pressure is a good first guess of this one's.
const float WARM_START = 0.85;

/** x = first guess of the pressure, y = how much each cell gains or loses. */
void main() {
  ivec3 cell = fluidCell(gl_FragCoord.xy);
  float divergence = 0.5 * (
    fluidAt(uFluid, cell + ivec3(1, 0, 0)).x - fluidAt(uFluid, cell - ivec3(1, 0, 0)).x +
    fluidAt(uFluid, cell + ivec3(0, 1, 0)).y - fluidAt(uFluid, cell - ivec3(0, 1, 0)).y +
    fluidAt(uFluid, cell + ivec3(0, 0, 1)).z - fluidAt(uFluid, cell - ivec3(0, 0, 1)).z
  );
  gl_FragColor = vec4(fluidAt(uPressure, cell).x * WARM_START, divergence, 0.0, 1.0);
}
