# ChaCAD UI design preferences

The painting, live spatial view and toggleable print preview are the workspace. Give the painting the largest uninterrupted surface. Use the supplied Blender screenshot as the visual reference for editor divisions, compact controls, icon weight and selection states. The document and preview behavior are defined in the [master specification](spatial-painting-codex-spec.md).

## Editor layout

| State | Placement |
|---|---|
| Painting | Open the painting on the left and the live spatial editor on the right. A starting split of roughly 62/38 leaves room to see the marks from both views. |
| Print preview open | Keep the painting at the same width. Divide the right column vertically, with the spatial view above and the frontal print estimate below. All three views remain visible and painting stays interactive. |
| Print preview closed | Give the full right column back to the spatial view. Preserve the brush, canvas zoom and pan, orbit camera and previous split positions across the toggle. |
| Narrow window | Give the painting the available width and let a compact view switcher bring forward Spatial or Print. Preserve framing when switching back. |

Use draggable dividers. Put one slim menu bar across the top, a single-column tool rail beside the painting, and the active brush settings in a compact header or popover. Leave the space before the File menu blank. Keep brush value and radius one action away. Place orbit reset in the spatial header and the print toggle in a header that remains visible when the preview closes.

As a desktop review target, at 1440 × 900 CSS pixels aim for **at least 80% of the application area** to be drawable viewport interiors with the default panels closed. Measure the sum of the visible interiors, excluding headers, rails and persistent overlays. Apply the target with the print preview both open and closed. The split and dimensions here are starting values for testing.

## Visual treatment

- Use the reference’s charcoal editor bars, slightly lighter control surfaces, thin dividers and shallow corners. Let adjacent editors share boundaries. Use blueprint blue for the painting sheet and a slightly deeper drafting blue for the orbit view. The hue distinguishes black, gray and white marks from the workspace. The material estimate uses its own black-on-white backdrop.
- Use restrained blue for an active tool or toggle, as in the screenshot. A pressed shape or outline should identify it in grayscale as well. Keep selection and focus cues out of the artwork and exported image.
- Use a compact sans serif, starting around 12–13 CSS pixels for desktop menus, buttons and labels. Keep them legible at system zoom. Use simple, consistent 16–18 pixel icons inside a larger clickable area, initially about 28 pixels square.
- Give each tool one recognizable silhouette. A cluster of dots can indicate Spray, a segment with endpoints Connect, and a conventional eraser Erase. Use a short text label where a glyph would be ambiguous.

## Text and feedback

Every visible word should identify an action, setting, view, value or current state. Use short labels such as **Value**, **Radius** and **Reset**. Use the document name once. Put tool names and shortcuts in tooltips and give icon controls accessible names and visible keyboard focus. Omit decorative captions, taglines, ornamental subtitles and redundant section headings. Keep counts and timing in an optional diagnostics view.

Print status earns its space because it changes how the artist interprets the image. Use **Live estimate**, **Updating** or **Processed mesh** in the print header. When an older mesh is displayed, identify its source revision on inspection. Keep actionable failures close to the affected control. The painting surface stays clear while the other editors update.

## Review on a real painting

1. Paint white over an existing black dot, then spray across the edge of a dense patch. Orbit to see the new white particles in front of the earlier black ones. Repeat with Option held to inspect an in-place replacement. Click **Front** after panning the painting to compare the two views.
2. Toggle Print Preview while painting. Compare the same passage in all three editors, then close it and check framing and brush state. Try the narrow-window switcher.
3. Select tools, adjust value and radius, and toggle the preview using the keyboard. Inspect the interface at increased zoom for clipped labels and unreachable controls.
4. Count permanent headers and labels on the default screen. Remove any that repeat an adjacent control or add no information about the work.

## Blender reference

The screenshot shows a narrow tool strip, compact viewport actions, a blue active tool and a right-hand editor divided by a thin horizontal rule. Adapt those details to the three painting views. Scene hierarchies, animation timelines and modeling workspace tabs have no assigned role in this layout.

![Blender Layout workspace with a large viewport, narrow tool rail and stacked right-hand editors](blender-ui-reference.jpg)
