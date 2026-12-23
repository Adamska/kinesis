// Volume of each sculpted hand as capsules around its posed bones. The free fluid
// flows around it, and it hides what lies behind it.

// Posed joints of each hand in world space, HAND_JOINTS per force point, in the
// MediaPipe landmark order.
uniform vec3 uHandJoints[FORCE_COUNT * HAND_JOINTS];
// Palm length of each hand, wrist to middle knuckle, in world units.
uniform float uHandPalm[FORCE_COUNT];

const int HAND_BONES = 21;
const ivec2 HAND_BONE_ENDS[HAND_BONES] = ivec2[HAND_BONES](
  ivec2(5, 0), ivec2(9, 0), ivec2(13, 0), ivec2(17, 0), ivec2(2, 1), ivec2(1, 0),
  ivec2(3, 2), ivec2(4, 3),
  ivec2(6, 5), ivec2(7, 6), ivec2(8, 7),
  ivec2(10, 9), ivec2(11, 10), ivec2(12, 11),
  ivec2(14, 13), ivec2(15, 14), ivec2(16, 15),
  ivec2(18, 17), ivec2(19, 18), ivec2(20, 19),
  ivec2(5, 17)
);
// Capsule radii in palm lengths.
const float HAND_BONE_RADII[HAND_BONES] = float[HAND_BONES](
  0.14, 0.15, 0.15, 0.14, 0.13, 0.15,
  0.11, 0.09,
  0.11, 0.09, 0.08,
  0.11, 0.09, 0.08,
  0.10, 0.09, 0.08,
  0.09, 0.08, 0.07,
  0.12
);
// Radius around the middle knuckle, in palm lengths, that contains the whole hand.
const float HAND_BOUND = 1.6;

/** Direction in which liquid runs off a hand: down, and along it as far as it is upright. */
vec3 pourCourse(int hand) {
  vec3 lengthwise = normalize(uHandJoints[hand * HAND_JOINTS] - uHandJoints[hand * HAND_JOINTS + 9]);
  vec3 down = vec3(0.0, -1.0, 0.0);
  // How much the current turns to run along the fingers rather than straight down.
  return normalize(down + lengthwise * dot(lengthwise, down) * 0.9);
}
