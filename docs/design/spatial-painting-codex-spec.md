# ChaCAD — CTC 2156 final project

**Master context and implementation specification for VS Code / Codex**  
Project owner: Noah Cha, Brown Computer Science + Visual Art; RISD CTC 2156  
Context date: December 2, 2026

Status: The browser editor supports coverage-aware overpainting, four instanced solid shapes, a finite MK3S-family reference bed and frontal alignment. A four-shape reference STL has been sliced. General sculpture export, supports, modular joints and physical calibration remain fabrication milestones. [Run the app](../../README.md)

## 0. Read this first

This handoff records the artist’s intent, the design decisions from the architecture review, and the experiments that will determine fabrication settings. Read the companion [UI design preferences](ui-design-preferences.md) for the workspace layout and Blender reference.

**Primary objective:** build a genuinely usable grayscale painting application in which painting on a 2D canvas simultaneously constructs a 3D graph, then fabricate a physical sculpture that approximates the painting from its privileged frontal viewpoint.

Option A is the primary medium. Spray, connect, smooth, and erase act on one resolution-independent graph. The painting and orbit views share that graph. A toggleable print-aware preview estimates its physical projection, and the artist can accept a separate fabrication variant. Option B remains an experiment.

## 1. Artistic context and intent

The artist works across painting, creative technology, graphics, and design. The project is for RISD CTC 2156, not merely a software engineering assignment. The initial handwritten sketch describes a “paint assist program” in which value for shading is depicted by distance from the viewer: farther = lighter, closer = darker. It depicts a shaded sphere, a camera, and a deconstructed 3D node space. A second visual reference is a perspective-dependent parrot sculpture composed of disparate physical materials: coherent from one direction, visibly fragmented from another. The exact artist attribution was not established in the conversation.

Conventional painting uses tonal value to imply depth on a flat surface. This project reverses that convention by making actual geometric depth the source of apparent tonal value. From the painting viewpoint, the artwork should read as a coherent grayscale image; orbiting away reveals the graph as a sculpture. The 3D graph is not an attempt to infer the actual shape of the painted subject. A painting of a sphere need not produce a sphere. Its geometry records the painter's decisions about value rather than reconstructing the depicted subject.

Conceptual precedents: anamorphosis, privileged viewpoint, stippling, pointillism, luminance displacement, shadow sculpture, and the difference between perceived and constructed form. These are conceptual references, not claims that this project is historically unprecedented.

### Proposal text developed in the conversation

I propose an experimental digital painting program that reinterprets tonal value as a spatial rather than chromatic property. Within a conventional two-dimensional painting, variations in light and dark are used to suggest depth, volume, and spatial relationships. This program literalizes that convention by translating grayscale values into physical distances along the Z-axis of a three-dimensional environment. As the user paints on an apparently flat canvas, their brushstrokes deposit spatial nodes. Darker values occupy positions closer to the viewer, while lighter values occupy positions farther away. From the original viewing perspective, these nodes collectively constitute a coherent two-dimensional painting. However, when the viewer moves away from this perspective, the painting reveals itself as a deconstructed three-dimensional composition. Drawing inspiration from anamorphic sculpture, the project investigates the discrepancy between perceived and constructed space, allowing the act of painting to become an indirect method of sculpting.

The sculpture is a reconstruction of the act of painting, not of the subject being painted. Position the application as an experimental artistic instrument, not just a productivity tool.

## 2. User requirements and priorities

- Photoshop-like 2D painting interaction, responsive enough to paint naturally; no need to understand 3D modeling while painting.
- Grayscale only: black through white. A grayscale picker/ramp, not a full RGB wheel, is appropriate.
- Spray deposits new particles at the selected flow. An overlapping deposit takes the front position and pushes earlier particles back. Option-drag (Alt-drag) edits existing particles in place.
- Every dot corresponds to a spatial node. Selected value controls distance along the original camera axis.
- Display the locked painting canvas and live orbitable spatial view together on desktop. A toggle reveals a third working view for print coverage and constraints, with the artwork occupying most of the screen.
- Edges connecting nodes should have an artistic purpose (intermediate values and transitions) and a physical purpose (connecting printable geometry).
- Ability to smooth or smudge existing marks; explore whether connecting nodes or painting interpolating edges can generate intermediate values.
- Produce a printable interpretation for the Original Prusa i3 MK3S. The fabrication variant may thin nodes, adjust radii, add braces and mounts, and fuse solids. Preserve composition, depth relationships, and the character of the side view. Retain the original painting.
- From the original viewpoint the printed object should approximate the painting, while other views expose the spatial construction.
- Performance is a major concern, informed by Brown CS1230 Computer Graphics and CS300 Systems.

Non-goals for MVP: full Photoshop parity, RGB, AI reconstruction, volumetric sculpting controls, custom slicer/G-code generation, guaranteed support-free printing of arbitrary graphs, and a full CAD kernel.

## 3. Coordinates, projection, and shading contract

Use a fixed orthographic authoring camera. Define document coordinates x right, y up, d increasing away from that camera. In Three.js one convenient mapping is world position `(x,y,-d)` with the authoring camera on positive Z looking toward negative Z. Do not confuse graph depth d with world Z, GPU depth-buffer values, distance to orbit camera, or printer Z. Keep the convention centralized in conversion functions.

For a mark deposited into empty space or replaced in place, with value v between zero (black) and one (white), spread s as a fraction of the full span, and independent uniform samples u and w fixed by node identity:

```text
d = dMin + reflectIntoUnitInterval(v + s * (u - w)) * (dMax - dMin)
displayedInk = v
```

Store the chosen sRGB gray independently of the physical depth. With a 6% spread a 50% stroke occupies approximately 44–56% of the depth span and displays #808080. The difference of two uniforms gives a triangular density peaked at the selected tone. Reflecting the tails at either depth boundary preserves variation in black and white. A zero spread places a mark at its nominal depth on empty paper. Overpainting can push older marks beyond the nominal span. Frontal ink is unlit. Solid inspection adds lighting.

Front view must be orthographic so changing depth does not change projected XY position or point size. Map pointer client coordinates through the actual canvas bounding rectangle, viewport, zoom and pan into document XY (flip screen Y). Device pixel ratio changes render resolution, not brush coordinates. Use camera matrices/ray-plane intersections if useful; do not raycast against existing point geometry to determine ordinary paint location. Orbit mode uses a separate camera; resetting it restores the exact original view.

Three display modes:
1. Authored value: round paint footprints display their stored grayscale. The nearest particle center or interpolated link depth determines the ink at an overlap. For equal depths, particles cover links, and the later paint order wins between particles. A higher particle ID breaks a tie within a stroke.
2. Spatial view: lit closed sphere, cube, triangular prism and five-point star meshes, joined where authored by finite cylinders. The Front action matches the current canvas camera orientation, center and screen scale. Geometric silhouettes and physical occlusion can differ from the painted disk footprints.
3. Print preview: black-on-white coverage of the actual primitive silhouettes, excluding the virtual bed. The reference sheet is fixed at 250 × 210 mm, with one display millimeter per four document units. Physical edition scale and support design are separate choices.

A straight edge follows `P(t)=(1−t)A+tB`. Interpolate the stored endpoint values along its projected path and the physical depths along its centerline. An end-on edge projects to a small patch. Crossing paths create a junction only when the artist creates a shared node.

## 4. Core graph model and brush semantics

The authored graph stores continuous XY, physical depth, radius, grayscale, primitive kind, paint order and stable identity. Multiple marks can share a viewing ray. Disk hit testing uses the same authoring footprint even when the physical mark is a prism or a star. Links retain their endpoint IDs through repainting.

| Record | Persistent contents |
|---|---|
| Painting | Schema version, document ID, revision identity, bounds and units, depth interval and value convention, nodes, edges, and settings needed to reopen the study. Store authoring pan/zoom and orbit camera settings independently. |
| Fabrication variant | Durable source snapshot or reference, physical scale and orientation, material/printer profile, viewing setup, derived graph and change summary. Retained members reference their authored IDs. Added braces and mounts have variant-local IDs and roles. Record meshing settings with the exported solid. |

Use a fresh revision identity after an edit on an undo branch. Validate IDs, finite coordinates, positive radii, allowed depths and existing endpoints. Reject self-loops and duplicate undirected edges. Loading a malformed file preserves the currently open painting. GPU buffers, spatial indexes, preview textures and diagnostics are rebuildable.

Use dense typed arrays for hot attributes, ID-to-slot maps, incident-edge adjacency and a sparse grid over document XY. Index node centers once. For edge queries, traverse the cells touched by the radius-expanded projected segment, deduplicate IDs, then test the actual footprint. This finds an edge with both endpoints outside the brush. Track membership when radius or XY changes. A depth-only edit refreshes shading and incident geometry while preserving XY membership. The first full-redraw preview can iterate the edge array directly.

Commit one gesture as one undo transaction. Record actual inserted/deleted members and the first and last edited depth or position per affected ID. Undo restores edges atomically with their nodes. Keep exact session undo and versioned saves for recovery after reopening. Save and export committed snapshots independently of GPU uploads.

Download a compact `.chacad` file and accept earlier JSON paintings through the same Open command. The CHACAD01 container holds a UTF-8 JSON header with document, brush and camera settings, followed by little-endian records of 32 bytes per particle and 20 bytes per link. Preserve integer IDs, stored particle precision and full-precision link radii. Rebuild the spatial indexes and GPU buffers from those records. Apply lossless gzip to downloads when available. Store the packed snapshot as a Blob in IndexedDB and continue to read earlier object snapshots. Check the 256 MiB byte budget before writing and during decompression, validate references and lengths, and build a candidate graph in batches before replacing the open painting.

A painting may include one PNG or JPEG reference image. Fit it to the paper with its aspect ratio intact, center it at the chosen document position, and composite its alpha and adjustable opacity over blueprint blue before drawing ink. Allow dragging the photo in document coordinates and scaling from a corner with the opposite corner fixed. The reference shares the painting camera and stays outside the graph, spatial view and fabrication pipeline. Documents with a reference use CHACAD02, which adds the placement and image byte count to the header and appends the original encoded image bytes after the links.

### View-captured painting layers

A layer owns a graph in its own orthographic painting coordinates. A rigid transform maps local `(x, y, -d)` into the shared sculpture. The base layer uses the identity transform. The spatial toolbar’s square plus captures the current orbit basis and target. The capture rectangle is the largest centered crop within the spatial viewport that matches the base paper aspect ratio. Orbit zoom sets its scale in world units. Hover or keyboard-focus the plus to see the crop. The new graph starts empty. All visible graphs contribute live ink to the active projection. Other layers use their spatially sculpted positions, while the active layer retains its authored ink depths.

Every editing gesture targets the active graph. Spray queries projected disks and links from other visible layers to place overlapping new ink in front. Those projections are read-only and rebuilt after a layer switch or visibility change. A hidden active layer pauses editing. Undo and redo follow gesture, capture and visibility changes in document order.

The canvas layer strip selects a drawing frame and toggles visibility. Hover or keyboard focus shows its translucent captured rectangle in the spatial view. Selecting a layer preserves the orbit camera. Capturing a layer sets its on-screen vertical as the axis for horizontal orbit drags and preserves the current framing. Front restores the active layer’s drawing angle and orbit axis. The platform is a spatial-view guide. Its front and back edges stay horizontal on screen through orbit, layer switches and saved camera roll. The camera elevation sets how much of the grid is visible. All four corners project as a rectangle. A small white arrow points out from the back rim nearest the active depth heading. A black arrow points out from the opposite front rim. Both switch rims together and retain their screen size. A vertical capture uses its screen-right direction to resolve the heading. As the camera crosses below the sheet, its surface and grid fade to 20% opacity so the particles remain visible. Particle projection and depth editing use the full camera and layer transforms.

A layered `.chacad` uses the CHACAD04 container. Its manifest stores each frame, canvas navigation settings, visibility, selected layer and reference-image ownership. Each graph uses the existing packed node and link records. The overall uncompressed file budget applies across all members. Older documents open on Layer 1.

### 4.1 Option A — primary approach

Each brush receives begin, sample, finish, and cancel events. A normalized sample supplies document XY, elapsed time, path distance, velocity, last valid direction, and pressure when available. Each gesture owns its settings, seeded random stream, transient state, and graph transaction. A canceled stroke rolls back. Store the generated records for exact redo. Spray creates nodes, connect adds relationships, smooth changes depth, and erase removes members.

#### Spray brush

Spray controls include value, brush radius, flow, particle radius and depth spread. New marks choose uniformly among four shapes. Each mark retains its shape, in-plane rotation and depth variation through repaint, undo and reopen. Version 1 files import as spheres with their original depths and grayscale. Version 2 stores shade and depth separately. Version 3 also supports stacks extending beyond the nominal shade interval.

Sample a uniform disk with `theta=2πu₁` and `r=R√u₂`. A hardness setting changes the radial distribution at a stated flow. Discard out-of-bounds centers. Keep one emission clock in particles per second, carry fractional emissions forward and locate each emission along the timestamped pointer path. Dwell continues on the same clock. Consume coalesced samples when available, bound work per frame, flush through pointer-up, and stop on capture loss, blur or suspension. Test equal emitted records for equal paths under different frame schedules.

Density and value are independent in the original artistic concept: adding more dots at fixed value increases coverage, not necessarily each dot's value. A physical print calibration mode can intentionally couple coverage to value, but must not silently change normal painting behavior. Repeated identical dots do not increase visible coverage once occluded; consider minimum spacing or configurable stacking. Never create unlimited duplicates at the same coordinate. The blueprint-blue authoring views reveal white and black marks. The black-material estimate uses a white backdrop. White is not equivalent to erasure.

Plain spray samples new centers even on repeated passes. For each incoming disk, query overlapping projected particle footprints. Sample its center and eight points on each of two rings at 50% and 95% of the radius. Skip the deposit when every in-bounds probe sees the selected tone. This estimates visible coverage and can miss gaps smaller than the probe spacing. The same sampler fills bare paper and covers another tone. It can paint across links.

On contact, the new center takes the nearest overlapping center depth as it stood at the beginning of the gesture. For each overlapping original, require a minimum depth separation of `max(newRadius + oldRadius, abs(newTone − oldTone) × depthSpan)` between centers. Translate the overlapping original stack backward by the smallest common shift satisfying those clearances. Apply the largest required displacement to each original across the stroke. This preserves its XY, shade, shape and connections and prevents a large particle from retreating on every emission. Incident links follow their endpoints. A spray gesture creates zero links.

Hold Option or Alt when starting a spray stroke to replace existing marks. Sweep the entire brush disk between input events. Resolve the front particle against its original footprint and depth at the start of the stroke, using paint order to break depth ties. Retone the visible mark and any intersected marks that would intervene when it moves back. Preserve the original IDs and radii, move the centers to their new shade band, and update incident links. An empty sweep leaves the graph intact.

#### Spatial depth brush

The right-hand spatial tool rail provides orbit, hand pan and a depth brush. Select particles from the current orthographic orbit view. Push along the original painting depth axis, or hold Option / Alt to pull. Radius is measured in screen pixels. Each dab applies a continuous radial falloff, attenuation with camera distance behind the nearest particle surface, and a smooth affinity to that surface particle’s shade. A local three-dimensional tent filter estimates neighboring particle density within the brush. Dense clusters move farther than isolated marks. Interpolate dabs along the pointer path and update the projected particle index between dabs.

Store a signed sculpt offset per particle. The spatial solids, incident links and material preview use the sum of authored depth and offset. The painting camera composites using authored depth so crossing layers during sculpting preserves the drawing. Spatial occlusion can change when solids pass one another. Clamp motion at the reference bed depth limits and allow existing overhangs to move toward the bed. Capture the stroke as one graph history entry. Sculpted files use CHACAD03 with a float32 offset after each 32-byte node record, followed by links and any reference image. The two editor background colors are saved with the camera settings. Both default to blueprint blue when opening an earlier painting.

#### Connect brush

Identify nearby nodes in projected XY under the brush, then find a bounded set of candidate neighbors for each. Prefer short 3D links, similar tones, and sufficient spatial diversity. Use a maximum 3D length, maximum per-node degree, configurable density/edge radius, and deduplication. Allow intentionally crossing larger depth differences to create gradients. Avoid connecting all pairs; graph should remain sparse. Process selected nodes once per gesture or use an incremental budget; repeated hovering should not generate duplicate edges.

The current brush picks particles whose disks touch the cursor. Two particles touched during the same gesture can connect across a projected rim-to-rim gap of up to 18 document units. Filter by the selected center-depth difference and the four-link degree cap. Rank eligible unlinked neighbors by estimated 3D surface gap, then center distance. Depth reach ranges from equal-depth pairs at 0% to the full document depth at 100%. Increasing it admits distant depths while nearer candidates keep priority. Edge width is the full diameter in document units. Resize links updates existing members intersected by the footprint, including an edge whose endpoints lie outside it.

Connecting creates intermediate values along projected paths, not a general smooth field. An edge directly behind another point may project to a dot; a long edge can introduce an unwanted stripe. Respect silhouette, local direction, and sharp boundaries where possible. Keep an artistic edge type separate from print reinforcements.

#### Smooth brush (depth averaging)

Find nodes in brush radius using projected XY. For each affected node compute neighbor weighted mean depth from a snapshot of pre-operation depths:

```text
w_ij = exp(-distXY_ij^2 / (2*sigmaXY^2)) * optionalDepthWeight
mean_i = sum(w_ij*d_j) / sum(w_ij)
d_i_new = clamp(d_i + strength*falloff_i*(mean_i-d_i), dMin,dMax)
```

Read affected nodes and their neighbors from a snapshot for each fixed-duration step. Include a read-only halo outside the brush and leave isolated nodes unchanged. Optional bilateral depth weighting preserves boundaries. Use bounded strength and `alpha=1−exp(−rate·dt)` for continuous smoothing. Record first and last depths per stroke, refresh incident edge geometry, and preserve XY membership. An existing edge stretched beyond the connect threshold remains authored and is flagged for fabrication inspection.

The implemented strength slider spans 0–100% of the local depth difference per step before radial falloff. Blend reach controls the read neighborhood independently of the edited radius. A constant-depth neighborhood stays flat, even at maximum strength.

#### Depth lasso

The depth lasso is a separate area edit. Freehand and polygon outlines use the same even–odd fill. For each enclosed node center, set depth to the picker value while retaining XY and topology. A crossing edge follows any selected endpoint. An edge passing through the selection with both endpoints outside retains its shape. Commit the whole edit as one undo step.

#### Shade lasso

Close a freehand or polygon selection to open a palette beside the cursor. Include every enclosed particle center across depth layers. Partition the stored grayscale values into five 20% bands. Each band includes its lower boundary, and the lightest band also includes 100%. Show one textless square swatch per occupied band, ordered from dark to light, with a screen-reader label for the range and count. Drag up to move the band forward or down to move it back. Apply a common offset to the original depths. Preserve each particle’s gray value, XY coordinates, radius, shape, paint order and connections. The canvas updates during the drag wherever depth crossings reveal or cover ink. An isolated mark retains its frontal appearance. Incident links change their depth interpolation with their endpoints and retain their endpoint tones.

Use the sheet’s front and back grid edges as stops, allowing for particle radius. The 210 mm axis spans 840 document units centered at half the document’s nominal depth span. A preexisting overhang may move inward without snapping. A drag is one undo transaction and Escape rolls it back. Documents that cross forward of depth zero use schema version 4 to preserve signed depths.

#### Eraser

The first eraser removes node centers within its displayed footprint across all depths, together with their incident edges. Undo restores original IDs and relationships. A depth filter and edge-only eraser are potential extensions.

### 4.2 Option B — optional interpolation brush

Artist selects a gray and paints between existing black/white or other anchor nodes, but intermediate values are represented by edges, not independent pigment dots. For a straight edge with endpoint values vA and vB, desired v implies `t=(v-vA)/(vB-vA)`; the corresponding XY is already determined. Unless the desired cursor position lies near that projected point, a straight edge cannot satisfy both constraints. Equal-depth endpoints cannot generate a different value. A value outside the endpoint range is not attainable along the straight segment.

Possible implementation: find anchor pair whose values bracket target and whose projected segment passes near cursor; preview interpolation; if no valid pair, indicate unavailable or explicitly fall back to node deposition. More expressive version adds a control point at cursor XY and selected depth, producing a piecewise-linear edge or Bezier/spline. Bezier control points generally are not points the curve passes through; use an interpolating spline or solve for control points if exact cursor placement matters. Sample curves into segments for rendering/fabrication. This introduces topology, picking, editing, undo, and mesh complexity. Do not implement before Option A and physical proof of concept. The previous conversation considered Option B more conceptually unusual but less predictable and significantly harder.

### 4.3 Future brush studies

Explore the spatial rake first after the core tools and first print. Each tine remembers its previous node, emits by distance traveled and connects its own strand. Test pauses and direction reversals for accidental knots and swapped strands. A fan changes emitter arrangement, depth jitter varies deposition depth, spatial lasso fill bounds a graph command, and interpolated depth blend modifies existing depths. Vector-field liquify moves nodes and their incident edges across XY cells. These tools use the same transaction and undo path.

## 5. Workspace and interactions

The painting canvas occupies the largest editor. The live spatial view sits beside it. Opening Print Preview splits the secondary column on desktop so all three views stay usable while painting. Closing it gives the area back to the spatial view. Use compact Blender-style editor bars, a narrow tool rail and a contextual brush popover. Layout, responsive behavior, control density, and the supplied screenshot are documented in the [UI design preferences](ui-design-preferences.md).

Keep brush radius in document units and draw its cursor ring at the current zoom. The painting canvas pans and zooms independently of orbit and reset. The grayscale ramp supports a numeric value. The spatial editor offers authored and solid inspection modes. The fabrication controls expose physical scale, profile, preview state, and a cancellable export. Display diagnostics on request. Proposed shortcuts are B/C/S/E for spray/connect/smooth/erase, Space for temporary pan, and the platform undo/redo shortcuts. Ignore tool shortcuts while editing a field. File commands cover save, open, graph export and processed mesh export. An optional image export has independent pixel dimensions.

## 6. Rendering architecture and technology stack

Recommended starting stack: TypeScript, Vite, React for application shell/control panels, Three.js for rendering, custom GLSL, OrbitControls, Web Workers for expensive CPU computations, and an external Blender Python fabrication prototype. Manifold or another robust mesh Boolean library is a possible later in-app solution. These are recommendations, not mandatory user-selected dependencies; inspect the repository and installed versions first. Use the existing toolchain if equivalent. No need for a backend or ML. Local-first operation is sufficient.

Use one WebGL renderer, shared GPU geometry, independent authoring and orbit cameras, and scissor rectangles for the visible editors. React owns UI state. A resize changes camera framing and drawing-buffer dimensions using one DPR conversion. Treat document sampling density, viewport pixels, requested image-export pixels, and physical voxel spacing in millimeters as independent quantities. A 4K image export must preserve graph counts, coordinates and interactive buffer dimensions.

Proposed module layout, adapt to repo:

```text
src/
  app/                       # React shell, UI state, commands
  ui/                        # toolbars, inspector, canvas layout, menus
  core/
    document.ts              # schema, units, coordinate mapping, validation
    graphStore.ts            # authoritative graph + stable IDs
    spatialHash.ts           # neighborhood queries
    history.ts               # undo/redo transactions
    rng.ts                   # seeded sampling
    commands.ts              # graph mutations, atomic invalidation
  brushes/
    inputController.ts       # pointer lifecycle, resampling, frame budget
    spray.ts
    connect.ts
    smooth.ts
    erase.ts
    interpolate.ts          # later
  rendering/
    renderer.ts              # shared GPU resources, viewports, lifecycle
    cameras.ts
    nodeRenderer.ts
    edgeRenderer.ts
    shaders/                 # authored value, raw geometry, diagnostics
    picking.ts               # document XY or optional GPU picking
  fabrication/
    graphPreparation.ts      # component analysis, structural proposals
    projectionPreview.ts     # black-material silhouette and coverage
    exportGraph.ts
    meshWorker.ts            # future in-browser meshing
  persistence/               # JSON schema, autosave, import/export
  workers/                   # long CPU tasks, typed-array snapshots
  tests/                     # deterministic unit/integration tests
scripts/
  graph_to_stl.py             # Blender CLI script, prototype fabrication
  generate_test_graphs.py     # test coupons and sphere study
examples/                    # small reproducible documents
```

### 6.1 Node and edge rendering

Use a batched disc renderer with document-space radii. Instanced quads are the initial choice for consistent large marks at high zoom. A point-sprite path is viable if the device point-size range covers the required zoom. Antialias the boundary and test an unobscured center against the selected gray.

Use `LineSegments` for a first raw graph view; native WebGL line widths are commonly limited to 1 pixel, so use instanced cylinders, ribbons, or appropriate wide-line geometry for faithful variable-thickness rendering. For physical previews use shared sphere and cylinder meshes plus InstancedMesh. To position a cylinder between A and B, use midpoint, normalized direction, quaternion from its local axis, scale length to `|B-A|` and radius appropriately. Skip zero-length edges. Use shared geometry/material; never create one Mesh, material, or React component per dot/edge. Avoid rebuilding meshes when only one endpoint moves. If per-instance matrices are costly, use custom attributes and compute transforms in shader. Use lower tessellation for interactive previews; higher only where needed for export. GPU vertex shader should handle coordinate transforms and interpolation; CPU should handle brush logic and graph topology.

Read the packed authored tone for marks and both endpoint tones for edges. Keep the ink shader independent of lighting, orbit and depth spread. Validate black, midgray and white after crossing or repainting. [Three.js color management](https://threejs.org/manual/pages/color-management.html)

### 6.2 Rendering scheduling

Each active frame consumes bounded input work, publishes one graph revision, uploads the changed GPU ranges once, and draws both authoring views from that revision. Merge nearby dirty ranges and measure the crossover for a full upload. Camera-only orbit uploads zero graph bytes. A held stationary spray keeps scheduling frames. Stop drawing once idle. Recreate GPU resources from the graph after context loss and dispose of resources on document replacement and teardown. [Three.js buffer attributes](https://threejs.org/docs/pages/BufferAttribute.html)

The toggleable print estimate has an independent refresh budget. Start with a reusable GPU render target, 512 pixels on the long side, and a full redraw when the visible estimate is due. Coalesce requests, keep processing off the input path and avoid synchronous readback while painting. Disabling the preview stops its updates. Profile overdraw and upload cost before adding spatial draw batches, persistent tile caches or partial redraw. A dirty region would need both old and new footprints, a filter margin and the geometry exposed by erasure. Keep the full redraw as its correctness oracle. [Three.js render targets](https://threejs.org/manual/pages/rendertargets.html)

## 7. Performance design — explicit CS1230 and CS300 connections

The following is an application of coursework to this new project. Prior discussions and retrieved course context establish specific experiences: CS1230 Lab 9 VBO/VAO lifecycle and drawing, Project 5 realtime triangle/shader/camera pipeline, previous raytracer projects on UV/Phong and texture filtering; CS300 caching worksheet and systems memory/process concepts. The optimizations below are proposed design transfers, not claims that the coursework itself required every technique. The prior project code is not assumed to exist in this repo.

### 7.1 CS1230: realtime pipeline, VBO/VAO, shaders, camera transforms

In CS1230 Lab 9, a VBO holds GPU data, a VAO describes how attributes are interpreted, and paintGL binds shader/VAO then draws; finish deletes allocated GPU objects. Project 5 uses triangle tessellation, vertex and fragment shaders, model/view/projection transforms, camera movement, lighting, and scene data. Apply the same separation of geometry storage, attribute layout, uniform parameters, shader execution, and resource ownership in Three.js (BufferGeometry/BufferAttribute abstracts much of VBO/VAO management).

- **Batch drawing**: one Points or InstancedMesh batch for nodes, one or a few edge batches. 10k nodes must not mean 10k draw calls. Observe renderer.info.render.calls; two viewports naturally multiply draw calls, so report per-view or combined clearly.
- **GPU buffers**: allocate capacity in chunks/geometrically (e.g. double capacity on growth), maintain active count/draw range, mark dynamic attributes using supported Three.js API, and update only changed contiguous ranges when practical. Actual update API varies by installed version; verify it. Avoid uploading unchanged positions every frame. Group dirty ranges, and prefer full upload when scattered ranges would cost more. Allocate new GPU capacity only on growth, dispose replaced resources. Keep GPU copies as derived caches, not source of truth.
- **Shader math**: author-depth-to-value mapping in shader avoids storing and uploading RGB for each node. Uniforms represent shared parameters (depth bounds, zoom, viewport, mode). Keep separate transform and color responsibilities. Do not compute per-node model/view/projection transforms in JS each frame for ordinary rendering; GPU handles these. For instanced cylinders, update transforms only when endpoints or radius change.
- **Projection**: use the same conceptual camera reasoning as Project 5: `clip = projection * view * model * position`, then NDC and screen mapping. The course required a custom projection matrix; this app can use Three.js OrthographicCamera and PerspectiveCamera because it is not a graphics assignment. Confirm handedness, sign of depth, y-axis inversion, near/far and aspect. Avoid using nonlinear depth-buffer values as grayscale; use author-space depth directly.
- **Geometry**: spheres/cylinders are reusable canonical meshes, analogous to tessellated primitive generation. Use appropriate resolution; more triangles do not necessarily improve a small print. Keep graph topology independent of tessellation. Use instancing rather than generating repeated identical triangle data.
- **Lighting**: earlier Phong work used ambient, diffuse, specular and normalized normals, directional/point/spot lights, attenuation and texture mapping. None should affect authored grayscale. In lit inspection mode only, use correct normal matrices under nonuniform scaling and account for material color. No need to port Phong code from scratch if standard Three materials suffice.
- **Texture filtering / sampling**: earlier raytracer discussions involved UV mapping and footprint derivatives, prefiltering and aliasing. Apply the sampling intuition to stipples: undersampled points/edges can disappear or flicker at zoom-out. Use antialiased discs, avoid unstable thresholding, consider supersampled projection or a cached coverage raster for far zoom levels, and use screen-space LOD carefully. Do not randomly resample persistent nodes every frame. Projection resolution and physical printer resolution are distinct. If using a coverage texture, use suitable filtering and test small details; no need for UV mapping on every graph primitive.
- **Acceleration mindset**: raytracing naturally motivates reducing unnecessary intersection tests, but do not claim a specific BVH was implemented previously. In this app spatial hashes/grid or kd-trees accelerate neighborhood queries, not per-pixel rays. Brush operations need local geometry only. Use projected XY for authoring; actual 3D distances for structural decisions. A BVH may help later for 3D picking or intersection checks, not required for first paint mode.
- **Resource cleanup**: equivalent to lab finish() deleting VBOs, VAOs, shaders: explicitly dispose Three geometry/material/targets and remove controls/listeners. A leaked buffer or worker can make repeated loads slower.

### 7.2 CS300: caching, locality, buffering, memory ownership

A prior CS300 caching worksheet described an 8-byte single-window cache, lazy prefetch, write-back buffering, and metadata `cache_start`, `valid_len`, `logical_pos`, `file_size`, `dirty`, `fd`. Cache hits avoid syscalls; dirty windows flush before replacement/close. Logical file position differs from underlying descriptor position. This motivates a strong distinction between authoritative logical document state and derived representations; it does NOT mean literally using an 8-byte cache or OS syscalls in WebGL.

- **Write buffering / dirty tracking**: accumulate paint mutations in CPU arrays and flush batches to GPU at frame boundaries. Update only invalidated ranges. Commit a stroke to history once, not on every sample. An export or snapshot must see a consistent logical revision even if GPU/cache updates are pending. Dirty caches must be rebuilt/invalidated before use, not treated as truth. This is analogous to write-back cache management, not identical semantics.
- **Locality.** Store hot node and edge fields in contiguous typed arrays. Benchmark structure-of-arrays against an interleaved layout if profiling identifies a bottleneck. Include adjacency, grid membership, spare capacity and duplicated render attributes when measuring memory.
- **Spatial partitioning**: analogous to exploiting locality rather than repeatedly scanning unrelated data. Grid key = floor(x/cellSize), floor(y/cellSize), including negative coordinates. Query only cells intersecting brush bounds, then exact radius test. Maintain insert/delete/move; since smooth modifies only d, a pure XY grid need not be updated on smooth. Cell size near typical search radius; large brushes span more cells. Use 3D grid or kd-tree for fabrication neighbor search when necessary. Worst case dense cells still cost O(N); cap candidate set or use refined cells if needed.
- **Capacity and lifetime**: separate allocated capacity, active count, and stable ID. Typed arrays cannot grow in place; use amortized growth. Swap-delete can keep arrays dense but must update ID-slot map, index memberships, and dependent edge mappings. Alternatively free list/tombstones plus periodic compaction; measure. Use integer indices where safe; validate limits. Do not store duplicated full graph copies per stroke; use command deltas and bounded undo memory.
- **Process/memory separation**: CS300 WeensyOS addressed virtual/physical memory, process isolation, page tables, cleanup, and QEMU debugging. Transfer the ownership and lifetime principles, not the kernel mechanisms. Worker thread handles large jobs; main/UI thread owns interactive document. Send immutable snapshot or transferable typed arrays (transferring detaches sender's buffer; never transfer the live authoring buffer by mistake). Use revision IDs to reject stale results. Avoid SharedArrayBuffer/Atomics unless profiling justifies complexity and hosting supports isolation.
- **Asynchrony and consistency.** Run long queries and exports with cooperative cancellation or terminate the job. Throttle incoming updates and coalesce superseded preview requests. Apply an asynchronous brush proposal only to its source graph revision. Fabrication output belongs to its own variant and immutable source snapshot.
- **Persistence**: debounce autosave, write versioned snapshots, store in IndexedDB if practical; localStorage is synchronous and unsuitable for giant graphs. Explicit save serializes a consistent revision. Browser downloads/filesystem semantics differ from POSIX; avoid implying autosave is a guaranteed durable disk flush. Use recoverable previous snapshot and clear errors. Do not autosave every mouse event.
- **Instrumentation**: profile before optimizing, distinguish CPU graph query time from GPU render time, buffer upload cost and GC. Use performance.now() timers, Performance panel, renderer.info, and optionally GPU timer query extension if supported. Do not read GPU timing synchronously. Consider time budget per frame as a scheduling/resource problem.

Connect and Smooth yield during dense queries and share a 5 ms work budget per animation frame. Pointer-up commits after the last dab. Later strokes, save and undo run in input order. Escape can roll back unfinished edits. The spatial view uses fewer sphere and cylinder faces during painting and orbiting once the graph reaches 10,000 nodes plus edges. Each draft draw uses the same instance buffer as its full-detail counterpart. Full detail returns after 150 ms of inactivity. Conservative bounds let each camera skip offscreen primitive batches. Print preview always uses full-detail solids.

### 7.3 Complexity and scaling targets

Use the painting Mac with a 60 Hz display, a 1440 × 900 CSS-pixel workspace at DPR 1.5, seeded paths, 10 seconds of warm-up and three 30-second runs. Record device, browser, node and edge counts, particle size, brush settings, preview resolution and draw calls across all visible editors. Repeat with the preview off and on, using uniform, clustered and heavily overlapping marks. These figures are proposed gates.

| Workload | Target |
|---|---|
| 10k nodes / 20k edges | Median frame interval ≤17 ms, p95 ≤20 ms, p95 brush CPU ≤4 ms, p95 input event to first submitted frame containing the mark ≤33 ms. |
| 50k nodes / 100k edges | Stretch target of p95 frame interval ≤33 ms on the same gestures. |
| Live estimate at 10k nodes | Target 8 updates/s during active edits and p95 catch-up ≤250 ms after the last edit. Log the age of the displayed estimate separately from paint latency. |
| 100k nodes with a crowded brush region | Record worst frame and completion time. Long operations yield to input, remain cancellable, and preserve exact transaction undo. |
| Resource lifetime | Zero steady idle scene draws and zero graph uploads on camera-only orbit. GPU resource counts return to their warmed baseline after repeated loads. Start with a 64 MiB history target and test a gesture that exceeds it. |

| Operation | Naive cost | Proposed approach |
|---|---|---|
| Spray M candidates | Scan every node per emission | Per candidate, visit local grid cells, test 17 probes against overlapping particles and refresh links incident to displaced nodes. Sparse neighborhoods have near-constant cost. Dense stacks scale with local overlap. |
| Local brush query | O(N) per event | O(cells + candidates), exact filtering |
| Connect graph | O(N²) all-pairs | Index touched particles with free link slots by XY cell and depth band. Keep the best four eligible matches during each scan in O(k) for k examined neighbors. Remove full nodes from the gesture index. Dense stacks can still require quadratic total work. |
| Smooth | O(N²) full averaging | Read the brush and its halo once per dab into packed cells. Compute exact weighted means in the original accumulation order. Work scales with the halo and the sum of local candidates examined. |
| Render nodes | O(N) draw calls | one/few batches; still O(N) GPU vertices |
| Render edges | O(E) draw calls | batch or instanced cylinders |
| Remove node edges | scan O(E) | adjacency map, proportional to incident degree |
| Undo | O(N+E) snapshot/stroke | O(changes) command deltas |
| Connected components | repeated scans | O(N+E) DFS/BFS or union-find for additions |
| Full mesh generation | potentially very expensive | explicit export job; resolution/cap controls |

For union-find, deletions invalidate incremental connectivity; rebuild on demand or use DFS. Do not calculate a global minimum spanning tree on complete all-pairs graph at scale. For structural proposals use sparse nearby candidate edges; Kruskal or Prim on that graph; if disconnected, search additional neighbors with bounded expansion and surface warnings. A connected graph does not guarantee a printable graph.

Edge index memory grows with total cell memberships. Traverse long diagonal segments with a radius margin. A single heavily layered cell can contain O(N) nodes. Time-slice exact local queries before considering a second index. Under a hard per-node degree limit D, the number of undirected edges is at most ND/2.

Memory illustration: 100k nodes with four float32 values + uint32 ID = ~2 MB raw numeric payload (excluding index, CPU/GPU copies, object overhead, history and metadata). 300k edges with two uint32 endpoints and float32 radius = ~3.6 MB raw payload; per-instance 4x4 float32 matrices alone = ~19.2 MB for 300k edges. These estimates show why instanced cylinders are not free and why a lightweight line preview can matter. Don't present raw payload as total memory use.

Metrics: frame time median/p95/p99, FPS, input-to-visible delay (instrument approximate time; not true hardware latency), node and edge counts, average/max degree, candidate counts/query, dirty upload bytes, draw calls, CPU memory estimates, GPU resource counts, undo memory, export duration, triangle count. Use repeatable seeded stroke sequences, fixed camera/resolution, same hardware. Compare full scan vs grid, per-object vs batching only in small baseline tests, full buffer vs partial upload, different degree limits, single vs dual viewport. Do not spend time optimizing hypothetical bottlenecks before profiling.

## 8. Physical fabrication — the central unresolved research question

The available printer is an **Original Prusa i3 MK3S**. It uses fused filament fabrication (FFF). The extruder feeds filament through a heated nozzle and deposits narrow tracks on a heated build sheet, building the object layer by layer. The build orientation selected in the slicer determines which portions of the sculpture must be supported as each layer is deposited. Authored depth stays relative to the painting camera through this rotation. [Original Prusa i3 MK3S handbook](https://cdn.prusa3d.com/downloads/manual/prusa3d_manual_mk3s_en_3_12.pdf)

| Stage | Software and handoff |
|---|---|
| Make the model | ChaCAD owns the graph and previews frontal material coverage. The planned Blender export job fuses the accepted fabrication variant into a solid and writes an STL at the intended millimeter scale. |
| Prepare the print | **PrusaSlicer on the computer** imports the STL. Select the preset for the installed printer and nozzle, choose the filament and print settings, then orient, support and slice the part. Inspect the layer toolpaths for missing struts and the first appearance of unsupported nodes. Export the resulting `.gcode` file to an SD card. [PrusaSlicer first-print guide](https://help.prusa3d.com/article/first-print-with-prusaslicer-2-9_1753?product=mk3s) |
| Run the print | On a stock MK3S, insert the SD card and select **Print from SD** on the LCD. The printer’s onboard firmware executes the G-code, controlling motion, extrusion and temperatures. [MK3S LCD menu](https://help.prusa3d.com/article/lcd-menu-original-prusa-i3_142322?product=mk3s) |

The training screenshots show the MK3S & MK3S+ preset, Generic PLA, 0.15mm QUALITY, 15% infill, supports off and brim off. The editable profile records those starting settings. Confirm the physical nozzle and job transfer at the lab. Compare the app’s frontal estimate, the slicer’s toolpaths and the printed coupon.

**Critical physical limitation:** real-world distance does not automatically change pigment from black to white. An opaque single-filament print of the depth-encoded graph will not faithfully show digital depth-shader grayscale just because it is viewed from the front. Perspective can change apparent size and lighting can change shading, but neither guarantees the intended grayscale. A physical equivalent of the digital shader is needed. Solve this early before committing to complex brush features.

### 8.1 Physical tonal alternatives discussed

A. **Tonal density / stippling (recommended first experiment)**: black PLA against a white backdrop. More projected material coverage reads darker; less coverage reads lighter. The original depth still encodes value but the physical projection uses occupancy/density/particle radius as an additional encoding. Edges contribute material coverage and can spoil tones. Nearer dark regions should have greater coverage in a fabrication-aware mode, lighter regions less. This may conflict with arbitrary independent artistic density, so keep authored density independent and show an explicit print conversion/preview. Do not claim exact equivalence; calibrate. A pure white area may require zero black coverage (no physical node there), creating an unavoidable tradeoff with preserving every node.

B. **Transmitted light / lithophane**: thickness controls transmission in suitable light-colored material under controlled backlight. Conventional lithophane is a connected height/thickness field rather than a free graph; could be a fallback or conceptual alternative but not the primary node-graph goal.

C. **Shadow projection**: project the sculpture onto a white wall with controlled light and angle. Shadow coverage can produce tone with fine geometry, but requires lighting/display setup; geometry and structural edges alter silhouette. Good experimental alternative.

D. **Material coloration**: paint the sculpture according to original depth or print in separate depth layers/colors. A stock MK3S is typically single-extruder; manual layer changes yield discrete bands if build axis aligns to depth, not arbitrary continuous per-node colors. Verify available equipment, filament, and labor. Painting after printing can preserve the depth-value principle optically, but is difficult inside dense lattices. Could use printed monochrome forms with grayscale paint as an artistic intervention.

### 8.2 Projected coverage and the live print preview

The live toggle projects the solid meshes in black on white, including white-valued marks. The finite printer sheet stays out of this pass. Physical coverage depends on shape orientation and actual gaps. A later fabrication variant must also project every accepted brace, mount and connector and evaluate minimum features in millimeters.

Compare the composed, occluded painting and the material projection over the same white backdrop, filtered in linear light over the same viewing footprint. Ideal normalized linear brightness is `L ≈ 1 − coverage`. For a uniform Poisson field of equal discs, `C ≈ 1 − exp(−λπr²)` away from borders. A uniform display gray of 0.5 is approximately 0.214 linear light, or 79% ideal black coverage. Use measured black material and white references for calibration. Report error inside the painted subject separately from the empty background.

| Preview state | What the artist sees |
|---|---|
| Live estimate | The projected graph with the selected physical settings and any applied variant rules. Identify sub-threshold members and likely constraint violations. |
| Updating | The previous projection remains visible while its replacement is pending. Key results by document, revision, fabrication settings and displayed view. Editing, branching undo, or changing scale must invalidate the appropriate result. |
| Processed mesh | A projection of the actual exported solid at the recorded revision. Identify an older edition when the current painting or settings differ. Slicing and physical testing have separate outcomes. |

Compare the live pass with a supersampled rendering of the same primitives to isolate preview error, then compare those primitives with the extracted mesh to isolate fabrication changes. Preserve retained node centers and relative depths in the first conversion. Show thinning, radius adjustments and added braces before the artist accepts the variant. Inspect the front composition and a matched oblique view so a flattened structure cannot pass on frontal fidelity alone. Record the intended physical viewing distance and photograph from that position.

### 8.3 Print geometry pipeline

```text
Authoring graph (nodes/edges, document units)
  -> validate graph + explicit physical scale mapping (millimeters)
  -> immutable source snapshot and separate fabrication graph with source IDs
  -> analyze components, degree, edge lengths, supports and build plate
  -> add structural connections / anchors if accepted
  -> node spheres or printable rounded shapes + edge tubes with volume
  -> fuse solids using robust Boolean/voxel remesh
  -> validate manifold/watertight mesh, thickness, bounds, components
  -> STL (millimeter convention; STL has no intrinsic units) or later 3MF
  -> PrusaSlicer profile, support/orientation selection, layer preview
  -> G-code via SD card, supervised print, postprocessing
  -> evaluate front-view reconstruction and structural integrity
```

For the full fabrication job, convert the accepted graph to millimeters, reuse the mark geometries and cylindrical links, and union their volumes with the agreed permanent supports. Boolean union suits small pieces such as the reference coupon. Test voxel remeshing on larger studies, comparing thin tips and negative gaps at two resolutions. Record the Blender version, tessellation, physical scale and union settings with each edition. [Blender voxel remesher](https://github.com/blender/blender/blob/main/source/blender/blenkernel/intern/mesh_remesh_voxel.cc)

A dense 100 × 100 × 40 mm field at 0.25 mm spacing has 25.6 million cells, about 102 MB for one float field. Halving spacing multiplies dense cell count by eight. Sparse level sets exploit empty space, but dense lattice bands can still consume substantial memory. Measure peak memory, export time and triangle count at two voxel spacings. Test watertight manifold surfaces, orientation, self-intersections, degenerates, intended components, neck thickness and open gaps. Inspect slicer toolpaths, first-layer anchoring, trapped support and build orientation. Consider direct implicit primitives in OpenVDB if tessellating and remeshing becomes a measured limitation.

Initial test dimensions previously suggested: 100×100 mm face, 20–40 mm depth, 2–3 mm nodes, 1.5–2 mm struts, black PLA, 0.2 mm layer height. Start smaller coupons (30–50 mm) to save time/material. MK3S nominal build volume commonly given as 250×210×210 mm; stock nozzle commonly 0.4 mm; typical extrusion width ~0.45 mm. These figures are unverified for this specific machine; confirm hardware and PrusaSlicer profile. Treat proposed strut sizes as conservative experiments, not guaranteed printable dimensions. A few nozzle-widths across can be more robust than a single perimeter; actual orientations, layer adhesion and support removal matter. Printability and structural strength are different.

### 8.4 Structural graph generation

Keep artistic edges and structural edges distinct. Show added connections in preview; optionally color-code only in diagnostics (not part of grayscale artwork). Use connected component analysis. A sparse KNN/radius graph may be disconnected; an MST of candidate edges can connect components at low total length, but tree edges are fragile and lack redundancy. Add carefully selected secondary braces, enforce minimum radius and maximum unsupported length, and consider a removable or permanent base/frame. Delaunay triangulation of projected nodes can produce triangular connectivity but may cross silhouettes or connect huge depth differences; 3D Delaunay is expensive and unnecessary for MVP. Graph connectivity alone does not address overhangs or deposition sequence.

Important insight from conversation: prefer structural connections aligned with the original viewing rays. In orthographic projection, a strut with nearly identical XY endpoints overlaps existing projected dots, reducing visible interference. Such edges cannot connect arbitrary distant XY components without some visible material. For fabrication-only support proposals, consider a cost combining 3D length, projected XY length, added silhouette coverage, overhang and edge redundancy. Start simple: local candidate connections, component bridging, and manual review; optimize only after print tests. A white backdrop or frame can be separate from the printed graph. Avoid a solid black backing plate behind light regions because it destroys negative-space grayscale. A thin white base/background, separate mount, or edge-only frame is more appropriate depending on display orientation.

Consider aligning document depth axis with printer vertical Z to make some connecting struts vertical; authoring camera then looks along printer build direction during display, not necessarily along gravity after display. Test other orientations; horizontal bridges, unsupported islands, and trapped support are significant. A printed node may appear before its connecting edge in build order; slicer preview is essential. Add support material only when removable; a densely tangled lattice can trap it. Print as several keyed parts and assemble if necessary (optional fallback). For a final project, a deliberately designed printable graph or a relief-like connected structure may be better than arbitrary automatic printing. Don't overpromise arbitrary artwork fabrication.

### 8.5 Physical tests (do before full application is complete)

1. **Five-value tonal calibration coupon**: black material against white backdrop, five patches at nominal v=0,.25,.5,.75,1; varying dot coverage/radius, fixed documented projection, compare appearance. Include edge-only patches and overlapping geometry. Print a small base/frame or use simple anchor geometry so all dots are physically supported. Photograph from fixed view with even light and consistent exposure; assess averaged brightness and visual contrast. If black PLA density fails, test alternative material coloration/shadow. Record measurements and parameters. Include a control pair with identical XY positions and radii at different depths. The authored values should differ while the ideal front silhouettes match.
2. **Shaded sphere**: analytically generate a 2D shaded disc with depth corresponding to value; print small graph (not an actual sphere). Compare authored render, binary projection, actual photo and side view. Assess whether viewers recognize sphere from front and see unrelated graph from side.
3. **Structural lattice coupon**: vary strut diameter (e.g. 1,1.5,2,2.5 mm), node diameter, span, angle, orientation, support settings; evaluate breakage, successful extrusion and support removal. Use limited geometry and appropriate lab safety practices. No guarantee these values are safe/load-bearing engineering designs. Include an intended fused joint and a similarly sized gap that must stay open. Compare both at two voxel spacings before slicing.
4. **Scale/orientation validation**: known 20 mm cube or bounding box, verify size in PrusaSlicer, inspect every layer for missing walls, unsupported islands and unwanted voids. Record profile, filament, print time estimate, and actual outcome. Choose fabrication defaults from evidence, not assumptions.

The artist should ultimately present a physical print, front/side view images, interactive live painting, and short documentation explaining the translation between perception and geometry. If physical reproduction is imperfect, describe that discrepancy as a finding rather than masking it.

### 8.6 Proposed functional edition — a clay texture plate

Choose a concrete studio job for the first functional edition. A ceramicist could paint one pattern, print a reusable backed texture plate, and impress it into a series of clay tiles. The darkest painted areas could stand farthest proud of the plate and press the deepest grooves. A mirrored impression preview would let the artist judge the clay result alongside the tool.

For a trial, map the visible front marks to one relief height per location on a separate fabrication variant. Expose face size, base thickness, maximum rise and minimum ridge width in millimeters. Keep empty regions at base height. The original graph retains hidden marks and overhangs for the spatial sculpture edition. In a relief, preview which marks merge when widened to the chosen profile and which depth layers disappear in projection. Keep this conversion a proposal until validated.

Compare three impressions of the same small printed coupon. Look for recognizable light and dark passages, distinguishable depth steps, fine ridges that survive release, and a repeatable pattern. Compare time to revise one passage and regenerate the tool against the artist’s current workflow. PrusaSlicer already embosses vector outlines. ChaCAD’s opportunity is painting local height and ridge width together and inspecting the impression as the artist edits. [PrusaSlicer SVG embossing](https://help.prusa3d.com/article/svg-embossing-tool_686167)

Two tools worth prototyping alongside that workflow are a depth ramp, drawn between two chosen values across a selection, and a relative depth offset, which translates a selection while preserving its internal relief up to the document bounds. For the freestanding graph, a stitch gesture could join two specifically picked depth layers with an explicit pair of anchors. These are candidates for artist testing.

### 8.7 A modular freestanding edition

Set finished width, height, depth and viewing direction in assembly coordinates before dividing the model. With the painting upright, document X is printer X, authored depth runs toward printer Y, and painting Y is printer Z. A per-part rotation for printing changes that mapping locally. Retain an assembly transform for each part.

Give the assembled sculpture one permanent foundation. For a bird, let the tail and body share an offset rear spine, with short branches reaching the marks. Place that spine behind dense silhouettes where possible. A permanent brace carries the mark after assembly. PrusaSlicer can add temporary supports for a particular print orientation. The virtual build sheet belongs to the printer and stays out of the sculpture.

Split through substantial members of the frame. An upper module can lie on a rear face or a cut face during printing, then rotate upright and seat onto the lower module. Put an asymmetric pair of locating sockets or a keyed tongue at the seam to control rotation. For side-by-side modules, register both to a common back rail. A large footprint can use a base made of interlocking tiles. A removable pin, glue or a fastener can retain the joint depending on the intended assembly. Leave tool access and space to insert the part. Verify stability and joint fit on a coupon with the lab material. PrusaSlicer can make planar cuts with plug, dowel and snap connectors. [PrusaSlicer Cut tool](https://help.prusa3d.com/article/cut-tool_1779?product=mk3)

The planned exporter should identify disconnected components and thin features, preview added framing from the painting camera, and check each oriented module against the available build volume with room for brim and supports. Export each fused module as a millimeter-scale STL with an assembly map. A 3MF project can additionally preserve units, placement and multiple parts. Review every first island, crossing strut and connector at layer level in the lab slicer.

The [four-mark reference STL](../../examples/four-marks.stl) is a single-piece 52 × 16 × 11 mm sample of the four shapes fused to one foot in Blender. PrusaSlicer 2.9.7 reported one manifold part and generated 73 layers. For a separate two-piece experiment, start with one drawing of a dotted ring. Split the ring into two arcs. Give the lower arc a base and a post ending in a square peg. Give the upper arc a matching socket that seats on the post. Connect each arc to its own length of post behind the dots. From the front, check that the arcs line up into one ring and the center stays open; a visible shelf or a sideways step would change the painting. From the side, inspect the branches holding the arcs, then check how securely the joint seats. This assembly is a proposed design.

## 9. Build order and milestones

Milestone 1 defines the fixture used by both the painting and physical tracks. Start the small coupon experiments alongside the painting work as soon as coordinates and units are agreed.

| Milestone | Deliverable | Independent acceptance gate |
|---|---|---|
| 1 | Graph store, document contract, sparse queries, transaction undo and save/open | Two dots share XY at different depths. An end-on edge and a crossing edge retain their IDs, geometry and endpoints through erase, undo, and save/open. A brush query hits the crossing even with both endpoints outside. Invalid imports preserve the open document. |
| 2 | Physical calibration in parallel | Verify a 20 mm scale reference in PrusaSlicer. Print five tones and the joint/gap coupon. Record nozzle, material, orientation, viewing distance and viable dimensions. |
| 3 | First painting session | Seeded spray, synchronized front/orbit views, undo, and save/open work together. Replay the same path at 30, 60 and 120 frames/s below the workload cap and compare records. Reopen a three-tone study and reveal its hidden marks by orbiting. |
| 4 | Core editing and toggleable live print estimate | Connect, smooth and erase update both authoring views. Exercise coverage overlap, end-on edges, an erased front mark and a profile change during a stroke. Check preview open/closed and the transition between live and updating. |
| 5 | Performance and recovery | Meet §7.3 targets. Recover a previous save after interruption, restore a lost graphics context, and complete a revision-tagged export while painting continues. |
| 6 | First processed physical edition | Inspect a separate derived graph, front and oblique views, the exported mesh and its sliced layers. Verify the processed-mesh state and stale edition labeling. Print the shaded-disc study. Compare its photograph with both projections and reopen the accepted edition after editing the painting. |
| 7 | Artist acceptance and extension | Complete a painting and choose a physical edition. Judge frontal composition and oblique character. Trial the spatial rake after the core workflow and first print. |

## 10. Test plan and acceptance criteria

Include deterministic unit tests for mapping, graph algorithms and state, visual manual tests for rendering, and actual printer validation. The user's CS1230 submissions previously needed test cases covering parameter ranges, edge cases, stochastic output, and performance differences; carry that mindset here.

| Area | Tests |
|---|---|
| Depth mapping | Black, middle gray and white appear within one 8-bit code value at unobscured centers. Reject zero or reversed span. Check world sign. |
| Projection | same XY at different d has same authoring screen position; pan/zoom/DPR/resizing; orbit reset exact |
| Spray | seeded repeatability; uniform disk distribution (radial CDF); edge clipping; dwell; fast motion; cancel; density increase; jitter bounds |
| Overlap | White over black and the reverse; mixed footprints straddling empty space; hidden centers in front of and behind the target; attached links; undo and v1 migration. |
| Graph | no duplicate/self edges; degree and length caps; ID stability; missing endpoint rejection; remove incident edges |
| Interpolation | two-node midpoint gives v=.5 for 0/1 endpoints; equal-depth edges; off-segment cursor; endpoint/curve test if Option B |
| Smooth | constant neighborhood unchanged; extreme values converge; clamp; isolated nodes unchanged; snapshot order independence; incident edges update |
| Spatial index | compare to brute force on seeded random cases; negative/boundary cells; deletion and relocation; dense and sparse cases |
| History | one gesture = one undo; undo/redo deletion restores edges; redo invalidated after new edit; load clears or resets history explicitly |
| Persistence | graph roundtrip, version validation, malformed JSON, nonfinite inputs, missing nodes, large file limits; no silent mutation |
| Rendering | both views reflect same revision; mode switch stable; no lighting in authored grayscale; point size limits; edge thickness; near/far clipping |
| Performance | seeded repeated 10k/50k/100k benchmark; idle, continuous spray, connect, smooth, orbit, export; report median/p95, memory and draw calls |
| Fabrication | nodes/edges have volume, endpoint overlap, valid mesh, intended dimensions, components, projection coverage, slicer layer preview, actual coupon |
| Print preview | Preview on/off, screen resize, changed profile, undo branch and late job completion. A fixed-radius dot moved only in depth keeps the same front material footprint. A digitally white mark can still produce black material. |
| Workspace | At desktop size, open the third editor during a study, resize it, toggle it off, and confirm pan, zoom, orbit and current brush survive. Apply the companion design brief’s space and keyboard checks. |

Benchmark methodology: record browser/OS/device/GPU, DPR, viewport size, scene counts, brush parameters, random seed, warmup, sample duration, and whether both views active. Compare before and after. Avoid claiming performance wins without measurement. Diagnostic overlay should be toggleable; collecting metrics itself has overhead.

## 11. Decisions still open / risks

- Physical tone encoding is unresolved until test prints. Density is recommended, not an established solution; print fidelity competes with graph fidelity. Do not promise every grayscale artwork becomes a recognizable object automatically.
- Is the core painting aesthetic stippled, smoothly shaded via dense points, or deliberately graph-like? Start with visible stipples and adjustable point size. Edges can create stripes rather than smooth painterly blends.
- Test overpainting in dense passages against uncrowded ones. Compare the old and new layers in orbit. Check that smaller particles cover only their painted footprints, that earlier objects retain their shade, and that repeated passes fill remaining holes.
- The original idea allows independent density and tone; physical adaptation may couple them. Keep the distinction explicit.
- Use a fixed authored depth range, preview-only exaggeration, and explicit physical scale. Test the useful display distance and depth span with the actual sculpture.
- Final dimensions, installed nozzle, loaded spool, chosen build orientation and support accessibility still need confirmation. Record actual print results with the edition.
- Exact library versions and repo setup unknown; do not invent working APIs. Inspect package.json and lockfile. Choose dependency versions and document installation commands only after checking actual environment.
- 3D print may require a separate base/frame or a manually curated graph. The printer cannot print freely floating dots. Support complexity increases rapidly with density.
- Choose a final tolerance for physical tonal error after measuring coupon repeatability and reviewing an oblique photograph with the artist.

## 12. Instructions to Codex for implementation collaboration

1. Read this entire specification and inspect repository state. Summarize what exists, what is missing, and how you will fit the core model into it. Do not overwrite existing user artwork or code without checking.
2. Follow the §9 milestones. Build the document and undo/save fixture first. The first interactive session adds spray and synchronized views. Physical coupons can run in parallel.
3. Keep artistic behavior explicit. Do not silently replace nodes with raster pixels, infer subject geometry, or allow RGB. Preserve original near=dark/far=light and source-of-truth depth.
4. Use compact, readable code. The user's previous CS1230 preference was concise note-style comments that tie math to implementation, single-line equations when practical, and function calls with arguments on the same line rather than unnecessarily splitting them. Apply sensibly to TypeScript/GLSL, not at the cost of readability or lint rules. Explain insertion points when giving snippets. Prefer concrete file names, exact commands, and test results.
5. Separate graph operations from rendering and UI. Keep one authoritative graph; all caches derived. Use stable IDs, atomic undo transactions, and validation. Avoid per-particle React updates and per-object draw calls.
6. Make performance observable. Establish a simple correct baseline, profile, then optimize based on measured bottlenecks. Include tests for edges, parameter ranges, stochastic behavior and performance, not just screenshots.
7. Treat printability as an experimental engineering problem. Produce procedural test graphs and real STL candidates early. Do not call a mesh printable just because STL export succeeds; inspect slicer preview and physical results.
8. Verify the official APIs against the dependency versions selected for implementation. Record tested Blender, PrusaSlicer and printer settings with each physical edition.
9. After each implementation phase, report files changed, behavior, tests run, known issues, and next meaningful milestone. Do not claim unrun tests passed. Keep a short decision log where behavior deviates from this specification. Preserve the ability to paint, orbit, save, and export at every reasonable milestone.

### Research informing the architecture

- Layered Depth Images and OpenEXR deep samples preserve several depths along a ray. ChaCAD adds continuous coordinates, stable graph identity and explicit connectivity for editing. [Shade et al., full paper](https://www.microsoft.com/en-us/research/wp-content/uploads/2016/02/Shade-SG98.pdf) · [OpenEXR deep pixels](https://openexr.com/en/latest/InterpretingDeepPixels.html)
- ZBrush pixols illustrate a depth-aware canvas and different rendering qualities. Vector displacement encodes detail on a base surface. ChaCAD supports independent marks deposited into empty space. [Pixols](https://help.maxon.net/zbr/en-us/Content/html/getting-started/basic-concepts/the-pixol/the-pixol.html) · [Illustration techniques](https://help.maxon.net/zbr/en-us/Content/html/user-guide/2d-illustration/illustration-techniques/illustration-techniques.html) · [Vector displacement](https://help.maxon.net/zbr/en-us/Content/html/user-guide/3d-modeling/exporting-your-model/vector-displacement-maps/vector-displacement-maps.html)
- OpenVDB supplies sparse volumetric storage for fabrication. OpenVDB Points offers a point representation. NanoVDB has fixed tree topology and could serve a future read-mostly inspection tool. [Museth, VDB paper](https://ken.museth.org/OpenVDB_files/Museth_TOG13.pdf) · [OpenVDB Points](https://www.openvdb.org/documentation/doxygen/points.html) · [NanoVDB FAQ](https://www.openvdb.org/documentation/doxygen/NanoVDB_FAQ.html)
- HeavyPaint informs brush design through an artist’s priorities. The rake study asks what a connected strand contributes to the gesture, its frontal tone and its physical form. [HeavyPaint](https://heavypaint.com/) · [Vaughan Ling interview](https://www.youtube.com/watch?v=NH82DdHCdT4)

## 13. Concise project north star

A painter deposits pigment through familiar gestures, but pigment is geometry. The original viewpoint compresses that geometry into a grayscale painting. A new viewpoint exposes the actual spatial construction. Edges are both tonal relationships and material connections. The physical print makes the translation visible, imperfect and tangible. The point is not to reconstruct what the painting depicts: it is to give the painter's decisions a spatial and physical existence.
