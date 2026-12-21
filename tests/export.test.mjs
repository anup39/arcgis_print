import test from "node:test";
import assert from "node:assert/strict";
import { splitExtent, pageSize, detailTiles, iterateTiles } from "../regions.mjs";
import { encodeTIFF, encodeImage } from "../image-formats.mjs";
import { prepareExport, exportMaps, combineSources } from "../export-engine.mjs";
import { drawShapefile } from "../tile-export.mjs";
import { CONFIG, resolveMapService, CADASTRAL_SERVICE_URL, exportImageRequest } from "../config.mjs";
import { readFileSync } from "node:fs";
import { printSymbolFactor, selectedDefinitions, dynamicPrintLayers, imagePlacement, automaticServiceScale, mapImageDimensions, pdfImagePlacement } from "../print-rendering.mjs";

const extent = { xmin: 10, ymin: 20, xmax: 3010, ymax: 6020, spatialReference: { wkid: 3857 } };
test("widget uses only outline 23 and labels 1 from the shared MapServer", () => {
  const outline = resolveMapService(CONFIG.outline), labels = resolveMapService(CONFIG.labels);
  assert.equal(outline.url, labels.url);
  assert.equal(outline.url, CADASTRAL_SERVICE_URL);
  assert.ok(outline.url.startsWith("https://utility.arcgis.com/usrsvcs/"));
  assert.deepEqual(CONFIG.tokenServers, []);
  assert.ok(outline.url.endsWith("/MapServer"));
  assert.deepEqual(outline.sublayerIds, [23]);
  assert.deepEqual(labels.sublayerIds, [1]);
  assert.throws(() => resolveMapService({ url: "https://example.test/MapServer/1?token=secret" }));
});

test("proxy exports keep raw images behind the proxy even when href points to NSW", () => {
  const query = { f: "json", bbox: "1,2,3,4", dynamicLayers: "[]" };
  const result = exportImageRequest(CADASTRAL_SERVICE_URL, "https://spatial.industry.nsw.gov.au/arcgisoutput/image.png", query);
  assert.equal(result.url, CADASTRAL_SERVICE_URL + "/export");
  assert.equal(result.query.f, "image");
  assert.equal(result.query.bbox, query.bbox);
  assert.equal(query.f, "json");
  assert.equal(exportImageRequest("https://example.test/MapServer", "https://example.test/image.png", query).url, "https://example.test/image.png");
});

test("map-first widget retains export controls and starts over Sydney", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const app = readFileSync(new URL("../app.mjs", import.meta.url), "utf8");
  const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((match) => match[1]));
  for (const match of app.matchAll(/\$\("([^"]+)"\)/g)) assert.ok(ids.has(match[1]), `Missing control: ${match[1]}`);
  assert.ok(!html.includes("Add map layers"));
  for (const id of ["paper", "orientation", "dpi"]) assert.ok(ids.has(id));
  assert.ok(!ids.has("map-title"));
  assert.ok(!ids.has("outline-url"));
  assert.ok(!ids.has("detail-scale"));
  assert.ok(!ids.has("use-scale"));
  assert.ok(!ids.has("fit"));
  assert.ok(!ids.has("compact"));
  assert.ok(html.indexOf('class="preview"') < html.indexOf('class="controls"'));
  assert.ok(html.includes('center="151.2093,-33.8688"'));
});
test("1–3 regions cover bounds without gaps or overlap, in both directions", () => {
  for (const direction of ["vertical", "horizontal", "auto"]) for (const count of [1, 2, 3]) {
    const regions = splitExtent(extent, count, direction);
    assert.equal(regions.length, count);
    const area = regions.reduce((sum, e) => sum + (e.xmax - e.xmin) * (e.ymax - e.ymin), 0);
    assert.equal(area, 18_000_000);
    for (let i = 1; i < count; i++) {
      if (direction === "vertical") assert.equal(regions[i - 1].xmax, regions[i].xmin);
      else assert.equal(regions[i - 1].ymin, regions[i].ymax);
    }
    assert.equal(Math.min(...regions.map((r) => r.xmin)), extent.xmin);
    assert.equal(Math.max(...regions.map((r) => r.xmax)), extent.xmax);
    assert.equal(Math.min(...regions.map((r) => r.ymin)), extent.ymin);
    assert.equal(Math.max(...regions.map((r) => r.ymax)), extent.ymax);
  }
  assert.throws(() => splitExtent(extent, 4));
});

test("print dimensions and fixed-detail tiles retain map scale at region edges", () => {
  const page = pageSize("a3", "landscape", 300);
  assert.equal(page.width, 4961); assert.equal(page.height, 3508);
  const plan = detailTiles(extent, 1, 1024);
  const tiles = [...iterateTiles(plan)];
  assert.equal(tiles.length, 18);
  assert.equal(tiles[1].extent.xmin, tiles[0].extent.xmax);
  assert.equal(tiles[3].extent.ymax, tiles[0].extent.ymin);
  assert.ok(tiles.every((t) => t.width === 1024 && t.height === 1024));
  assert.ok(tiles.at(-1).extent.xmax >= extent.xmax);
  assert.ok(tiles.at(-1).extent.ymin <= extent.ymin);
});

test("map-only images have the region aspect ratio and PDF pages centre them without stretching", () => {
  for (const orientation of ["landscape", "portrait"]) {
    const page = pageSize("a3", orientation, 300);
    for (const region of [extent, { ...extent, xmax: extent.xmin + 12000 }]) {
      const image = mapImageDimensions(page, region);
      assert.ok(image.width <= page.width && image.height <= page.height);
      const expectedRatio = (region.xmax - region.xmin) / (region.ymax - region.ymin);
      assert.ok(Math.abs(image.width / image.height - expectedRatio) < .001);
      const pdf = pdfImagePlacement(image.width, image.height, page);
      assert.ok(pdf.x >= 8 - 1e-9 && pdf.y >= 8 - 1e-9);
      assert.ok(Math.abs(pdf.width / pdf.height - image.width / image.height) < 1e-9);
      assert.ok(Math.abs(pdf.x * 2 + pdf.width - page.widthMM) < 1e-9);
      assert.ok(Math.abs(pdf.y * 2 + pdf.height - page.heightMM) < 1e-9);
    }
  }
});

test("TIFF has decodable RGB pixel strips and physical print resolution", async () => {
  const blob = encodeTIFF(new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 128]), 2, 1, 300);
  const buffer = await blob.arrayBuffer(), v = new DataView(buffer), data = new Uint8Array(buffer);
  assert.equal(v.getUint16(0, true), 0x4949); assert.equal(v.getUint16(2, true), 42);
  const ifd = v.getUint32(4, true), n = v.getUint16(ifd, true), entries = new Map();
  for (let i = 0; i < n; i++) {
    const p = ifd + 2 + i * 12;
    entries.set(v.getUint16(p, true), { type: v.getUint16(p + 2, true), count: v.getUint32(p + 4, true), value: v.getUint32(p + 8, true) });
  }
  assert.equal(entries.get(256).value, 2); assert.equal(entries.get(257).value, 1);
  assert.equal(entries.get(259).value, 1); assert.equal(entries.get(262).value, 2);
  assert.equal(entries.get(277).value, 3); assert.equal(entries.get(279).value, 6);
  assert.equal(v.getUint32(entries.get(282).value, true), 300);
  assert.equal(v.getUint32(entries.get(283).value + 4, true), 1);
  assert.deepEqual([...data.slice(entries.get(273).value)], [255, 0, 0, 127, 127, 255]);
});

test("JPEG DPI metadata is inserted or updated correctly", async () => {
  for (const input of [new Uint8Array([255, 216, 255, 217]), new Uint8Array([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 255, 217])]) {
    const canvas = { toBlob(callback) { callback(new Blob([input], { type: "image/jpeg" })); } };
    const blob = await encodeImage(canvas, "jpg", 300);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    assert.equal(bytes[13], 1); assert.equal((bytes[14] << 8) | bytes[15], 300);
    assert.equal((bytes[16] << 8) | bytes[17], 300);
  }
});

test("export limits are checked before issuing network requests", () => {
  const options = { paper: "a3", orientation: "landscape", dpi: 300, format: "jpg" };
  const sources = [{ layer: { sourceJSON: { maxImageWidth: 512, maxImageHeight: 512 } } }];
  const prepared = prepareExport({ regions: [extent], options, sources });
  assert.equal(prepared.plans[0].size, 512);
  const huge = { ...extent, xmax: 10_000_000, ymax: 10_000_000 };
  const detailedSources = [{ layer: { sourceJSON: { minScale: 5000 } } }];
  const fullCoverage = prepareExport({ regions: [huge], options, sources: detailedSources });
  assert.ok(fullCoverage.total > CONFIG.preferredTileRequests);
  assert.ok(fullCoverage.warning.includes("All regions are retained"));
  assert.equal(fullCoverage.sourceDpi, 96);
  assert.throws(() => prepareExport({ regions: [extent], options: { ...options, dpi: 400 }, sources }), /too large/);
});

test("large-region regression is planned automatically with full tile coverage", () => {
  const region = { xmin: 0, ymin: 0, xmax: 132 * 1024, ymax: 79 * 1024, spatialReference: { wkid: 3857 } };
  assert.equal(detailTiles(region, 1, 1024).count * 2, 20856);
  const sources = [23, 1].map((id) => ({ layer: { url: "https://example.test/MapServer", sourceJSON: {} }, sublayerIds: [id] }));
  const prepared = prepareExport({ regions: [region], sources,
    options: { paper: "a3", orientation: "landscape", dpi: 300, format: "jpg" } });
  assert.ok(prepared.total <= 600);
  assert.equal(prepared.sources.length, 1);
  assert.deepEqual(prepared.sources[0].sublayerIds, [23, 1]);
  const plan = prepared.plans[0];
  const tiles = [...iterateTiles(plan)];
  assert.equal(tiles[0].extent.xmin, region.xmin);
  assert.equal(tiles[0].extent.ymax, region.ymax);
  assert.ok(tiles.at(-1).extent.xmax >= region.xmax);
  assert.ok(tiles.at(-1).extent.ymin <= region.ymin);
  assert.ok(plan.serviceScale > 0);
  assert.equal(prepared.warning, "");
  assert.equal(prepared.page.width, 4961);
  assert.deepEqual(sources[0].sublayerIds, [23]);
  assert.equal(combineSources(sources).length, 1);
});

test("shapefile styling applies to polygons, holes, lines and points", () => {
  const calls = [], values = {};
  const context = new Proxy(values, { get(target, key) { return key in target ? target[key] : (...args) => calls.push([key, ...args]); } });
  drawShapefile(context, [{ rings: [[[10, 20], [3010, 20], [3010, 6020], [10, 20]]] },
    { paths: [[[10, 20], [3010, 6020]]] }, { x: 1510, y: 3020 }], extent, 300, 600, 300,
  { stroke: "#00ff00", width: 3, fill: "#123456", fillOpacity: .2, pointSize: 8 });
  assert.equal(values.strokeStyle, "#00ff00"); assert.equal(values.lineWidth, 9.375);
  assert.ok(calls.some(([method, rule]) => method === "fill" && rule === "evenodd"));
  assert.ok(calls.some(([method, x, y]) => method === "arc" && x === 150 && y === 300));
});

test("print labels and outline widths stay readable after the reported ninefold reduction", () => {
  const factor = printSymbolFactor({ xmin: 0, xmax: 33843 }, 3677, 1.04, 122, 300);
  const original = { id: 1, drawingInfo: { renderer: { type: "simple", symbol: { type: "esriSLS", color: [180,180,180,255], width: .2 } },
    labelingInfo: [{ labelExpression: "[LOT]", symbol: { type: "esriTS", font: { size: 8 }, color: [0,0,0,255] } }] } };
  const [dynamic] = dynamicPrintLayers([original], factor);
  const sourceTextPixels = dynamic.drawingInfo.labelingInfo[0].symbol.font.size * 122 / 72;
  const destinationPixelsPerSourcePixel = 1.04 * 3677 / 33843;
  assert.ok(Math.abs(sourceTextPixels * destinationPixelsPerSourcePixel - 8 * 300 / 72) < .00001);
  assert.equal(dynamic.drawingInfo.showLabels, true);
  assert.equal(dynamic.drawingInfo.scaleSymbols, false);
  assert.equal(original.drawingInfo.labelingInfo[0].symbol.font.size, 8);
  assert.ok(dynamic.drawingInfo.renderer.symbol.width > original.drawingInfo.renderer.symbol.width);
  const combined = combineSources([
    { layer: { url: "same" }, sublayerIds: [23], printDefinitions: [{ id: 23 }] },
    { layer: { url: "same" }, sublayerIds: [1], printDefinitions: [{ id: 1 }] },
  ]);
  assert.deepEqual(combined[0].printDefinitions.map((item) => item.id), [1, 23]);
});

test("automatic planning uses each region and service label visibility, without manual scale", () => {
  const sources = [{ layer: { sourceJSON: {} }, scaleDefinitions: [
    { id: 1, minScale: 50000, drawingInfo: { labelingInfo: [{ minScale: 10000, maxScale: 0 }] } },
  ] }];
  assert.equal(automaticServiceScale(100000, sources), 9900);
  assert.equal(automaticServiceScale(5000, sources), 5000);
  const options = { paper: "a3", orientation: "landscape", dpi: 300, format: "jpg" };
  const regions = [extent, { ...extent, xmax: extent.xmin + 600, ymax: extent.ymin + 1200 }];
  const fitted = prepareExport({ regions, options, sources: [{ layer: { sourceJSON: {} } }] });
  assert.ok(fitted.plans[0].resolution > fitted.plans[1].resolution);
  assert.equal(fitted.sourceDpi, 300);
  assert.ok(!("detailScale" in CONFIG.exportDefaults));
});

test("server-returned extent controls alignment and spatial-reference mismatches stop export", () => {
  const region = { xmin: 100, ymin: 200, xmax: 1100, ymax: 1200, spatialReference: { wkid: 102100 } };
  const frame = { x: 10, y: 20, width: 500, height: 500 };
  const placement = imagePlacement({ xmin: 50, ymin: 150, xmax: 650, ymax: 750, spatialReference: { wkid: 3857 } }, region, frame);
  assert.deepEqual(placement, { x: -15, y: 245, width: 300, height: 300 });
  assert.throws(() => imagePlacement({ xmin: 1, ymin: 2, xmax: 3, ymax: 4, spatialReference: { wkid: 4326 } }, region, frame), /spatial reference/);
});

test("selected group sublayers expand without exporting unrelated layers", () => {
  const definitions = [{ id: 1, subLayers: [{ id: 2 }, { id: 3 }] },
    { id: 2, minScale: 25000, maxScale: 0 }, { id: 3, minScale: 0, maxScale: 10000 }, { id: 23 }];
  assert.deepEqual(selectedDefinitions(definitions, [1], 5000).map((item) => item.id), [2]);
  assert.throws(() => selectedDefinitions(definitions, [99], 5000), /missing/);
});

test("three-region export renders layered sheets, emits TIFFs and stops on cancellation", async () => {
  const originalDocument = globalThis.document, originalBitmap = globalThis.createImageBitmap;
  const drawing = [];
  globalThis.document = { createElement() {
    const context = new Proxy({}, { get: (target, method) => method in target ? target[method] : (...args) => drawing.push([method, ...args]) });
    context.getImageData = () => ({ data: new Uint8ClampedArray(canvas.width * canvas.height * 4).fill(255) });
    const canvas = { width: 0, height: 0, getContext: () => context };
    return canvas;
  } };
  globalThis.createImageBitmap = async () => ({ width: 2048, height: 2048, close() {} });
  const requests = [];
  const request = async (url, options) => {
    requests.push([url, options.query]);
    if (url.endsWith("/layers")) return { data: { layers: [{ id: 23 }, { id: 1 }] } };
    if (url.endsWith("/export")) {
      const [xmin, ymin, xmax, ymax] = options.query.bbox.split(",").map(Number);
      return { data: { href: `https://example.test/images/${requests.length}.png`, width: 2048, height: 2048,
        extent: { xmin: xmin - 25, ymin, xmax: xmax + 25, ymax, spatialReference: { wkid: 3857 } } } };
    }
    return { data: new Blob(["mock image"]) };
  };
  const sources = ["outline", "labels"].map((name, index) => ({ sublayerIds: [index ? 1 : 23], layer: { title: name, url: `https://example.test/${name}/MapServer`, sourceJSON: {}, createExportImageParameters() { return { dynamicLayers: [{ id: 99 }], mapScale: 123456 }; } } }));
  const options = { title: "Test maps", paper: "a4", orientation: "landscape", dpi: 150, format: "tif", includePDF: false, style: { stroke: "red", width: 2 } };
  try {
    const result = await exportMaps({ request, Extent: { fromJSON: (e) => e }, regions: splitExtent(extent, 3), sources,
      geometries: [], options, signal: new AbortController().signal, onProgress() {} });
    assert.equal(result.artifacts.length, 3);
    assert.deepEqual(result.artifacts.map((a) => a.name), ["region_1.tif", "region_2.tif", "region_3.tif"]);
    assert.equal(result.manifest.regions.length, 3);
    const exports = requests.filter(([url]) => url.endsWith("/export"));
    assert.equal(requests.length, 14);
    assert.equal(exports.length, 6);
    assert.ok(exports[0][0].includes("outline")); assert.ok(exports[1][0].includes("labels"));
    assert.equal(exports[0][1].dpi, 150); assert.equal(exports[0][1].f, "json");
    assert.equal(exports[0][1].layers, "show:23");
    assert.equal(exports[1][1].layers, "show:1");
    assert.equal(exports[0][1].dynamicLayers, undefined);
    assert.equal(exports[0][1].mapScale, undefined);
    const firstRegion = result.manifest.regions[0];
    const actual = firstRegion.imageTiles[0].returnedExtent;
    const expected = imagePlacement(actual, firstRegion.extent, firstRegion.mapFramePixels);
    const firstDraw = drawing.find(([method]) => method === "drawImage");
    assert.deepEqual(firstDraw.slice(2), [expected.x, expected.y, expected.width, expected.height]);
    assert.ok(drawing.some(([method]) => method === "clip"));
    assert.ok(!drawing.some(([method]) => method === "fillText" || method === "strokeRect"));
    for (const region of result.manifest.regions) {
      assert.equal(region.mapFramePixels.x, 0); assert.equal(region.mapFramePixels.y, 0);
      assert.equal(region.mapFramePixels.width, region.width);
      assert.equal(region.mapFramePixels.height, region.height);
    }
    assert.equal(result.zip.type, "application/zip");
    const controller = new AbortController(); controller.abort();
    await assert.rejects(exportMaps({ request, Extent: { fromJSON: (e) => e }, regions: [extent], sources,
      geometries: [], options, signal: controller.signal, onProgress() {} }), { name: "AbortError" });
    assert.equal(requests.length, 14);
  } finally { globalThis.document = originalDocument; globalThis.createImageBitmap = originalBitmap; }
});
