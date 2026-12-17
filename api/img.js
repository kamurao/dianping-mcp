import dns from "node:dns/promises";
import net from "node:net";

const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB cap
const MAX_REDIRECTS = 2;

const BROWSER_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

/**
 * Check whether an IPv4 or IPv6 address belongs to a private, loopback, link-local,
 * carrier-grade NAT, or otherwise non-public range (SSRF protection).
 */
export function isPrivateIp(ip) {
  if (!ip || typeof ip !== "string") return true;
  const clean = ip.trim().toLowerCase();

  // IPv4-mapped IPv6 like ::ffff:127.0.0.1
  if (clean.startsWith("::ffff:")) {
    return isPrivateIp(clean.slice(7));
  }

  const version = net.isIP(clean);
  if (version === 4) {
    const parts = clean.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  if (version === 6) {
    if (clean === "::" || clean === "::1") return true;
    if (clean.startsWith("fc") || clean.startsWith("fd")) return true; // Unique local fc00::/7
    if (clean.startsWith("fe8") || clean.startsWith("fe9") || clean.startsWith("fea") || clean.startsWith("feb")) {
      return true; // Link-local fe80::/10
    }
    if (clean.startsWith("ff")) return true; // Multicast
    return false;
  }

  return true;
}

/**
 * Validate that a target URL is HTTP(S) and resolves strictly to public IP addresses.
 */
export async function assertSafePublicImageUrl(rawUrl, lookupImpl = dns.lookup) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid URL");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Only http/https URLs are allowed");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Credentials in URL are not allowed");
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("Disallowed host");
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error("Disallowed private IP");
    return parsed;
  }

  const records = await lookupImpl(host, { all: true });
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error("Could not resolve host");
  }
  for (const rec of records) {
    if (isPrivateIp(rec.address)) {
      throw new Error("Host resolves to private IP");
    }
  }

  return parsed;
}

async function fetchPublicImage(targetUrl, { fetchImpl = fetch, lookupImpl = dns.lookup } = {}) {
  let currentUrl = targetUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const safeUrl = await assertSafePublicImageUrl(currentUrl, lookupImpl);
    const res = await fetchImpl(safeUrl.toString(), {
      method: "GET",
      redirect: "manual",
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "image/avif,image/webp,image/jpeg,image/png,image/*;q=0.8",
      },
      signal: AbortSignal.timeout(7000),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers?.get?.("location");
      if (!location || hop === MAX_REDIRECTS) {
        throw new Error("Too many redirects");
      }
      currentUrl = new URL(location, safeUrl).toString();
      continue;
    }

    if (!res.ok) {
      throw new Error(`Upstream HTTP ${res.status}`);
    }

    const contentType = (res.headers?.get?.("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!contentType.startsWith("image/") || contentType === "image/svg+xml") {
      throw new Error(`Unsupported content type: ${contentType || "unknown"}`);
    }

    const declaredLen = Number(res.headers?.get?.("content-length") || "0");
    if (declaredLen > MAX_IMAGE_BYTES) {
      throw new Error("Image too large");
    }

    const arr = new Uint8Array(await res.arrayBuffer());
    if (arr.byteLength === 0 || arr.byteLength > MAX_IMAGE_BYTES) {
      throw new Error("Image empty or exceeds size limit");
    }

    return { contentType, buffer: Buffer.from(arr) };
  }

  throw new Error("Failed to fetch image");
}

export function createImageProxyHandler({ fetchImpl = fetch, lookupImpl = dns.lookup } = {}) {
  return async function handler(req, res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("X-Content-Type-Options", "nosniff");

    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }

    if (req.method !== "GET") {
      res.statusCode = 405;
      res.end("Method not allowed");
      return;
    }

    const reqUrl = new URL(req.url, "http://localhost");
    const primaryUrl = (reqUrl.searchParams.get("u") || "").trim();
    const fallbackUrl = (reqUrl.searchParams.get("fb") || "").trim();

    if (!primaryUrl) {
      res.statusCode = 400;
      res.end("Missing `u` query parameter");
      return;
    }

    try {
      let image;
      try {
        image = await fetchPublicImage(primaryUrl, { fetchImpl, lookupImpl });
      } catch (primaryErr) {
        if (fallbackUrl && fallbackUrl !== primaryUrl) {
          image = await fetchPublicImage(fallbackUrl, { fetchImpl, lookupImpl });
        } else {
          throw primaryErr;
        }
      }

      res.statusCode = 200;
      res.setHeader("Content-Type", image.contentType);
      res.setHeader("Cache-Control", "public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800");
      res.end(image.buffer);
    } catch (err) {
      res.statusCode = 502;
      res.setHeader("Cache-Control", "no-store");
      res.end(`Image proxy failed: ${err?.message || "unknown error"}`);
    }
  };
}

export default createImageProxyHandler();
