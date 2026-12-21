export function splitExtent(extent, count, direction = "auto") {
  if (![1, 2, 3].includes(count)) throw new Error("Choose between 1 and 3 regions.");
  if (!["auto", "vertical", "horizontal"].includes(direction)) throw new Error("Invalid split direction.");
  const w = extent.xmax - extent.xmin, h = extent.ymax - extent.ymin;
  if (!(w > 0 && h > 0 && Number.isFinite(w + h))) throw new Error("The extent must have positive width and height.");
  const vertical = direction === "vertical" || (direction === "auto" && w >= h);
  return Array.from({ length: count }, (_, i) => ({ ...extent,
    xmin: vertical ? extent.xmin + w * i / count : extent.xmin,
    xmax: vertical ? extent.xmin + w * (i + 1) / count : extent.xmax,
    ymin: vertical ? extent.ymin : extent.ymax - h * (i + 1) / count,
    ymax: vertical ? extent.ymax : extent.ymax - h * i / count,
  }));
}

// Expand around the region to fit the print frame; never crop the approved area.
export function fitExtent(extent, width, height) {
  const w = extent.xmax - extent.xmin, h = extent.ymax - extent.ymin;
  const ratio = width / height;
  const expandedW = Math.max(w, h * ratio), expandedH = Math.max(h, w / ratio);
  const x = (extent.xmin + extent.xmax) / 2, y = (extent.ymin + extent.ymax) / 2;
  return { ...extent, xmin: x - expandedW / 2, xmax: x + expandedW / 2,
    ymin: y - expandedH / 2, ymax: y + expandedH / 2 };
}

export function pageSize(paper, orientation, dpi) {
  if (![150, 300, 400].includes(dpi)) throw new Error("Choose a supported output DPI.");
  if (!["a4", "a3"].includes(paper) || !["portrait", "landscape"].includes(orientation)) throw new Error("Invalid paper size.");
  let [widthMM, heightMM] = paper === "a3" ? [297, 420] : [210, 297];
  if (orientation === "landscape") [widthMM, heightMM] = [heightMM, widthMM];
  return { width: Math.round(widthMM / 25.4 * dpi), height: Math.round(heightMM / 25.4 * dpi), widthMM, heightMM };
}

// Fixed-detail tiles: every source request uses the selected ground resolution.
// Edge tiles retain full size to avoid tiny requests changing server label scale.
export function detailTiles(extent, resolution, size = 1024) {
  if (!(Number.isFinite(resolution) && resolution > 0)) throw new Error("Invalid detail scale.");
  const span = resolution * size;
  const columns = Math.ceil((extent.xmax - extent.xmin) / span);
  const rows = Math.ceil((extent.ymax - extent.ymin) / span);
  return { rows, columns, count: rows * columns, span, size, extent, resolution };
}

export function* iterateTiles(plan) {
  for (let row = 0; row < plan.rows; row++) for (let column = 0; column < plan.columns; column++) {
    const xmin = plan.extent.xmin + column * plan.span;
    const ymax = plan.extent.ymax - row * plan.span;
    yield { row, column, width: plan.size, height: plan.size,
      extent: { ...plan.extent, xmin, xmax: xmin + plan.span, ymax, ymin: ymax - plan.span } };
  }
}
