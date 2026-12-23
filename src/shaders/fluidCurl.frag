uniform sampler2D uFluid;

/** Rotation of the fluid in each cell: xyz = curl, w = its magnitude. */
void main() {
  ivec3 cell = fluidCell(gl_FragCoord.xy);
  vec3 x = (fluidAt(uFluid, cell + ivec3(1, 0, 0)) - fluidAt(uFluid, cell - ivec3(1, 0, 0))).xyz;
  vec3 y = (fluidAt(uFluid, cell + ivec3(0, 1, 0)) - fluidAt(uFluid, cell - ivec3(0, 1, 0))).xyz;
  vec3 z = (fluidAt(uFluid, cell + ivec3(0, 0, 1)) - fluidAt(uFluid, cell - ivec3(0, 0, 1))).xyz;
  vec3 curl = vec3(y.z - z.y, z.x - x.z, x.y - y.x) * 0.5 / FLUID_CELL;
  gl_FragColor = vec4(curl, length(curl));
}
