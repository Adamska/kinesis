// The fluid's velocity lives on a cube of FLUID_SIZE cells a side around the cloud, laid
// out in a 2D texture as FLUID_COLUMNS tiles across, one tile per slice in depth.
const float FLUID_CELL = 2.0 * FLUID_HALF / float(FLUID_SIZE);

/** Cell whose texel is being drawn. */
ivec3 fluidCell(vec2 fragment) {
  ivec2 texel = ivec2(fragment);
  ivec2 tile = texel / FLUID_SIZE;
  return ivec3(texel - tile * FLUID_SIZE, tile.y * FLUID_COLUMNS + tile.x);
}

vec3 fluidPlace(ivec3 cell) {
  return (vec3(cell) + 0.5) * FLUID_CELL - FLUID_HALF;
}

/** Value of a cell; past an edge, that of the cell at the edge. */
vec4 fluidAt(sampler2D field, ivec3 cell) {
  cell = clamp(cell, ivec3(0), ivec3(FLUID_SIZE - 1));
  return texelFetch(field, ivec2(cell.z % FLUID_COLUMNS, cell.z / FLUID_COLUMNS) * FLUID_SIZE + cell.xy, 0);
}

/** Trilinear value at a world position: bilinear in two slices, then between them. */
vec4 fluidSample(sampler2D field, vec3 place) {
  vec3 at = clamp((place + FLUID_HALF) / FLUID_CELL, vec3(0.5), vec3(float(FLUID_SIZE) - 0.5));
  float depth = at.z - 0.5;
  int near = int(depth);
  int far = min(near + 1, FLUID_SIZE - 1);
  vec2 scale = 1.0 / vec2(textureSize(field, 0));
  vec2 nearTile = vec2(near % FLUID_COLUMNS, near / FLUID_COLUMNS) * float(FLUID_SIZE);
  vec2 farTile = vec2(far % FLUID_COLUMNS, far / FLUID_COLUMNS) * float(FLUID_SIZE);
  return mix(
    texture2D(field, (nearTile + at.xy) * scale),
    texture2D(field, (farTile + at.xy) * scale),
    depth - float(near)
  );
}
