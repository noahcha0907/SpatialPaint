# ChaCAD

A browser-based grayscale painting instrument for the CTC 2156 project. Spray deposits spatial nodes. An orthographic canvas and an orbitable view draw the same graph. The first launch opens an editable knot study. Choose **File → New painting** for a blank document.

## Run locally

Use Node 22.16 or newer. From the project folder, run `npm ci` and `npm run dev`, then open the local address printed by Vite. Use a browser with WebGL 2.

Hold **Spray (B)** to deposit dots. Scroll over the painting to zoom, use the hand tool to pan and drag the spatial view to orbit. Both editors use blueprint-blue backgrounds to reveal grayscale marks.

- **Connect (C)** adds links between nearby dots. Set Width in the header. Its tool menu offers Depth reach as a percentage of the document depth span. Choose **Resize links** and brush across an existing edge to change its full width in document units.
- **Smooth (S)** moves dots toward their neighbors’ mean depth. Strength sets the blend per step and Blend reach sets the neighborhood in document units. Existing edges follow their endpoints.
- **Depth lasso (L)** assigns the selected picker value to every enclosed node center across all depth layers. Drag and release for Freehand. In Polygon, click vertices, then click the first vertex, double-click the last, or press Enter. Backspace removes the last vertex and Escape cancels. Each completed selection is one undo step.
- **Erase (E)** removes dots and their incident links.

**Save** downloads a versioned `.chacad.json` file with the graph, brush and camera settings. **File → Open painting** accepts both new files and older `.spatial.json` paintings. Completed edits autosave in the same browser database used by the previous release. Download a file to move work between browsers or hosting addresses.

## Printer profile

Open **Print preview → Printer profile** (the settings icon) to record the lab nozzle, filament, slicer preset and transfer method. These notes are editable and stored in the current browser. The [default profile](src/profile.json) supplies shared starting values at build time. The blueprint sheet and black-on-white material estimate both work with unconfirmed printer settings.

The live estimate projects the current members at their authored radii. Physical scale calibration, minimum-thickness diagnostics, fabrication variants and Blender mesh export are later milestones. PrusaSlicer prepares the accepted solid for the actual MK3S.

## GitHub Pages

`npm test` checks the graph and brushes. `npm run build` type-checks the application and writes the static site to `dist/`. Assets use relative URLs, so the build works under a repository path.

With the project in a GitHub repository, select **Settings → Pages → Source → GitHub Actions**, then run **Publish ChaCAD to GitHub Pages** from the Actions tab. The [manual workflow](.github/workflows/pages.yml) installs dependencies, tests, builds and publishes `dist/`. Painting, rendering and local saves run in the visitor’s browser. Blender and PrusaSlicer run separately on the fabrication computer. [GitHub Pages documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)

See the [master specification](docs/design/spatial-painting-codex-spec.md) and [UI design preferences](docs/design/ui-design-preferences.md) for the remaining milestones.
