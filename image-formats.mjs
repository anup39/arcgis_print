// Baseline uncompressed RGB TIFF. Resolution tags encode the selected print DPI.
// This is a map image, not a GeoTIFF; geographic bounds are in manifest.json.
export function encodeTIFF(rgba, width, height, dpi = 300) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || rgba.length !== width * height * 4) {
    throw new Error("Invalid TIFF pixel data.");
  }
  const entries = 13, ifdEnd = 8 + 2 + entries * 12 + 4;
  const bitsOffset = ifdEnd, xResOffset = bitsOffset + 6, yResOffset = xResOffset + 8;
  const pixelsOffset = yResOffset + 8, byteCount = width * height * 3;
  const result = new Uint8Array(pixelsOffset + byteCount);
  const view = new DataView(result.buffer);
  result.set([0x49, 0x49]); view.setUint16(2, 42, true); view.setUint32(4, 8, true);
  view.setUint16(8, entries, true);
  let position = 10;
  const entry = (tag, type, count, value) => {
    view.setUint16(position, tag, true); view.setUint16(position + 2, type, true);
    view.setUint32(position + 4, count, true);
    if (type === 3 && count === 1) view.setUint16(position + 8, value, true);
    else view.setUint32(position + 8, value, true);
    position += 12;
  };
  entry(256, 4, 1, width); entry(257, 4, 1, height);
  entry(258, 3, 3, bitsOffset); entry(259, 3, 1, 1); entry(262, 3, 1, 2);
  entry(273, 4, 1, pixelsOffset); entry(277, 3, 1, 3); entry(278, 4, 1, height);
  entry(279, 4, 1, byteCount); entry(282, 5, 1, xResOffset); entry(283, 5, 1, yResOffset);
  entry(284, 3, 1, 1); entry(296, 3, 1, 2);
  for (let i = 0; i < 3; i++) view.setUint16(bitsOffset + i * 2, 8, true);
  for (const offset of [xResOffset, yResOffset]) {
    view.setUint32(offset, dpi, true); view.setUint32(offset + 4, 1, true);
  }
  for (let src = 0, dest = pixelsOffset; src < rgba.length; src += 4) {
    const alpha = rgba[src + 3] / 255;
    for (let channel = 0; channel < 3; channel++) result[dest++] = Math.round(rgba[src + channel] * alpha + 255 * (1 - alpha));
  }
  return new Blob([result], { type: "image/tiff" });
}

export function canvasBlob(canvas, type = "image/jpeg", quality = 0.98) {
  return new Promise((resolve, reject) => canvas.toBlob(
    (blob) => blob ? resolve(blob) : reject(new Error("Browser could not encode the image.")), type, quality));
}

export async function encodeImage(canvas, format, dpi) {
  if (format === "tif") {
    return encodeTIFF(canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, dpi);
  }
  const blob = await canvasBlob(canvas);
  const data = new Uint8Array(await blob.arrayBuffer());
  // Canvas JPEG normally declares 96 DPI. Set/add a JFIF segment with print DPI.
  if (data[0] !== 0xff || data[1] !== 0xd8) throw new Error("Invalid JPEG output.");
  const jfif = new Uint8Array([0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 1, dpi >> 8, dpi & 255, dpi >> 8, dpi & 255, 0, 0]);
  if (data[2] === 0xff && data[3] === 0xe0 && data[6] === 74 && data[7] === 70) {
    data[13] = 1; data[14] = dpi >> 8; data[15] = dpi & 255; data[16] = dpi >> 8; data[17] = dpi & 255;
    return new Blob([data], { type: "image/jpeg" });
  }
  return new Blob([data.subarray(0, 2), jfif, data.subarray(2)], { type: "image/jpeg" });
}
