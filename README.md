# Map export widget

A static frontend for the ArcGIS Online Experience Builder Embed widget.

## User flow

1. Opening the app loads the configured ArcGIS Online service proxy automatically.
   Its item manages stored upstream credentials; the app no longer forces a separate
   username/password prompt against the original NSW server.
2. Upload a zipped shapefile (.shp, .shx, .dbf and .prj). Parsing stays in the browser.
3. Expand Shapefile style below upload to adjust line colour/width, point size and polygon fill/opacity.
4. Choose 1–3 total regions, review the numbered frames, then click **Confirm regions**.
5. Set JPG/TIFF, paper size, orientation and DPI. Tile detail is automatic.
   Optionally include a single PDF, then **Export map sheets**.

Each region gets an image; the optional PDF has one page per region. Individual download
links and a ZIP are provided. Changing regions resets confirmation, without removing the
cadastral layers. A **Sign in / retry** button appears if initial connection is cancelled
or fails. No separate Add map workflow is needed.

## Configured services

Edit **config.mjs** to change services:

- CADASTRAL_SERVICE_URL: the ArcGIS Online utility.arcgis.com service proxy root
- OUTLINE_LAYER_URL: the proxy root plus /23
- LABEL_LAYER_URL: the proxy root plus /1

The configured root is:
https://utility.arcgis.com/usrsvcs/servers/5fcadd321fc8444688b697a526a07384/rest/services/CrownLands/CrownView_Cadastral/MapServer

Do not include ?f=pjson or a token in the configured root. Metadata, selected sublayers,
export metadata and raw image requests all use this proxy. If JSON export metadata returns
an original NSW image URL, the image is streamed through the proxy's /export endpoint
with f=image instead of fetching that original URL directly.
MapServer leaf URLs automatically select only their sublayer. Root URLs can instead use
OUTLINE_SUBLAYER_IDS / LABEL_SUBLAYER_IDS. The map and image export use the same selection;
outline draws first, labels second, and the uploaded shapefile above them.

CONFIG.exportDefaults initializes the export controls, which users can change:

```js
{ paper: "a3", orientation: "landscape", dpi: 300 }
```

JPG and TIFF files contain only the map: cadastral outlines, lot labels and the styled
shapefile, cropped to the approved region. No titles, region captions, legends, borders,
north arrows, footers or page margins are drawn. Raster dimensions retain the region's
aspect ratio and fit within the selected paper's pixel dimensions at the chosen DPI.
The preview basemap and coloured review frames are excluded. Data attribution remains
in manifest.json. A3 at 400 DPI is disabled to stay within the browser image budget;
A4 supports 400 DPI. TIFFs are lossless RGB map images, not GeoTIFFs. JPG/TIFF carry DPI
metadata, and the manifest records the corresponding geographic bounds.

The optional PDF combines all regions in their review order, one map per page. Each map
is centred on the selected A4/A3 page with an 8 mm margin, preserving its proportions
without cropping or stretching. No additional text or decoration is added. PDF content
is raster imagery. There is no manual scale input: tile coverage and service visibility
are planned automatically from each region and the selected output dimensions.

The exporter combines outline and label sublayers from the same MapServer into one
request per tile and uses tiles up to 2048 pixels, respecting the server's image limits.
For large extents it reduces source-image DPI first while preserving the automatically
selected cadastral detail. Output sheets retain the chosen print DPI. The 600-request
setting is a preferred budget, not a hard limit: larger valid jobs stream all their tiles,
show their progress and can be cancelled. No region is silently cropped or tiles skipped.
Canvas and download size limits still apply.

The exporter reads the selected layers' published renderer and label definitions. On
services with dynamic-layer support it compensates label fonts and boundary widths for
the source-to-page reduction, so small detailed tiles do not produce microscopic text
and hairline boundaries. Layer expressions are preserved, text is dark with a white halo,
and boundary strokes have a minimum print width. Label-placement collision rules still
apply; a 34 km region on an A3 sheet cannot guarantee legible labels on every tiny parcel.
If a service cannot provide print styling and the reduction is substantial, export stops
with an explanation rather than producing an apparently blank cadastral sheet.

Each tile is requested as JSON metadata, followed by its image. Drawing uses the actual
returned extent and dimensions, not the requested bbox. Stale mapScale/rotation values
are removed, and mismatched spatial references stop the export. This avoids exporter-side
stretching or offsets, but does not correct differences between source datasets or an
incorrect shapefile .prj. The manifest records requested and returned tile extents, scale,
source DPI, automatic per-region print/service scales and symbol adjustment for diagnosis. Source image URLs/tokens are not recorded.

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
The proxy's responses must allow the child app's hosted origin through CORS. The supplied
proxy returned Access-Control-Allow-Origin for https://anup39.github.io during a metadata
check, but its response contained 403 / GWM_0003 permission denied. That is an access issue,
not evidence of a CORS rejection. Check item sharing, allowed referrers and whether the
stored account can read the service. A private item may require ArcGIS Online OAuth user
sign-in; stored upstream credentials do not automatically grant access to every visitor.
Do not broaden sharing solely to suppress a sign-in error. No OAuth client ID has been
configured in this app yet. The original NSW token endpoint is no longer registered.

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
| print-rendering.mjs | Print label/stroke sizing and georeferenced image placement |
| image-formats.mjs | TIFF and JPEG encoding with print DPI |
| tile-export.mjs | Draw shapefile overlays and package ZIP downloads |
| tests/export.test.mjs | Functional checks for the exporter |
| .github/workflows/pages.yml | GitHub Pages deployment |
