# Map export widget

A static frontend for the ArcGIS Online Experience Builder Embed widget.

## User flow

1. Opening the app requests ArcGIS sign-in for the cadastral service. An existing valid
   credential is reused. The outline and label layers load automatically.
2. Upload a zipped shapefile (.shp, .shx, .dbf and .prj). Parsing stays in the browser.
3. Expand Shapefile style below upload to adjust line colour/width, point size and polygon fill/opacity.
4. Choose 1–3 total regions, review the numbered frames, then click **Confirm regions**.
5. Set map title, JPG/TIFF, paper size, orientation, DPI and cadastral detail scale.
   Optionally include a single PDF, then **Export map sheets**.

Each region gets an image; the optional PDF has one page per region. Individual download
links and a ZIP are provided. Changing regions resets confirmation, without removing the
cadastral layers. A **Sign in / retry** button appears if initial connection is cancelled
or fails. No separate Add map workflow is needed.

## Configured services

Edit **config.mjs** to change services:

- OUTLINE_LAYER_URL: CrownView_Cadastral/MapServer/23
- LABEL_LAYER_URL: CrownView_Cadastral/MapServer/1

Both are HTTPS URLs under https://spatial.industry.nsw.gov.au/arcgis/rest/services/CrownLands/.
MapServer leaf URLs automatically select only their sublayer. Root URLs can instead use
OUTLINE_SUBLAYER_IDS / LABEL_SUBLAYER_IDS. The map and image export use the same selection;
outline draws first, labels second, and the uploaded shapefile above them.

CONFIG.exportDefaults initializes the export controls, which users can change:

```js
{ title: "Crown public road", paper: "a3", orientation: "landscape", dpi: 300, detailScale: 5000 }
```

Print images include map title, region number, shapefile legend and attribution. They use
white paper; the preview basemap and coloured region frames are excluded. A3 at 400 DPI is disabled to stay within the browser image budget; A4 supports 400 DPI.
TIFFs are
lossless RGB print images, not GeoTIFFs. JPEG and TIFF include DPI metadata. PDF content
is raster imagery. The detailScale setting controls cadastral tile requests independently
of the printed map scale. The printed map fits the full approved region on the sheet.

The exporter combines outline and label sublayers from the same MapServer into one
request per tile and uses tiles up to 2048 pixels, respecting the server's image limits.
For large extents it reduces source-image DPI first while preserving the requested
cadastral detail scale. Output sheets remain at the configured print DPI. If the area
still exceeds the request budget at 96 source DPI, it automatically selects a broader
overview scale and displays a warning that some labels may be hidden. The actual scale,
source DPI and request count are recorded in manifest.json.

## Embedding

Host the static files over HTTPS, then put the app URL in the Experience Builder Embed
widget. The map starts over Sydney and stays in the upper pane. The upload, region review
and export controls scroll independently below it. There are no Fit area or Compact map
buttons; uploading automatically fits the shapefile, and each region has a View button. The iframe must
permit JavaScript, file selection, downloads and sign-in dialogs. If using sandboxed iframe
HTML, appropriate allowances include allow-scripts, allow-same-origin, allow-forms,
allow-downloads and allow-popups. Test in the published experience as enterprise policies
may restrict these operations.

The embedded app does not automatically share the parent Experience Builder session.
No credentials are hardcoded, persisted by this app, or sent through cross-frame messages.
The map/token/export endpoints must allow the child app's hosted origin through CORS.
For GitHub Pages that is https://YOUR-ACCOUNT.github.io, not the repository path or the
parent experience.arcgis.com origin. A frontend cannot override a server's CORS policy.

## Hosting and checks

Use VS Code Live Server or any static host with JavaScript MIME types for .mjs.
The project is entirely frontend JavaScript; no Python server is needed.
For GitHub Pages, select GitHub Actions under Settings > Pages; the included workflow
publishes only the app files. Internet access is required for ArcGIS, shpjs and jsPDF.

Run `node --test tests/export.test.mjs`. Checks cover configured sublayers, UI controls,
region coverage, tile alignment, image formats/DPI, styles, output limits and cancellation.
Live server authentication and published iframe behavior require a browser smoke test.

## Files in this project

| File | Purpose |
| --- | --- |
| index.html | Widget controls and map container |
| styles.css | Widget layout and styling |
| app.mjs | Upload, sign-in, preview and UI workflow |
| config.mjs | Layer URLs and export defaults; edit this for configuration |
| shapefile-local.mjs | Browser shapefile geometry conversion |
| regions.mjs | Region splitting, page dimensions and tile planning |
| export-engine.mjs | Request map tiles and create per-region images and PDF |
| image-formats.mjs | TIFF and JPEG encoding with print DPI |
| tile-export.mjs | Draw shapefile overlays and package ZIP downloads |
| tests/export.test.mjs | Functional checks for the exporter |
| .github/workflows/pages.yml | GitHub Pages deployment |
