// Change these two URLs to replace the widget's layers.
export const OUTLINE_LAYER_URL = "https://spatial.industry.nsw.gov.au/arcgis/rest/services/CrownLands/CrownView_Cadastral/MapServer/23";
export const LABEL_LAYER_URL = "https://spatial.industry.nsw.gov.au/arcgis/rest/services/CrownLands/CrownView_Cadastral/MapServer/1";

// Optional overrides when using MapServer root URLs. Leaf URLs select their own ID.
export const OUTLINE_SUBLAYER_IDS = null;
export const LABEL_SUBLAYER_IDS = null;

export const CONFIG = {
  outline: { title: "Cadastral outline", url: OUTLINE_LAYER_URL, sublayerIds: OUTLINE_SUBLAYER_IDS },
  labels: { title: "Cadastral labels", url: LABEL_LAYER_URL, sublayerIds: LABEL_SUBLAYER_IDS },
  exportDefaults: { title: "Crown public road", paper: "a3", orientation: "landscape", dpi: 300, detailScale: 5000 },
  tokenServers: [{
    server: "https://spatial.industry.nsw.gov.au/arcgis",
    tokenServiceUrl: "https://spatial.industry.nsw.gov.au/arcgis/tokens/",
    hasServer: true,
  }],
  // Bounds keep export work predictable inside an embedded browser tab.
  maxTiles: 600,
  maxPagePixels: 24_000_000,
  maxDownloadBytes: 250_000_000,
};

export function resolveMapService(setting) {
  if (!setting.url.trim()) return null;
  const url = new URL(setting.url.trim());
  const match = url.pathname.match(/^(.*\/MapServer)(?:\/(\d+))?\/?$/i);
  if (url.protocol !== "https:" || !match || url.search || url.hash || url.username || url.password) {
    throw new Error("Configure an HTTPS MapServer or MapServer/sublayer URL without query parameters.");
  }
  const sublayerIds = match[2] === undefined ? setting.sublayerIds : [Number(match[2])];
  if (sublayerIds && (!sublayerIds.length || sublayerIds.some((id) => !Number.isSafeInteger(id) || id < 0))) {
    throw new Error("Sublayer IDs must be non-negative integers.");
  }
  url.pathname = match[1];
  return { ...setting, url: url.href, sublayerIds };
}
