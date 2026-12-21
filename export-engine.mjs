import { detailTiles, iterateTiles, pageSize } from "./regions.mjs";
import { drawShapefile, makeZip } from "./tile-export.mjs";
import { encodeImage } from "./image-formats.mjs";
import { CONFIG } from "./config.mjs";
import { printSymbolFactor, selectedDefinitions, dynamicPrintLayers, imagePlacement, automaticServiceScale, mapImageDimensions, pdfImagePlacement } from "./print-rendering.mjs";

export function combineSources(sources) {
  const combined = [];
  for (const source of sources) {
    const existing = source.sublayerIds && combined.find((item) => item.layer.url === source.layer.url && item.sublayerIds);
    if (existing) {
      existing.sublayerIds = [...new Set([...existing.sublayerIds, ...source.sublayerIds])];
      // REST dynamicLayers lists the top layer first: label source above outline.
      existing.printDefinitions = [...(source.printDefinitions || []), ...(existing.printDefinitions || [])]
        .filter((item, i, all) => all.findIndex((other) => other.id === item.id) === i);
    } else combined.push({ ...source, sublayerIds: source.sublayerIds ? [...source.sublayerIds] : null });
  }
  return combined;
}

export function prepareExport({ regions, options, sources }) {
  const page = pageSize(options.paper, options.orientation, options.dpi);
  if (page.width * page.height > CONFIG.maxPagePixels) throw new Error("This paper/DPI combination is too large. Choose 300 or 150 DPI.");
  const regionScales = regions.map((extent) => {
    const frame = mapImageDimensions(page, extent);
    const printResolution = (extent.xmax - extent.xmin) / frame.width;
    const printScale = printResolution * options.dpi / .0254;
    return { printScale, serviceScale: automaticServiceScale(printScale, sources) };
  });
  sources = combineSources(sources);
  if (!sources.length) throw new Error("No map layers are available to export.");
  const tileSize = Math.max(1, Math.min(2048, ...sources.flatMap(({ layer }) =>
    [layer.sourceJSON?.maxImageWidth || 2048, layer.sourceJSON?.maxImageHeight || 2048])));
  const makePlans = (dpi) => regions.map((extent, index) => ({
    ...detailTiles(extent, regionScales[index].serviceScale * .0254 / dpi, tileSize),
    serviceScale: regionScales[index].serviceScale, printScale: regionScales[index].printScale,
  }));
  const count = (plans) => plans.reduce((sum, plan) => sum + plan.count * sources.length, 0);
  let sourceDpi = options.dpi;
  let plans = makePlans(sourceDpi), total = count(plans);
  // Lower source DPI and increase map units/pixel together to preserve the service's
  // label scale. The output canvas and shapefile still use the chosen print DPI.
  while (total > CONFIG.preferredTileRequests && sourceDpi > 96) {
    sourceDpi = Math.max(96, Math.floor(sourceDpi * .8));
    plans = makePlans(sourceDpi); total = count(plans);
  }
  if (!Number.isSafeInteger(total)) throw new Error("The region bounds or service visibility rules produce an invalid tile plan.");
  const warning = total > CONFIG.preferredTileRequests
    ? `Large export: ${total.toLocaleString()} map tile requests. All regions are retained; the export may take longer and can be cancelled.` : "";
  if (options.format === "tif" && page.width * page.height * 3 * regions.length > CONFIG.maxDownloadBytes) {
    throw new Error("These TIFF sheets exceed the download size limit. Choose JPG, A4 or a lower DPI.");
  }
  return { page, plans, total, sources, sourceDpi, regionScales, warning };
}

async function loadPrintDefinitions(request, sources, signal) {
  const metadata = new Map();
  const result = [];
  for (const source of sources) {
    if (source.sublayerIds) {
      if (!metadata.has(source.layer.url)) {
        const data = (await request(source.layer.url + "/layers", { query: { f: "json" }, responseType: "json", signal })).data;
        if (!Array.isArray(data.layers)) throw new Error("The map service did not return layer styles needed for readable printing.");
        metadata.set(source.layer.url, data.layers);
      }
      const definitions = selectedDefinitions(metadata.get(source.layer.url), source.sublayerIds);
      if (!definitions.length) throw new Error(`${source.layer.title} contains no printable layers.`);
      result.push({ ...source, scaleDefinitions: definitions,
        printDefinitions: source.layer.sourceJSON?.supportsDynamicLayers === true ? definitions : undefined });
    } else result.push(source);
  }
  return result;
}

async function renderSheet({ request, Extent, extent, plan, page, sources, sourceDpi, geometries, options, signal, onTile }) {
  const dimensions = mapImageDimensions(page, extent);
  const canvas = document.createElement("canvas"); canvas.width = dimensions.width; canvas.height = dimensions.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Browser could not allocate the print canvas.");
  context.fillStyle = "white"; context.fillRect(0, 0, canvas.width, canvas.height);
  const frame = { x: 0, y: 0, width: canvas.width, height: canvas.height };
  const imageTiles = [];
  try {
    context.save();
    context.beginPath(); context.rect(frame.x, frame.y, frame.width, frame.height); context.clip();
    // Draw each full layer before the next to preserve outline/label stacking.
    for (const { layer, sublayerIds, printDefinitions: allDefinitions } of sources) {
      const printDefinitions = allDefinitions?.filter((definition) =>
        (!definition.minScale || plan.serviceScale <= definition.minScale) && (!definition.maxScale || plan.serviceScale >= definition.maxScale));
      const factor = printSymbolFactor(extent, frame.width, plan.resolution, sourceDpi, options.dpi);
      if (factor > 1.5 && !printDefinitions?.length) {
        throw new Error(`${layer.title} cannot resize its print labels and outlines. Reduce the export area or use a service with dynamic-layer support.`);
      }
      for (const tile of iterateTiles(plan)) {
        signal.throwIfAborted();
        const tileExtent = Extent.fromJSON(tile.extent);
        const query = layer.createExportImageParameters(tileExtent, tile.width, tile.height, { dpi: sourceDpi });
        Object.assign(query, { f: "json", bbox: [tile.extent.xmin, tile.extent.ymin, tile.extent.xmax, tile.extent.ymax].join(","),
          bboxSR: JSON.stringify(extent.spatialReference), imageSR: JSON.stringify(extent.spatialReference),
          size: `${tile.width},${tile.height}`, dpi: sourceDpi, format: "png32", transparent: true });
        // A stale mapScale can make ArcGIS change the requested bbox. Do not carry
        // SDK-calculated scale/rotation into this explicitly georeferenced export.
        delete query.mapScale; delete query.scale; query.rotation = 0;
        if (printDefinitions?.length) {
          query.dynamicLayers = JSON.stringify(dynamicPrintLayers(printDefinitions, factor));
          delete query.layers;
        } else if (sublayerIds) {
          query.layers = `show:${sublayerIds.join(",")}`;
          // Explicit selection uses published symbology for every selected layer.
          // A dynamicLayers definition from the first source could omit the labels.
          delete query.dynamicLayers;
        }
        for (const key of Object.keys(query)) if (query[key] !== null && typeof query[key] === "object") query[key] = JSON.stringify(query[key]);
        const image = (await request(layer.url + "/export", { query, responseType: "json", signal })).data;
        if (image.error) throw new Error(image.error.message || "Map export failed.");
        if (!image.href || !image.extent || !(image.width > 0 && image.height > 0)) throw new Error("The service returned no image bounds; export stopped to prevent misalignment.");
        const position = imagePlacement(image.extent, extent, frame);
        const imageUrl = new URL(image.href, layer.url + "/");
        if (imageUrl.protocol !== "https:") throw new Error("The service returned an insecure image URL.");
        const blob = (await request(imageUrl.href, { responseType: "blob", signal })).data;
        let bitmap;
        try { bitmap = await createImageBitmap(blob); }
        catch { throw new Error(`${layer.title} returned no usable image. Check sign-in, CORS and the service export response.`); }
        try {
          if (bitmap.width !== image.width || bitmap.height !== image.height) throw new Error("The returned image size does not match its georeferencing metadata.");
          context.drawImage(bitmap, position.x, position.y, position.width, position.height);
        } finally { bitmap.close(); }
        imageTiles.push({ sublayerIds, row: tile.row, column: tile.column, requestedExtent: tile.extent,
          returnedExtent: image.extent, width: image.width, height: image.height, serverScale: image.scale,
          printSymbolsAdjusted: Boolean(printDefinitions?.length), symbolFactor: factor });
        onTile();
      }
    }
    context.translate(frame.x, frame.y);
    drawShapefile(context, geometries, extent, frame.width, frame.height, options.dpi, options.style);
    context.restore();
    return { canvas, frame, imageTiles };
  } catch (error) { canvas.width = canvas.height = 0; throw error; }
}

export async function exportMaps({ request, Extent, regions, sources, geometries, options, signal, onProgress }) {
  signal.throwIfAborted();
  onProgress("Reading cadastral print styles…", 0);
  sources = await loadPrintDefinitions(request, sources, signal);
  const prepared = prepareExport({ regions, options, sources });
  onProgress(`Preparing ${prepared.total} map tiles at ${prepared.sourceDpi} source DPI; output ${options.dpi} DPI.${prepared.warning ? " " + prepared.warning : ""}`, 0);
  let pdf = null;
  if (options.includePDF) {
    onProgress("Loading PDF tools…", 0);
    const { jsPDF } = await import("https://cdn.jsdelivr.net/npm/jspdf@3.0.4/+esm");
    signal.throwIfAborted();
    pdf = new jsPDF({ orientation: options.orientation, unit: "mm", format: options.paper, compress: true });
    pdf.setProperties({ title: "Map regions", subject: "Cadastral map regions" });
  }
  const files = [], artifacts = [];
  const manifest = { dpi: options.dpi, paper: options.paper, orientation: options.orientation,
    planning: "automatic from region bounds, print dimensions and service visibility",
    sourceDpi: prepared.sourceDpi, tileRequests: prepared.total, warning: prepared.warning,
    style: options.style, spatialReference: regions[0].spatialReference, regions: [],
    attribution: [...new Set(sources.map(({ layer }) => layer.sourceJSON?.copyrightText).filter(Boolean))],
    note: "Map-only images cropped to each region, not GeoTIFFs. PDF pages centre each image without distortion. Source detail scale differs from printed scale." };
  let completed = 0, bytes = 0;
  const add = async (name, blob) => {
    bytes += blob.size;
    if (bytes > CONFIG.maxDownloadBytes) throw new Error("Download exceeds the browser limit. Reduce DPI or select JPG.");
    files.push({ name, data: new Uint8Array(await blob.arrayBuffer()) }); artifacts.push({ name, blob });
  };
  for (let index = 0; index < regions.length; index++) {
    signal.throwIfAborted();
    const extent = regions[index];
    const { canvas, frame, imageTiles } = await renderSheet({ request, Extent, extent, plan: prepared.plans[index], page: prepared.page,
      sources: prepared.sources, sourceDpi: prepared.sourceDpi, geometries, options, signal, onTile: () => {
        completed++; onProgress(`Rendering region ${index + 1} of ${regions.length}: tile ${completed} of ${prepared.total}`, completed / Math.max(1, prepared.total) * 85);
      } });
    try {
      onProgress(`Encoding region ${index + 1}…`, 85 + index / regions.length * 10);
      const blob = await encodeImage(canvas, options.format, options.dpi);
      signal.throwIfAborted();
      await add(`region_${index + 1}.${options.format}`, blob);
      if (pdf) {
        if (index) pdf.addPage(options.paper, options.orientation);
        const jpeg = options.format === "jpg" ? blob : await encodeImage(canvas, "jpg", options.dpi);
        const placement = pdfImagePlacement(canvas.width, canvas.height, prepared.page);
        pdf.addImage(new Uint8Array(await jpeg.arrayBuffer()), "JPEG", placement.x, placement.y, placement.width, placement.height, `region_${index + 1}`, "FAST");
      }
      manifest.regions.push({ number: index + 1, extent, imageTiles, ...prepared.regionScales[index], mapFramePixels: { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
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
