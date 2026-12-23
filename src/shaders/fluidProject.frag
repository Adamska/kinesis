uniform sampler2D uFluid;
uniform sampler2D uPressure;

/** Lets the pressure push the fluid from where it would pile up to where it is missing. */
void main() {
  ivec3 cell = fluidCell(gl_FragCoord.xy);
  vec3 push = 0.5 * vec3(
    fluidAt(uPressure, cell + ivec3(1, 0, 0)).x - fluidAt(uPressure, cell - ivec3(1, 0, 0)).x,
    fluidAt(uPressure, cell + ivec3(0, 1, 0)).x - fluidAt(uPressure, cell - ivec3(0, 1, 0)).x,
    fluidAt(uPressure, cell + ivec3(0, 0, 1)).x - fluidAt(uPressure, cell - ivec3(0, 0, 1)).x
  );
  gl_FragColor = vec4(fluidAt(uFluid, cell).xyz - push, 1.0);
}
