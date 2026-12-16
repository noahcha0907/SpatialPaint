# ChaCAD

A browser-based grayscale painting instrument for the CTC 2156 project. Spray deposits spatial nodes. An orthographic canvas and an orbitable view draw the same graph. The first launch opens a blank painting. Later visits restore your locally saved painting when one is available. Choose **File → Open knot study** to explore the example.

## Run locally

Use Node 22.16 or newer. From the project folder, run `npm ci` and `npm run dev`, then open the local address printed by Vite. Use a browser with WebGL 2.

Drag a slider to move across its range. For a fine adjustment, drag its number up or down, or focus the number or track and press an arrow key for one increment. Click the circled **i** beside a setting for a short description.

Use **Spray (B)** to lay fresh particles over bare paper or earlier paint. Hold or repeat a stroke to fill gaps at the selected flow. White sprayed on black takes the old front depth and pushes the black particles back, with more separation for a larger shade change. Hold **Option** (Windows/Linux **Alt**) before starting a stroke to recolor existing particles and move them to the chosen shade depth. **Depth spread** controls how far one gray scatters along the viewing axis. Scroll to zoom and use the hand tool to pan. Drag the spatial view to orbit, click **Front** to match the painting, or click the cube to see the build plate.

To paint from another angle, orbit, pan, and zoom the spatial view, then click the **rounded-square +** on its toolbar. Hover or keyboard-focus **+** to see the capture frame. It takes the largest centered crop with the original paper’s proportions, at the current angle, pan and zoom. All visible layers project into it as grayscale marks and links. Spraying over another layer deposits new marks in front of it. Each brush, including the spatial depth brush, edits only the selected layer.

Select a layer at the lower left of the canvas. Hover or keyboard-focus its name to see its projection plane in 3D. The platform has straight, parallel edges. A white arrow marks the back of the active layer and a black arrow marks the front. They point out from opposite edges and move together as you orbit. From underneath, the platform fades so you can see the particles through it. **Front** recalls its drawing angle. The eye toggles visibility in both views, and hiding the selected layer pauses painting until you show it or select another visible layer. Saving a layered painting preserves its individual frames, marks, and visibility.

- **Connect (C)** joins nearby dots you brush across, measuring the gap between their rims. Set Width in the header. Depth reach limits the allowed difference in depth. At 100%, it includes every layer in a stack. Choose **Resize links** and brush across an existing edge to change its full width in document units.
- **Smooth (S)** moves dots toward their neighbors’ mean depth. Strength sets the blend per step and Blend reach sets the neighborhood in document units. Existing edges follow their endpoints.
- **Depth lasso (L)** assigns the selected picker value to every enclosed node center across all depth layers. Drag and release for Freehand. In Polygon, click vertices, then click the first vertex, double-click the last, or press Enter. Backspace removes the last vertex and Escape cancels. Each completed selection is one undo step.
- **Shade lasso (V)** opens up to five square swatches, one for each occupied 20% grayscale range. Drag up to bring that group forward or down to push it back. Each particle keeps its painted gray. Where marks overlap, the canvas shows whichever mark is now closer. An isolated dot looks the same from the front as it moves in depth. Connected strokes follow their endpoints. The group keeps its depth spacing and stops at the front or back of the 210 mm build plate. Each drag is one undo step.
- **Erase (E)** removes dots and their incident links.

The spatial toolbar has **Orbit**, **Hand** and **Depth brush**. Hand pans the view and scrolling zooms. With the depth brush selected, hold **Space** and drag to orbit. Release Space and start your next brush stroke to sculpt again. The **Show build platform** grid button in the spatial header toggles the plate and remembers your choice in this browser. Drag the depth brush over solids to push them away from the original painting viewpoint. Hold **Option / Alt** to pull them forward. The brush favors dense clusters, similar grays and the near surface under its center. Use the settings icon below it for radius and strength. Each stroke is undoable. The painted image keeps its original layering while the sculpture and its connections change depth.

Click the small color swatch in either viewport header to change that background. Pick hue and saturation on the wheel and adjust brightness below it. Both colors are saved with the painting.

Choose **Preview** (▶) in the spatial header to see the painting against its spatial background with the platform hidden. It starts from the front and makes one turn per minute. Drag to rotate, select the hand to pan, or scroll or pinch to zoom. Rotation resumes when you release the gesture. **Exit preview** or **Escape** returns to your editing view.

Open **Gallery** beside **File** using the flask icon. **Example 1** is the face study and **Example 2** is the skull. Drop `.chacad` paintings or saved `.chalab` editions into the gallery. Each tile shows its painting’s spatial background or its saved lab backdrop. Once six paintings fit on screen, further additions continue down the page at that size. In a painting’s detail view, the trash button removes that entry from this browser’s gallery, including either example.

Open a painting and use **Painting effects** at the right. Pick **All** or individual swatches to target occupied 20% ranges of the original grayscale values. **Color** opens a wheel for those shades. **Phantom Owl** adapts the barn owl’s animated pigment strands from CTC_VideoGame. **Contour lines** draws animated topographic bands. **Per particle** repeats the pattern on each solid or link. **Whole painting** uses one coordinate system across visible layers so adjacent marks share a pattern. **Reset selected shades** restores their original appearance. Looks appear in the turntable and thumbnails and are stored locally with the gallery copy. The source painting stays editable in its original colors.

**Depth color** fades a tint or shader toward the original gray at the front of the sculpture. At 100%, the nearest particle keeps its gray and the farthest gets the full effect. The depth range follows the original painting axis across visible layers, so the treatment stays attached during rotation. A painting with one depth receives the full effect.

In **Material**, switch **Lighting** off for exact flat colors, or choose **Matte**, **Metal**, or **Glass** to start with a lit finish. Ambient and diffuse control the body light. Specular and gloss set highlight brightness and sharpness. Opacity controls how much of the gallery and other particles show through. Glass adds reflections along grazing edges. All of these controls follow the shade selection.

**Custom GLSL** accepts a standalone fragment shader. Declare the uniforms you use. `u_resolution` is the pattern texture size in pixels, `u_mouse` is the detail-view pointer mapped into that texture, and `u_time` is time in seconds. [Book of Shaders uniform examples](https://thebookofshaders.com/03/) **Apply shader** compiles it and displays compiler errors beside the draft.

In the grid, the background swatch sets the surrounding gallery color and effect. A painting opens against that shared backdrop until it has its own lab backdrop. Adjust the swatch in the detail view to set that painting’s color and solid, spotlight, or grain effect. Its tile follows the change. Use **Pause rotation** below the hand to hold an angle while editing. Manual navigation and shader animation remain available. **Resume rotation** continues from the current angle.

**Download .chalab** in the detail toolbar saves a portable gallery edition with the visible particles, links, layer transforms, applied shade and material settings, custom GLSL, backdrop, and turntable framing and playback state. Drop it back into **Gallery** to continue editing its look. Keep the `.chacad` source for editing strokes and layers on the painting canvas.

Drop a PNG or JPEG onto the painting, or choose **File → Place reference image…**. Drag the photo to move it and drag a corner to resize it proportionally. Click **Done** to paint. To adjust it later, open the image icon in the Painting header and choose **Transform**. The same menu has opacity, size, fit and remove controls. The photo follows canvas pan and zoom, and its placement is saved with the painting. The spatial and print views show only the painted geometry.

**Save** downloads a compact `.chacad` painting with the particles, connections, brush, canvas zoom and pan, and 3D camera. **File → Open painting** also opens existing `.chacad.json` and `.spatial.json` files directly. Saving an old painting creates a compact copy. The file stores the original numeric precision and uses lossless gzip compression when available. The file limit is 256 MiB before compression. Completed edits autosave locally, and earlier browser autosaves still open.

## Printer profile

Open **Print preview → Printer profile** (the settings icon) to record the lab nozzle, filament, slicer preset and transfer method. These notes are editable and stored in the current browser. The [default profile](src/profile.json) supplies shared starting values at build time. The blueprint sheet and black-on-white material estimate both work with unconfirmed printer settings.

The live estimate projects the silhouettes of the actual solid marks and links in black on white. The spatial reference bed has a 250 × 210 mm printable grid at four document units per millimeter. The training defaults are the MK3S & MK3S+ preset, Generic PLA, 0.15mm QUALITY, 15% infill, supports off and brim off.

Open the [four-mark STL](examples/four-marks.stl) in PrusaSlicer for a physical-scale example of the shapes joined to a single base. It measures 52 × 16 × 11 mm and sliced into 73 layers in PrusaSlicer 2.9.7. Whole-painting solid export, structural checks and modular joints are future milestones. The [fabrication design](docs/design/spatial-painting-codex-spec.md#87-a-modular-freestanding-edition) explains shared bases, seams and temporary supports.

## GitHub Pages

`npm test` checks the graph and brushes. `npm run build` type-checks the application and writes the static site to `dist/`. Assets use relative URLs, so the build works under a repository path.

With the project in a GitHub repository, select **Settings → Pages → Source → GitHub Actions**, then run **Publish ChaCAD to GitHub Pages** from the Actions tab. The [manual workflow](.github/workflows/pages.yml) installs dependencies, tests, builds and publishes `dist/`. Painting, rendering and local saves run in the visitor’s browser. Blender and PrusaSlicer run separately on the fabrication computer. [GitHub Pages documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)

See the [master specification](docs/design/spatial-painting-codex-spec.md) and [UI design preferences](docs/design/ui-design-preferences.md) for the remaining milestones.
