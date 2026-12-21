// ArcGIS Online service proxy. Do not include ?f=pjson or a token.
export const CADASTRAL_SERVICE_URL = "https://utility.arcgis.com/usrsvcs/servers/5fcadd321fc8444688b697a526a07384/rest/services/CrownLands/CrownView_Cadastral/MapServer";
export const OUTLINE_LAYER_URL = `${CADASTRAL_SERVICE_URL}/23`;
export const LABEL_LAYER_URL = `${CADASTRAL_SERVICE_URL}/1`;

// Optional overrides when using MapServer root URLs. Leaf URLs select their own ID.
export const OUTLINE_SUBLAYER_IDS = null;
export const LABEL_SUBLAYER_IDS = null;

export const CONFIG = {
  outline: { title: "Cadastral outline", url: OUTLINE_LAYER_URL, sublayerIds: OUTLINE_SUBLAYER_IDS },
  labels: { title: "Cadastral labels", url: LABEL_LAYER_URL, sublayerIds: LABEL_SUBLAYER_IDS },
  exportDefaults: { paper: "a3", orientation: "landscape", dpi: 300 },
  // The Online item manages the upstream credentials; do not register the
  // original NSW token endpoint for the proxied layers.
  tokenServers: [],
  // Bounds keep export work predictable inside an embedded browser tab.
  preferredTileRequests: 600,
  maxPagePixels: 24_000_000,
  maxDownloadBytes: 250_000_000,
};

export function isOnlineServiceProxy(url) {
  const parsed = new URL(url);
  return parsed.protocol === "https:" && parsed.hostname === "utility.arcgis.com" && parsed.pathname.startsWith("/usrsvcs/");
}

export function exportImageRequest(serviceUrl, href, query) {
  if (isOnlineServiceProxy(serviceUrl)) {
    // A JSON export may return the original NSW image URL. Stream the same
    // export through the Online proxy instead of reopening that CORS connection.
    return { url: serviceUrl + "/export", query: { ...query, f: "image" } };
  }
  const url = new URL(href, serviceUrl + "/");
  if (url.protocol !== "https:") throw new Error("The service returned an insecure image URL.");
  return { url: url.href };
}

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
