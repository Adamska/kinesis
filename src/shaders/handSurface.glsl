// Posed hand model (see handShape.ts): skinned vertex positions, uHandRows rows per
// force point, and a table of area-weighted triangles as three vertex indices each.
uniform sampler2D uHandVertices;
uniform sampler2D uHandSamples;
uniform float uHandRows;
// Streams that run over the skin from the fingertips to the wrist (see handStreams.ts).
uniform sampler2D uHandStreams;
// How far each hand's liquid has run along its streams, in stream points: now, and one
// simulation step ago.
uniform vec2 uHandFlow[FORCE_COUNT];
// 1 for a hand posed from the right-hand model, -1 for the mirrored left one, whose
// triangles wind the other way, so their normals must be flipped to point outward.
uniform float uHandSide[FORCE_COUNT];

// Share of a hand's particles that run over it as a film of liquid; the others stay
// put and form the skin beneath.
const float FILM_SHARE = 0.4;
// The film swells in this many gentle waves along each stream, denser at their front.
const float FILM_BEADS = 2.0;
// Height of the film above the skin and width of a stream, in world units.
const float FILM_LIFT = 0.028;
const float FILM_WIDTH = 0.022;
// Share of a stream over which its particles fade in and out at either end.
const float FILM_FADE = 0.16;

/** A place on the skin: a point of one triangle, blended toward a point of another. */
struct SkinSpot {
  ivec3 from;
  ivec3 to;
  vec2 fromEdge;
  vec2 toEdge;
  float blend;
  // How visible a particle is there, from 0 to 1.
  float presence;
  // Twice the area of its triangle at rest, in squared palm lengths; 0 if not known.
  float area;
};

/** Texel of a vertex of the hand model in the skinned vertex textures. */
ivec2 handTexel(int hand, int vertex) {
  return ivec2(vertex % HAND_VERTEX_WIDTH, hand * int(uHandRows + 0.5) + vertex / HAND_VERTEX_WIDTH);
}

bool sculptFilm(vec2 cell) {
  return sculptHash(cell, 7u) < FILM_SHARE;
}

/**
 * The particle's own spot on the skin. Skin particles keep one fixed point of an
 * area-weighted triangle. Film particles run along a stream by `flow` points. The spot
 * depends only on the particle and the flow, so every pass agrees on it.
 */
SkinSpot sculptSpot(vec2 cell, float flow) {
  SkinSpot spot;
  if (!sculptFilm(cell)) {
    int pick = int(sculptHash(cell, 3u) * float(HAND_SAMPLE_SIZE * HAND_SAMPLE_SIZE));
    vec4 triangle = texelFetch(uHandSamples, ivec2(pick % HAND_SAMPLE_SIZE, pick / HAND_SAMPLE_SIZE), 0);
    spot.from = ivec3(triangle.xyz + 0.5);
    spot.area = triangle.w;
    spot.fromEdge = vec2(sculptHash(cell, 4u), sculptHash(cell, 5u));
    if (spot.fromEdge.x + spot.fromEdge.y > 1.0) spot.fromEdge = 1.0 - spot.fromEdge;
    spot.to = spot.from;
    spot.toEdge = spot.fromEdge;
    spot.blend = 0.0;
    spot.presence = 1.0;
    return spot;
  }

  spot.area = 0.0;
  int stream = min(int(sculptHash(cell, 8u) * float(HAND_STREAMS)), HAND_STREAMS - 1);
  float reach = texelFetch(uHandStreams, ivec2(0, stream), 0).w - 1.0;
  // Streams run at their own pace, offset from one another, and like any liquid on a
  // surface the top of the film outruns its bottom (hash 6 is a particle's height in it).
  float pace = mix(0.8, 1.2, sculptHash(vec2(float(stream), 0.0), 9u)) * mix(0.7, 1.4, sculptHash(cell, 6u));
  float tail = sculptHash(cell, 10u);
  float bead = (floor(sculptHash(cell, 11u) * FILM_BEADS) - mix(tail, tail * tail, 0.35)) / FILM_BEADS;
  float along = fract(sculptHash(vec2(float(stream), 1.0), 9u) + bead + flow * pace / max(reach, 1.0));
  float step = along * reach;
  int index = min(int(step), int(reach + 0.5) - 1);
  vec4 from = texelFetch(uHandStreams, ivec2(index * 2, stream), 0);
  vec4 to = texelFetch(uHandStreams, ivec2(index * 2 + 2, stream), 0);
  spot.from = ivec3(from.xyz + 0.5);
  spot.to = ivec3(to.xyz + 0.5);
  spot.fromEdge = texelFetch(uHandStreams, ivec2(index * 2 + 1, stream), 0).xy;
  spot.toEdge = texelFetch(uHandStreams, ivec2(index * 2 + 3, stream), 0).xy;
  spot.blend = step - float(index);
  spot.presence = smoothstep(0.0, FILM_FADE, along) * (1.0 - smoothstep(1.0 - FILM_FADE, 1.0, along));
  return spot;
}

/** Reads a skinned vertex attribute at one point of a triangle. */
vec3 skinPoint(sampler2D field, int hand, ivec3 corners, vec2 edge) {
  vec3 a = texelFetch(field, handTexel(hand, corners.x), 0).xyz;
  vec3 b = texelFetch(field, handTexel(hand, corners.y), 0).xyz;
  vec3 c = texelFetch(field, handTexel(hand, corners.z), 0).xyz;
  return a + (b - a) * edge.x + (c - a) * edge.y;
}

vec3 skinAt(sampler2D field, int hand, SkinSpot spot) {
  vec3 from = skinPoint(field, hand, spot.from, spot.fromEdge);
  if (spot.blend <= 0.0) return from;
  return mix(from, skinPoint(field, hand, spot.to, spot.toEdge), spot.blend);
}

vec3 triangleNormal(int hand, ivec3 corners) {
  vec3 a = texelFetch(uHandVertices, handTexel(hand, corners.x), 0).xyz;
  vec3 b = texelFetch(uHandVertices, handTexel(hand, corners.y), 0).xyz;
  vec3 c = texelFetch(uHandVertices, handTexel(hand, corners.z), 0).xyz;
  vec3 normal = cross(b - a, c - a) * uHandSide[hand];
  return normal / max(length(normal), 1e-12);
}

/** How many times larger the skin at a spot is than at rest, for a hand of size `palm`. */
float skinStretch(int hand, SkinSpot spot, float palm) {
  if (spot.area <= 0.0) return 1.0;
  vec3 a = texelFetch(uHandVertices, handTexel(hand, spot.from.x), 0).xyz;
  vec3 b = texelFetch(uHandVertices, handTexel(hand, spot.from.y), 0).xyz;
  vec3 c = texelFetch(uHandVertices, handTexel(hand, spot.from.z), 0).xyz;
  return length(cross(b - a, c - a)) / (spot.area * palm * palm);
}

/** Outward unit normal of the posed skin at a spot. */
vec3 skinNormal(int hand, SkinSpot spot) {
  vec3 normal = triangleNormal(hand, spot.from);
  if (spot.blend > 0.0) normal = mix(normal, triangleNormal(hand, spot.to), spot.blend);
  return normal / max(length(normal), 1e-6);
}
