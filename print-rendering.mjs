// Keep map-service symbology readable after detailed tiles are reduced onto paper.
export function mapImageDimensions(page, extent) {
  const aspect = (extent.xmax - extent.xmin) / (extent.ymax - extent.ymin);
  if (!(Number.isFinite(aspect) && aspect > 0)) throw new Error("Invalid map extent.");
  let width = page.width, height = width / aspect;
  if (height > page.height) { height = page.height; width = height * aspect; }
  return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
}

export function pdfImagePlacement(width, height, page, margin = 8) {
  const availableW = page.widthMM - 2 * margin, availableH = page.heightMM - 2 * margin;
  const factor = Math.min(availableW / width, availableH / height);
  const w = width * factor, h = height * factor;
  return { x: (page.widthMM - w) / 2, y: (page.heightMM - h) / 2, width: w, height: h };
}

export function printSymbolFactor(extent, frameWidth, resolution, sourceDpi, outputDpi) {
  const destinationResolution = (extent.xmax - extent.xmin) / frameWidth;
  return Math.max(1, destinationResolution / resolution * outputDpi / sourceDpi);
}

function printSymbol(value, factor) {
  if (!value || typeof value !== "object") return value;
  const copy = structuredClone(value);
  function visit(item) {
    if (!item || typeof item !== "object") return;
    if (item.type === "esriSLS") {
      item.width = Math.max(.6, Number(item.width) || 0) * factor;
      item.color = [55, 55, 55, 255];
    }
    if (item.type === "esriTS") {
      item.font = { ...(item.font || {}), size: Math.max(8, Number(item.font?.size) || 8) * factor };
      item.color = [25, 25, 25, 255];
      item.haloColor = [255, 255, 255, 255];
      item.haloSize = .7 * factor;
    }
    for (const [key, child] of Object.entries(item)) if (key !== "font") {
      if (Array.isArray(child)) child.forEach(visit);
      else if (child && typeof child === "object") visit(child);
    }
  }
  visit(copy);
  return copy;
}

export function selectedDefinitions(definitions, ids, scale) {
  const byId = new Map(definitions.map((definition) => [definition.id, definition]));
  const selected = new Map();
  function add(id, stack = new Set()) {
    if (stack.has(id)) throw new Error("The map service contains a circular layer group.");
    const definition = byId.get(id);
    if (!definition) throw new Error(`Map sublayer ${id} is missing from the service metadata.`);
    const children = definition.subLayers || definition.subLayerIds;
    if (children?.length) {
      const next = new Set(stack); next.add(id);
      for (const child of children) add(typeof child === "number" ? child : child.id, next);
    } else {
      if (scale && ((definition.minScale && scale > definition.minScale) || (definition.maxScale && scale < definition.maxScale))) return;
      selected.set(id, definition);
    }
  }
  ids.forEach((id) => add(id));
  return [...selected.values()];
}

// Pick the closest scale to the fitted print sheet at which each requested
// source has a published layer/label class available. No preview zoom is used.
export function automaticServiceScale(target, sources) {
  let allowed = [[1, Infinity]];
  const interval = (...items) => {
    const low = Math.max(1, ...items.map((item) => Number(item?.maxScale) || 0));
    const high = Math.min(Infinity, ...items.map((item) => Number(item?.minScale) || Infinity));
    return low <= high ? [low, high] : null;
  };
  for (const source of sources) {
    const definitions = source.scaleDefinitions || source.printDefinitions || [];
    const ranges = definitions.length ? definitions.flatMap((definition) => {
      const labels = definition.drawingInfo?.labelingInfo;
      return (labels?.length ? labels : [null]).map((label) => interval(source.layer.sourceJSON, definition, label)).filter(Boolean);
    }) : [interval(source.layer.sourceJSON)].filter(Boolean);
    allowed = allowed.flatMap(([a, b]) => ranges.map(([c, d]) => [Math.max(a, c), Math.min(b, d)]).filter(([low, high]) => low <= high));
    if (!allowed.length) throw new Error("The selected cadastral layers have no shared published visibility range. Check their layer settings.");
  }
  const candidates = allowed.map(([low, high]) => {
    let value = Math.max(low, Math.min(high, target));
    // Stay slightly inside a scale boundary to tolerate server rounding.
    if (value === high && Number.isFinite(high) && high > low) value = Math.max(low, high * .99);
    if (value === low && low > 1 && high > low) value = Math.min(high, low * 1.01);
    return value;
  });
  return candidates.sort((a, b) => Math.abs(Math.log(a / target)) - Math.abs(Math.log(b / target)))[0];
}

export function dynamicPrintLayers(definitions, factor) {
  return definitions.map((definition) => {
    const drawingInfo = printSymbol(definition.drawingInfo || {}, factor);
    drawingInfo.scaleSymbols = false;
    drawingInfo.transparency = 0;
    if (drawingInfo.labelingInfo?.length) drawingInfo.showLabels = true;
    return { id: definition.id, source: { type: "mapLayer", mapLayerId: definition.id }, drawingInfo,
      ...(definition.definitionExpression ? { definitionExpression: definition.definitionExpression } : {}) };
  });
}

export function imagePlacement(imageExtent, regionExtent, frame) {
  const values = [imageExtent.xmin, imageExtent.ymin, imageExtent.xmax, imageExtent.ymax];
  if (!values.every(Number.isFinite) || !(imageExtent.xmax > imageExtent.xmin && imageExtent.ymax > imageExtent.ymin)) {
    throw new Error("The service returned invalid image bounds.");
  }
  const imageSR = imageExtent.spatialReference;
  const canonical = (sr) => { const id = sr?.latestWkid || sr?.wkid; return [102100, 102113, 900913].includes(id) ? 3857 : id; };
  if (imageSR && canonical(imageSR) !== canonical(regionExtent.spatialReference)) {
    throw new Error("The service returned an unexpected spatial reference; image placement was stopped.");
  }
  const xScale = frame.width / (regionExtent.xmax - regionExtent.xmin);
  const yScale = frame.height / (regionExtent.ymax - regionExtent.ymin);
  return {
    x: frame.x + (imageExtent.xmin - regionExtent.xmin) * xScale,
    y: frame.y + (regionExtent.ymax - imageExtent.ymax) * yScale,
    width: (imageExtent.xmax - imageExtent.xmin) * xScale,
    height: (imageExtent.ymax - imageExtent.ymin) * yScale,
  };
}
