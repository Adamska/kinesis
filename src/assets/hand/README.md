`right.glb` is "Hand realistic" by Dan Ulrich from Blender Studio's Human Base Meshes
bundle (CC0, see `LICENSE.md`), rigged for this project. The left hand is derived by
mirroring it at load time.

How it was made, in Blender 5 and MediaPipe Tasks (Python):

1. The STL (845,000 vertices) was decimated to 24,000 triangles and its forearm cut a
   quarter palm length past the wrist and capped: 10,524 vertices remain.
2. Orthographic renders of its palm and its back were run through MediaPipe's hand
   landmarker. Each landmark's position in the image plane is the mean of the two
   detections (they agree within 0.06 palm lengths); its depth is halfway between
   where a ray along the view enters and leaves the mesh, so every joint sits inside
   the finger. The joints are therefore where MediaPipe itself places them.
3. A 25-bone armature with the WebXR hand joint names was built on those joints, each
   bone's head on its landmark, and the mesh skinned with Blender's automatic weights.
4. The model was centered on the wrist and exported as GLB with positions, normals,
   joints and weights only. Its palm, wrist to middle knuckle, is 8.9 cm long.
