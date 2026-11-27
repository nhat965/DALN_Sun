# Digital Twin

The first deliverable is a verified 2D coordinate floor map for Perceive site03, showing the declared floor extent, camera positions, central viewing directions, observed ground tracks, and confidence/provenance. It must be labeled a coordinate map, not a CAD twin.

No site03 CAD asset is published in the inspected release. The available site08 STL files must not be displayed with site03 video. A 3D twin is gated on a same-site model, a publisher-approved layout, or a reconstruction explicitly labeled `reconstructed` with scale/alignment uncertainty.

Playback will use a single master frame/timestamp. Video, map, trajectories, events, and later 3D markers subscribe to that clock; independent animation loops are prohibited.
