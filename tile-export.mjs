// Pure helpers kept independent of ArcGIS for geometry and archive verification.
export function drawShapefile(context, geometries, extent, width, height, dpi = 300, style = {}) {
  const pixel = ([x, y]) => [
    (x - extent.xmin) * width / (extent.xmax - extent.xmin),
    (extent.ymax - y) * height / (extent.ymax - extent.ymin),
  ];
  context.save();
  context.strokeStyle = style.stroke || "red";
  context.fillStyle = style.stroke || "red";
  context.lineWidth = (style.width || 2) * dpi / 96;
  context.lineJoin = "round";
  for (const geometry of geometries) {
    if (geometry.rings || geometry.paths) {
      context.beginPath();
      for (const path of geometry.rings || geometry.paths) {
        if (!path.length) continue;
        context.moveTo(...pixel(path[0]));
        for (const point of path.slice(1)) context.lineTo(...pixel(point));
        if (geometry.rings) context.closePath();
      }
      if (geometry.rings && style.fillOpacity > 0) {
        context.save();
        context.fillStyle = style.fill || style.stroke || "red";
        context.globalAlpha = style.fillOpacity;
        context.fill("evenodd");
        context.restore();
      }
      context.stroke();
    } else {
      const points = geometry.points || (Number.isFinite(geometry.x) ? [[geometry.x, geometry.y]] : []);
      for (const point of points) {
        context.beginPath();
        context.arc(...pixel(point), (style.pointSize || 7) / 2 * dpi / 96, 0, Math.PI * 2);
        context.fill();
        context.stroke();
      }
    }
  }
  context.restore();
}

export function planTiles(extent, resolution, size = 1024) {
  if (!(Number.isFinite(resolution) && resolution > 0 && Number.isInteger(size) && size > 0)) {
    throw new Error("Invalid export resolution or tile size.");
  }
  const width = extent.xmax - extent.xmin;
  const height = extent.ymax - extent.ymin;
  if (!(width > 0 && height > 0 && Number.isFinite(width + height))) {
    throw new Error("The shapefile extent must have positive width and height.");
  }
  const pixelsX = Math.ceil(width / resolution);
  const pixelsY = Math.ceil(height / resolution);
  const columns = Math.ceil(pixelsX / size);
  const rows = Math.ceil(pixelsY / size);
  // Bound browser memory and request volume before allocating images.
  if (rows * columns > 1000 || pixelsX * pixelsY > 150_000_000) {
    throw new Error("Export is too large. Increase the scale denominator or use a smaller extent.");
  }
  const tiles = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const w = Math.min(size, pixelsX - column * size);
      const h = Math.min(size, pixelsY - row * size);
      const xmin = extent.xmin + column * size * resolution;
      const ymax = extent.ymax - row * size * resolution;
      tiles.push({ row, column, width: w, height: h,
        bbox: [xmin, ymax - h * resolution, xmin + w * resolution, ymax] });
    }
  }
  return { rows, columns, tiles, coverageExtent: { ...extent,
    xmax: extent.xmin + pixelsX * resolution, ymin: extent.ymax - pixelsY * resolution } };
}

export function worldFile(extent, width, height) {
  const x = (extent.xmax - extent.xmin) / width;
  const y = (extent.ymax - extent.ymin) / height;
  return [x, 0, 0, -y, extent.xmin + x / 2, extent.ymax - y / 2].join("\n") + "\n";
}

// ZIP "store" method: PNG data is already compressed; no external library needed.
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  return value >>> 0;
});
export function makeZip(files) {
  const encoder = new TextEncoder();
  const chunks = [], directory = [];
  let offset = 0, directorySize = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = typeof file.data === "string" ? encoder.encode(file.data) : file.data;
    let crc = 0xffffffff;
    for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
    crc = (crc ^ 0xffffffff) >>> 0;
    const header = new Uint8Array(30 + name.length);
    const h = new DataView(header.buffer);
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true);
    h.setUint16(6, 0x800, true); h.setUint16(12, 33, true);
    h.setUint32(14, crc, true); h.setUint32(18, data.length, true);
    h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
    header.set(name, 30);
    chunks.push(header, data);
    const entry = new Uint8Array(46 + name.length);
    const d = new DataView(entry.buffer);
    d.setUint32(0, 0x02014b50, true); d.setUint16(4, 20, true); d.setUint16(6, 20, true);
    d.setUint16(8, 0x800, true); d.setUint16(14, 33, true);
    d.setUint32(16, crc, true); d.setUint32(20, data.length, true);
    d.setUint32(24, data.length, true); d.setUint16(28, name.length, true);
    d.setUint32(42, offset, true); entry.set(name, 46);
    directory.push(entry); directorySize += entry.length;
    offset += header.length + data.length;
  }
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, directorySize, true); e.setUint32(16, offset, true);
  return new Blob([...chunks, ...directory, end], { type: "application/zip" });
}
