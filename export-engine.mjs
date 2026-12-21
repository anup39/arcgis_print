import { detailTiles, iterateTiles, pageSize } from "./regions.mjs";
import { drawShapefile, makeZip } from "./tile-export.mjs";
import { encodeImage } from "./image-formats.mjs";
import { CONFIG } from "./config.mjs";

export function combineSources(sources) {
  const combined = [];
  for (const source of sources) {
    const existing = source.sublayerIds && combined.find((item) => item.layer.url === source.layer.url && item.sublayerIds);
    if (existing) existing.sublayerIds = [...new Set([...existing.sublayerIds, ...source.sublayerIds])];
    else combined.push({ ...source, sublayerIds: source.sublayerIds ? [...source.sublayerIds] : null });
  }
  return combined;
}

export function prepareExport({ regions, options, sources, resolution }) {
  const page = pageSize(options.paper, options.orientation, options.dpi);
  if (page.width * page.height > CONFIG.maxPagePixels) throw new Error("This paper/DPI combination is too large. Choose 300 or 150 DPI.");
  sources = combineSources(sources);
  if (!sources.length) throw new Error("No map layers are available to export.");
  const tileSize = Math.max(1, Math.min(2048, ...sources.flatMap(({ layer }) =>
    [layer.sourceJSON?.maxImageWidth || 2048, layer.sourceJSON?.maxImageHeight || 2048])));
  const makePlans = (value) => regions.map((extent) => detailTiles(extent, value, tileSize));
  const count = (plans) => plans.reduce((sum, plan) => sum + plan.count * sources.length, 0);
  let sourceDpi = options.dpi, effectiveResolution = resolution;
  let plans = makePlans(effectiveResolution), total = count(plans);
  // Lower source DPI and increase map units/pixel together to preserve the service's
  // label scale. The output canvas and shapefile still use the chosen print DPI.
  while (total > CONFIG.maxTiles && sourceDpi > 96) {
    sourceDpi = Math.max(96, Math.floor(sourceDpi * .8));
    effectiveResolution = resolution * options.dpi / sourceDpi;
    plans = makePlans(effectiveResolution); total = count(plans);
  }
  const scalePreservingResolution = effectiveResolution;
  // Very large areas still need an overview scale. Record and disclose this change.
  for (let attempt = 0; total > CONFIG.maxTiles && attempt < 40; attempt++) {
    effectiveResolution *= Math.max(1.05, Math.sqrt(total / CONFIG.maxTiles) * 1.02);
    plans = makePlans(effectiveResolution); total = count(plans);
  }
  if (total > CONFIG.maxTiles) throw new Error("Could not plan this extent within the export budget.");
  const scaleFactor = effectiveResolution / scalePreservingResolution;
  const effectiveDetailScale = options.detailScale ? options.detailScale * scaleFactor : null;
  const warning = scaleFactor > 1.000001
    ? `Large area: cadastral detail adjusted to approximately 1:${Math.round(effectiveDetailScale || 0).toLocaleString()}. Some labels may be hidden by the service's scale rules.`
    : "";
  if (options.format === "tif" && page.width * page.height * 3 * regions.length > CONFIG.maxDownloadBytes) {
    throw new Error("These TIFF sheets exceed the download size limit. Choose JPG, A4 or a lower DPI.");
  }
  return { page, plans, total, sources, sourceDpi, effectiveResolution, effectiveDetailScale, warning };
}

function pageFrame(page, extent, dpi) {
  const unit = dpi / 96, margin = 25 * unit, top = 76 * unit, bottom = 57 * unit;
  const availableW = page.width - 2 * margin, availableH = page.height - top - bottom;
  const aspect = (extent.xmax - extent.xmin) / (extent.ymax - extent.ymin);
  let width = availableW, height = width / aspect;
  if (height > availableH) { height = availableH; width = height * aspect; }
  return { x: (page.width - width) / 2, y: top + (availableH - height) / 2, width, height, unit, margin };
}

function drawFurniture(context, page, frame, extent, index, count, options, sources) {
  const u = frame.unit;
  context.fillStyle = "#18342f";
  context.font = `600 ${22 * u}px Arial`;
  context.fillText(options.title || "Crown public road", frame.margin, 35 * u, page.width - 2 * frame.margin);
  context.font = `${11 * u}px Arial`;
  context.fillStyle = "#53665c";
  context.fillText(`Region ${index + 1} of ${count}  •  ${options.paper.toUpperCase()}  •  ${options.dpi} DPI`, frame.margin, 56 * u);
  context.strokeStyle = "#62766b"; context.lineWidth = u;
  context.strokeRect(frame.x, frame.y, frame.width, frame.height);
  const foot = page.height - 37 * u;
  context.strokeStyle = options.style.stroke; context.lineWidth = options.style.width * u;
  context.beginPath(); context.moveTo(frame.margin, foot); context.lineTo(frame.margin + 22 * u, foot); context.stroke();
  context.fillStyle = "#344b40"; context.font = `${10 * u}px Arial`;
  context.fillText("Uploaded shapefile", frame.margin + 30 * u, foot + 3 * u);
  const attributions = [...new Set(sources.map(({ layer }) => layer.sourceJSON?.copyrightText).filter(Boolean))].join("; ");
  context.fillText(attributions || "Cadastral data: NSW Crown Lands", frame.margin, page.height - 16 * u, page.width - 2 * frame.margin);
  context.textAlign = "right";
  context.fillText("North ↑  |  Preview basemap excluded", page.width - frame.margin, foot + 3 * u);
  context.textAlign = "left";
}

async function renderSheet({ request, Extent, extent, plan, page, sources, sourceDpi, geometries, options, signal, onTile }) {
  const canvas = document.createElement("canvas"); canvas.width = page.width; canvas.height = page.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Browser could not allocate the print canvas.");
  context.fillStyle = "white"; context.fillRect(0, 0, page.width, page.height);
  const frame = pageFrame(page, extent, options.dpi);
  try {
    context.save();
    context.beginPath(); context.rect(frame.x, frame.y, frame.width, frame.height); context.clip();
    // Draw each full layer before the next to preserve outline/label stacking.
    for (const { layer, sublayerIds } of sources) {
      for (const tile of iterateTiles(plan)) {
        signal.throwIfAborted();
        const tileExtent = Extent.fromJSON(tile.extent);
        const query = layer.createExportImageParameters(tileExtent, tile.width, tile.height, { dpi: sourceDpi });
        Object.assign(query, { f: "image", bbox: [tile.extent.xmin, tile.extent.ymin, tile.extent.xmax, tile.extent.ymax].join(","),
          bboxSR: JSON.stringify(extent.spatialReference), imageSR: JSON.stringify(extent.spatialReference),
          size: `${tile.width},${tile.height}`, dpi: sourceDpi, format: "png32", transparent: true });
        if (sublayerIds) {
          query.layers = `show:${sublayerIds.join(",")}`;
          // Explicit selection uses published symbology for every selected layer.
          // A dynamicLayers definition from the first source could omit the labels.
          delete query.dynamicLayers;
        }
        for (const key of Object.keys(query)) if (query[key] !== null && typeof query[key] === "object") query[key] = JSON.stringify(query[key]);
        const blob = (await request(layer.url + "/export", { query, responseType: "blob", signal })).data;
        let bitmap;
        try { bitmap = await createImageBitmap(blob); }
        catch { throw new Error(`${layer.title} returned no usable image. Check sign-in, CORS and the service export response.`); }
        try {
          if (bitmap.width !== tile.width || bitmap.height !== tile.height) throw new Error("The map service changed the requested image dimensions.");
          const x = frame.x + (tile.extent.xmin - extent.xmin) / (extent.xmax - extent.xmin) * frame.width;
          const y = frame.y + (extent.ymax - tile.extent.ymax) / (extent.ymax - extent.ymin) * frame.height;
          const w = plan.span / (extent.xmax - extent.xmin) * frame.width;
          const h = plan.span / (extent.ymax - extent.ymin) * frame.height;
          context.drawImage(bitmap, x, y, w, h);
        } finally { bitmap.close(); }
        onTile();
      }
    }
    context.translate(frame.x, frame.y);
    drawShapefile(context, geometries, extent, frame.width, frame.height, options.dpi, options.style);
    context.restore();
    return { canvas, frame };
  } catch (error) { canvas.width = canvas.height = 0; throw error; }
}

export async function exportMaps({ request, Extent, regions, sources, geometries, options, resolution, signal, onProgress }) {
  const prepared = prepareExport({ regions, options, sources, resolution });
  onProgress(`Preparing ${prepared.total} map tiles at ${prepared.sourceDpi} source DPI; output ${options.dpi} DPI.${prepared.warning ? " " + prepared.warning : ""}`, 0);
  let pdf = null;
  if (options.includePDF) {
    onProgress("Loading PDF tools…", 0);
    const { jsPDF } = await import("https://cdn.jsdelivr.net/npm/jspdf@3.0.4/+esm");
    signal.throwIfAborted();
    pdf = new jsPDF({ orientation: options.orientation, unit: "mm", format: options.paper, compress: true });
    pdf.setProperties({ title: options.title, subject: "Cadastral map regions" });
  }
  const files = [], artifacts = [];
  const manifest = { title: options.title, dpi: options.dpi, paper: options.paper, orientation: options.orientation,
    requestedDetailScale: options.detailScale, detailScale: prepared.effectiveDetailScale,
    sourceDpi: prepared.sourceDpi, tileRequests: prepared.total, warning: prepared.warning,
    style: options.style, spatialReference: regions[0].spatialReference, regions: [],
    note: "Print maps, not GeoTIFFs. Geographic extent applies to the map frame, not page margins. Source detail scale differs from printed scale." };
  let completed = 0, bytes = 0;
  const add = async (name, blob) => {
    bytes += blob.size;
    if (bytes > CONFIG.maxDownloadBytes) throw new Error("Download exceeds the browser limit. Reduce DPI or select JPG.");
    files.push({ name, data: new Uint8Array(await blob.arrayBuffer()) }); artifacts.push({ name, blob });
  };
  for (let index = 0; index < regions.length; index++) {
    signal.throwIfAborted();
    const extent = regions[index];
    const { canvas, frame } = await renderSheet({ request, Extent, extent, plan: prepared.plans[index], page: prepared.page,
      sources: prepared.sources, sourceDpi: prepared.sourceDpi, geometries, options, signal, onTile: () => {
        completed++; onProgress(`Rendering region ${index + 1} of ${regions.length}: tile ${completed} of ${prepared.total}`, completed / Math.max(1, prepared.total) * 85);
      } });
    try {
      drawFurniture(canvas.getContext("2d"), prepared.page, frame, extent, index, regions.length, options, sources);
      onProgress(`Encoding region ${index + 1}…`, 85 + index / regions.length * 10);
      const blob = await encodeImage(canvas, options.format, options.dpi);
      signal.throwIfAborted();
      await add(`region_${index + 1}.${options.format}`, blob);
      if (pdf) {
        if (index) pdf.addPage(options.paper, options.orientation);
        const jpeg = options.format === "jpg" ? blob : await encodeImage(canvas, "jpg", options.dpi);
        pdf.addImage(new Uint8Array(await jpeg.arrayBuffer()), "JPEG", 0, 0, prepared.page.widthMM, prepared.page.heightMM, `region_${index + 1}`, "FAST");
      }
      manifest.regions.push({ number: index + 1, extent, mapFramePixels: { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
        image: `region_${index + 1}.${options.format}`, width: canvas.width, height: canvas.height });
    } finally { canvas.width = canvas.height = 0; }
  }
  signal.throwIfAborted();
  if (pdf) await add("all_regions.pdf", pdf.output("blob"));
  files.push({ name: "manifest.json", data: JSON.stringify(manifest, null, 2) });
  onProgress("Packaging downloads…", 98);
  const zip = makeZip(files);
  signal.throwIfAborted();
  return { artifacts, zip, manifest };
}
