# Crown Lands cadastral export

Static frontend: upload zipped shapefiles, calculate their bounds, display cadastral data,
export detailed PNG tiles, stitch a combined image, and include the red shapefile overlay.
Tile images, world files and the manifest download in one ZIP.

## Run locally

Serve this folder with any static HTTP server (including VS Code Live Server), or run
`python server.py` and open <http://localhost:8000>. Python is only an optional preview;
the app has no Python dependency when hosted. Opening index.html via file:// is unsupported.

## GitHub Pages

Push the project to a GitHub repository. Under Settings → Pages, select **GitHub Actions**
as the source. The included workflow publishes only index.html, tile-export.mjs and
shapefile-local.mjs; it excludes the project PDF and other working files from the site.
Relative module paths work under a repository URL such as /print_export/.

## Browser processing

Shapefiles are parsed in the browser using shpjs 6.2.0, with no upload to ArcGIS Online.
Include the .shp, .shx, .dbf and .prj files in the ZIP. shpjs converts coordinates to WGS84;
the map then projects them into Web Mercator for display and exports. A missing .prj
is only valid for data already in WGS84 longitude/latitude. Unsupported projections
or missing projection information can prevent correct positioning.
Multiple shapefiles and multipart geometries are supported. Null geometries are skipped.
Attributes retain their original names as field aliases. Credentials are entered in the
ArcGIS sign-in dialog and are not hardcoded or saved by this app.

## Cadastral access and CORS

The app requests map metadata, tokens, exports and PNGs directly from the NSW service.
The service must permit this site's origin using CORS, including its token endpoint and
exported-image endpoint. For Pages, supply https://YOUR-ACCOUNT.github.io to the service
administrator (an origin has no repository path). A working sign-in does not alone
prove that the export-image endpoint permits CORS.

Frontend JavaScript cannot override a server's CORS policy. If the service blocks your
origin, cadastral loading/export cannot work in a frontend-only deployment until the
administrator changes that policy. No public proxy or browser security workaround is used.
Internet access is required for the ArcGIS SDK, shpjs CDN, basemap and cadastral service.

## Export

Load a shapefile, sign in, zoom to a scale where cadastral labels appear and click
**Use current map scale**, then **Export cadastral PNG tiles**. Exports cover the entire
shapefile extent, regardless of the current viewport. Browser image-size limits apply;
very large combined PNGs require a larger scale denominator or a smaller area.
Set print resolution to 300 DPI. Labels remain governed by the map service's rules.
