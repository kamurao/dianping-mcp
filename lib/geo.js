/**
 * Coordinate conversion (GCJ-02 -> WGS-84) and map/Dianping link builders.
 *
 * Dianping stores coordinates in GCJ-02 (China Mars datum), which AMap and Apple Maps
 * (in mainland China) expect directly, whereas Google Maps expects WGS-84.
 */

const PI = Math.PI;
const A = 6378245.0;
const EE = 0.00669342162296594323;

/**
 * Rough bounding check to determine whether a coordinate falls inside mainland China
 * (where GCJ-02 obfuscation applies).
 *
 * @param {number} lat
 * @param {number} lng
 * @returns {boolean}
 */
export function isInChina(lat, lng) {
  return lng >= 72.004 && lng <= 137.8347 && lat >= 0.8293 && lat <= 55.8271;
}

function transformLat(x, y) {
  let ret =
    -100.0 +
    2.0 * x +
    3.0 * y +
    0.2 * y * y +
    0.1 * x * y +
    0.2 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
  return ret;
}

function transformLng(x, y) {
  let ret =
    300.0 +
    x +
    2.0 * y +
    0.1 * x * x +
    0.1 * x * y +
    0.1 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
  return ret;
}

/**
 * Convert GCJ-02 coordinates to WGS-84 coordinates.
 * Outside mainland China, returns the input coordinates unchanged.
 *
 * @param {number} lat
 * @param {number} lng
 * @returns {{ lat: number, lng: number } | null}
 */
export function gcj02ToWgs84(lat, lng) {
  if (!isValidCoordinatePair(lat, lng)) {
    return null;
  }
  if (!isInChina(lat, lng)) {
    return { lat, lng };
  }
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((A * (1 - EE)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((A / sqrtMagic) * Math.cos(radLat) * PI);
  const mgLat = lat + dLat;
  const mgLng = lng + dLng;
  return {
    lat: Number((lat * 2 - mgLat).toFixed(6)),
    lng: Number((lng * 2 - mgLng).toFixed(6)),
  };
}

/**
 * Validate a lat/lng pair (rejecting 0,0, NaN, and out-of-range values).
 *
 * @param {unknown} lat
 * @param {unknown} lng
 * @returns {boolean}
 */
export function isValidCoordinatePair(lat, lng) {
  if (typeof lat !== "number" || typeof lng !== "number") return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat === 0 && lng === 0) return false;
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

/**
 * Extract numeric poiLat/poiLng coordinates from single- or double-encoded
 * Dianping deep links (e.g. `taxi.url` or `daCheData.skipUrl`).
 *
 * @param {string | null | undefined} urlStr
 * @returns {{ lat: number, lng: number } | null}
 */
export function extractCoordsFromDianpingUrl(urlStr) {
  if (!urlStr || typeof urlStr !== "string") return null;

  const candidates = [urlStr];
  let current = urlStr;
  for (let i = 0; i < 3; i++) {
    try {
      const decoded = decodeURIComponent(current);
      if (decoded === current) break;
      candidates.push(decoded);
      current = decoded;
    } catch {
      break;
    }
  }

  for (const text of candidates) {
    const latMatch = text.match(/(?:^|[?&#])(?:poiLat|lat|toLat)=([-+]?\d+(?:\.\d+)?)/i);
    const lngMatch = text.match(/(?:^|[?&#])(?:poiLng|lng|lon|toLng)=([-+]?\d+(?:\.\d+)?)/i);
    if (latMatch && lngMatch) {
      const lat = Number(latMatch[1]);
      const lng = Number(lngMatch[1]);
      if (isValidCoordinatePair(lat, lng)) {
        return { lat, lng };
      }
    }
  }

  return null;
}

/**
 * Build convenient web, app, and map navigation links for a Dianping place.
 *
 * @param {string} shopId
 * @param {string} name
 * @param {{ lat: number, lng: number } | null | undefined} gcjCoords
 */
export function buildPlaceLinks(shopId, name = "", gcjCoords = null) {
  const safeName = encodeURIComponent(name || "Dianping Place");
  const links = {
    dianpingWeb: `https://m.dianping.com/shop/${shopId}`,
    dianpingDesktop: `https://www.dianping.com/shop/${shopId}`,
    dianpingApp: `dianping://shopinfo?id=${shopId}`,
  };

  if (gcjCoords && isValidCoordinatePair(gcjCoords.lat, gcjCoords.lng)) {
    const wgs = gcj02ToWgs84(gcjCoords.lat, gcjCoords.lng);
    links.appleMaps = `https://maps.apple.com/?ll=${gcjCoords.lat},${gcjCoords.lng}&q=${safeName}`;
    links.amap = `https://uri.amap.com/marker?position=${gcjCoords.lng},${gcjCoords.lat}&name=${safeName}`;
    if (wgs) {
      links.googleMaps = `https://www.google.com/maps/search/?api=1&query=${wgs.lat.toFixed(6)},${wgs.lng.toFixed(6)}`;
    }
  }

  return links;
}
