uniform sampler2D uFluid;
uniform float uDelta;

/** First half of the fluid carrying its own motion along (see fluidStir.frag). */
void main() {
  ivec3 cell = fluidCell(gl_FragCoord.xy);
  vec3 here = fluidAt(uFluid, cell).xyz;
  gl_FragColor = vec4(fluidSample(uFluid, fluidPlace(cell) - here * uDelta).xyz, 1.0);
}
