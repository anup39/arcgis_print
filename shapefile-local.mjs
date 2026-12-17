// shpjs returns WGS84 GeoJSON; adapt it to the existing ArcGIS feature collection.
export function toFeatureCollection(input) {
  const layers = [];
  for (const collection of Array.isArray(input) ? input : [input]) {
    const groups = new Map();
    function add(geometry, properties) {
      if (!geometry) return;
      if (geometry.type === "GeometryCollection") {
        geometry.geometries.forEach((part) => add(part, properties));
        return;
      }
      const c = geometry.coordinates;
      const sr = { wkid: 4326 };
      const ring = (points, outer) => {
        const result = points.map(([x, y]) => [x, y]);
        const area = result.reduce((sum, p, i) => {
          const next = result[(i + 1) % result.length];
          return sum + p[0] * next[1] - next[0] * p[1];
        }, 0);
        // ArcGIS exterior rings clockwise, holes counterclockwise.
        if ((area > 0) === outer) result.reverse();
        return result;
      };
      let shape, type;
      switch (geometry.type) {
        case "Point": type = "point"; shape = { x: c[0], y: c[1] }; break;
        case "MultiPoint": type = "multipoint"; shape = { points: c }; break;
        case "LineString": type = "polyline"; shape = { paths: [c] }; break;
        case "MultiLineString": type = "polyline"; shape = { paths: c }; break;
        case "Polygon": type = "polygon"; shape = { rings: c.map((p, i) => ring(p, i === 0)) }; break;
        case "MultiPolygon": type = "polygon"; shape = { rings: c.flatMap((p) => p.map((r, i) => ring(r, i === 0))) }; break;
        default: throw new Error(`Unsupported geometry: ${geometry.type}`);
      }
      if (!groups.has(type)) groups.set(type, []);
      groups.get(type).push({ geometry: { ...shape, spatialReference: sr }, properties: properties || {} });
    }
    for (const feature of collection.features || []) add(feature.geometry, feature.properties);
    for (const [type, features] of groups) {
      const keys = [...new Set(features.flatMap((f) => Object.keys(f.properties)))];
      const fields = [{ name: "FID", type: "esriFieldTypeOID", alias: "Object ID" }];
      const definitions = keys.map((key, i) => {
        const values = features.map((f) => f.properties[key]).filter((v) => v != null);
        const numeric = values.length > 0 && values.every((v) => typeof v === "number" && Number.isFinite(v));
        const field = { name: `attribute_${i}`, alias: key,
          type: numeric ? "esriFieldTypeDouble" : "esriFieldTypeString", length: 4096 };
        fields.push(field);
        return { key, field, numeric };
      });
      layers.push({ layerDefinition: { name: collection.fileName || "Shapefile", fields },
        featureSet: { geometryType: type, features: features.map((feature, index) => {
          const attributes = { FID: index + 1 };
          for (const { key, field, numeric } of definitions) {
            const value = feature.properties[key];
            attributes[field.name] = value == null ? null : numeric ? value
              : typeof value === "object" ? JSON.stringify(value) : String(value);
          }
          return { geometry: feature.geometry, attributes };
        }) } });
    }
  }
  if (!layers.length) throw new Error("The ZIP contains no supported features.");
  return { layers };
}
