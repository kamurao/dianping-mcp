import { getPublicBaseUrl } from "./storefront.js";

export const EXPLORER_UI_URI = "ui://dianping/explorer.html";

/**
 * Resource `_meta.ui` metadata (CSP + permissions + border preference) returned in
 * `resources/read` contents[] per MCP Apps (SEP-1865).
 */
export function getExplorerUiResourceMeta(env = process.env) {
  const publicOrigin = getPublicBaseUrl(env);
  const domains = [
    publicOrigin,
    "https://*.meituan.net",
    "https://*.dpfile.com",
    "https://*.gstatic.com",
    "https://lh3.googleusercontent.com",
  ];

  return {
    ui: {
      prefersBorder: true,
      permissions: {
        clipboardWrite: {},
      },
      csp: {
        resourceDomains: [...new Set(domains)],
      },
    },
  };
}

/**
 * Return the self-contained single-file HTML MCP App widget (`ui://dianping/explorer.html`).
 * Renders visual place cards with cover photos, ratings, Must-Eat/Black Pearl badges,
 * tap-to-copy Chinese names/dishes, map links, and one-click on-demand Storefront (门头) photo galleries
 * directly inline inside Claude (Web/Desktop), ChatGPT, VS Code, and Antigravity.
 */
export function buildExplorerUiHtml() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Dianping Explorer Inline View</title>
<style>
  :root {
    --bg: var(--color-background-primary, #ffffff);
    --bg-soft: var(--color-background-secondary, #f7f5f1);
    --bg-pill: var(--color-background-tertiary, #efeae1);
    --ink: var(--color-text-primary, #17191c);
    --muted: var(--color-text-secondary, #5c6370);
    --border: var(--color-border-primary, rgba(23, 25, 28, 0.12));
    --accent: #ff6624;
    --accent-dark: #d94a0c;
    --accent-soft: rgba(255, 102, 36, 0.12);
    --green: #15803d;
    --green-soft: rgba(21, 128, 61, 0.13);
    --amber: #b45309;
    --amber-soft: rgba(245, 158, 11, 0.16);
    --red: #b91c1c;
    --red-soft: rgba(185, 28, 28, 0.12);
    --radius: 12px;
    --font: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Noto Sans SC", sans-serif);
  }
  [data-theme="dark"] {
    --bg: var(--color-background-primary, #1c1d21);
    --bg-soft: var(--color-background-secondary, #25272d);
    --bg-pill: var(--color-background-tertiary, #30333b);
    --ink: var(--color-text-primary, #f3f4f6);
    --muted: var(--color-text-secondary, #a1a8b3);
    --border: var(--color-border-primary, rgba(255, 255, 255, 0.12));
    --green: #4ade80;
    --amber: #fbbf24;
    --red: #f87171;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: transparent;
    color: var(--ink);
    font-family: var(--font);
    font-size: 14px;
    line-height: 1.45;
  }
  .root {
    padding: 12px;
    max-width: 760px;
    margin: 0 auto;
  }
  .header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 10px;
  }
  .title-block {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .logo {
    width: 28px;
    height: 28px;
    border-radius: 8px;
    background: linear-gradient(135deg, #ff7a33, #e8440e);
    color: #fff;
    display: grid;
    place-items: center;
    font-weight: 800;
    font-size: 14px;
    flex-shrink: 0;
  }
  .heading {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
    letter-spacing: -0.01em;
  }
  .meta {
    font-size: 12px;
    color: var(--muted);
  }
  .cards {
    display: grid;
    gap: 10px;
  }
  .card {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 12px;
    display: grid;
    gap: 8px;
  }
  .card-top {
    display: flex;
    gap: 11px;
    align-items: flex-start;
  }
  .thumb-wrap {
    position: relative;
    width: 84px;
    height: 84px;
    border-radius: 10px;
    overflow: hidden;
    background: var(--bg-soft);
    border: 1px solid var(--border);
    flex-shrink: 0;
    cursor: pointer;
  }
  .thumb-wrap img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .thumb-fallback {
    width: 100%;
    height: 100%;
    display: grid;
    place-items: center;
    font-weight: 700;
    font-size: 22px;
    color: var(--accent);
    background: var(--accent-soft);
  }
  .idx-badge {
    position: absolute;
    top: 4px;
    left: 4px;
    background: rgba(17, 24, 39, 0.78);
    color: #fff;
    font-size: 11px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 999px;
  }
  .card-body {
    flex: 1;
    min-width: 0;
  }
  .title-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .place-name {
    margin: 0;
    font-size: 14.5px;
    font-weight: 700;
    word-break: break-word;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 1px 7px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 600;
    background: var(--bg-pill);
    color: var(--ink);
  }
  .pill.rating { background: var(--accent-soft); color: var(--accent); }
  .pill.must-eat { background: var(--amber-soft); color: var(--amber); }
  .pill.black-pearl { background: #1f2937; color: #fde68a; }
  .pill.open { background: var(--green-soft); color: var(--green); }
  .pill.closed { background: var(--red-soft); color: var(--red); }
  .pill.warn { background: var(--amber-soft); color: var(--amber); }
  .pill.rank { background: rgba(79, 70, 229, 0.12); color: #6366f1; }
  .pill.source { background: var(--bg-soft); color: var(--muted); border: 1px solid var(--border); }
  .subline {
    font-size: 12.5px;
    color: var(--muted);
    margin-top: 3px;
  }
  .highlight {
    font-size: 12.5px;
    background: var(--bg-soft);
    border-left: 3px solid var(--accent);
    padding: 5px 9px;
    border-radius: 0 8px 8px 0;
  }
  .dishes {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .chip {
    border: 1px solid var(--border);
    background: var(--bg-soft);
    color: var(--ink);
    border-radius: 7px;
    padding: 3px 8px;
    font-size: 11.5px;
    cursor: pointer;
    font-family: inherit;
  }
  .chip:hover { border-color: var(--accent); }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding-top: 2px;
  }
  .btn {
    border: 1px solid var(--border);
    background: var(--bg-soft);
    color: var(--ink);
    padding: 5px 10px;
    border-radius: 8px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    font-family: inherit;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .btn:hover { border-color: var(--accent); }
  .btn.primary {
    background: var(--accent);
    color: #fff;
    border-color: var(--accent);
  }
  .btn.primary:hover { background: var(--accent-dark); }
  .btn.storefront {
    background: var(--accent-soft);
    color: var(--accent);
    border-color: rgba(255, 102, 36, 0.35);
  }
  .btn:disabled { opacity: 0.6; cursor: wait; }
  .sf-drawer {
    margin-top: 4px;
    padding-top: 8px;
    border-top: 1px dashed var(--border);
  }
  .sf-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--muted);
    margin-bottom: 6px;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .sf-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  @media (max-width: 480px) {
    .sf-grid { grid-template-columns: 1fr; }
  }
  .sf-tile {
    border: 1px solid var(--border);
    border-radius: 9px;
    overflow: hidden;
    background: var(--bg-soft);
    cursor: pointer;
  }
  .sf-tile img {
    width: 100%;
    aspect-ratio: 16 / 10;
    object-fit: cover;
    display: block;
    background: var(--bg-pill);
  }
  .sf-caption {
    padding: 5px 8px;
    font-size: 11.5px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .lightbox {
    margin-top: 8px;
    border: 1px solid var(--border);
    border-radius: 10px;
    overflow: hidden;
    background: var(--bg-soft);
  }
  .lightbox img {
    width: 100%;
    max-height: 360px;
    object-fit: contain;
    display: block;
    background: #111;
  }
  .lightbox-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    font-size: 12px;
    color: var(--muted);
  }
  .empty, .loading {
    background: var(--bg-soft);
    border: 1px dashed var(--border);
    border-radius: var(--radius);
    padding: 16px;
    text-align: center;
    color: var(--muted);
    font-size: 13px;
  }
  .footer-tip {
    margin-top: 10px;
    font-size: 12px;
    color: var(--muted);
    text-align: center;
  }
  .toast {
    position: fixed;
    bottom: 10px;
    left: 50%;
    transform: translateX(-50%);
    background: #17191c;
    color: #fff;
    padding: 5px 12px;
    border-radius: 999px;
    font-size: 12px;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.2s;
  }
  .toast.show { opacity: 1; }
</style>
</head>
<body>
  <div id="app" class="root">
    <div class="loading">Connecting to Dianping Explorer...</div>
  </div>
  <div id="toast" class="toast" role="status" aria-live="polite"></div>

<script>
(() => {
  const appEl = document.getElementById("app");
  const toastEl = document.getElementById("toast");

  let nextId = 1;
  const pending = new Map();
  let hostReady = false;
  let currentData = null;

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    setTimeout(() => toastEl.classList.remove("show"), 1800);
  }

  async function copyText(text, label = "Copied") {
    try {
      await navigator.clipboard.writeText(text);
      showToast(label + ": " + text);
    } catch {
      showToast("Copy unavailable in sandbox");
    }
  }

  function rpcRequest(method, params) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      window.parent.postMessage({ jsonrpc: "2.0", id, method, params }, "*");
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error("RPC timeout: " + method));
        }
      }, 20000);
    });
  }

  function rpcNotify(method, params) {
    window.parent.postMessage({ jsonrpc: "2.0", method, params }, "*");
  }

  function applyHostContext(ctx) {
    if (!ctx) return;
    if (ctx.theme === "dark" || ctx.theme === "light") {
      document.documentElement.setAttribute("data-theme", ctx.theme);
      document.documentElement.style.colorScheme = ctx.theme;
    }
    const vars = ctx.styles && ctx.styles.variables;
    if (vars && typeof vars === "object") {
      for (const [k, v] of Object.entries(vars)) {
        if (typeof v === "string") document.documentElement.style.setProperty(k, v);
      }
    }
    const fonts = ctx.styles && ctx.styles.css && ctx.styles.css.fonts;
    if (fonts && !document.getElementById("__mcp_fonts")) {
      const style = document.createElement("style");
      style.id = "__mcp_fonts";
      style.textContent = fonts;
      document.head.appendChild(style);
    }
  }

  let resizeQueued = false;
  let lastW = 0;
  let lastH = 0;
  function sendSize() {
    if (!hostReady || resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => {
      resizeQueued = false;
      const doc = document.documentElement;
      const prev = doc.style.height;
      doc.style.height = "max-content";
      const h = Math.ceil(doc.getBoundingClientRect().height);
      doc.style.height = prev;
      const w = Math.ceil(window.innerWidth);
      if (w !== lastW || h !== lastH) {
        lastW = w;
        lastH = h;
        rpcNotify("ui/notifications/size-changed", { width: w, height: h });
      }
    });
  }

  function safeUrl(url) {
    if (!url || typeof url !== "string") return null;
    try {
      const u = new URL(url);
      if (u.protocol === "https:" || u.protocol === "http:") return u.toString();
    } catch {}
    return null;
  }

  async function openExternal(url) {
    const safe = safeUrl(url);
    if (!safe) return;
    if (hostReady) {
      try {
        await rpcRequest("ui/open-link", { url: safe });
        return;
      } catch {}
    }
    window.open(safe, "_blank", "noopener,noreferrer");
  }

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null) node.setAttribute(k, v);
    }
    for (const c of children) {
      if (typeof c === "string") node.appendChild(document.createTextNode(c));
      else if (c) node.appendChild(c);
    }
    return node;
  }

  function extractPayload(toolResult) {
    if (!toolResult) return null;
    if (toolResult.structuredContent && typeof toolResult.structuredContent === "object") {
      return toolResult.structuredContent;
    }
    const textBlock = Array.isArray(toolResult.content)
      ? toolResult.content.find((c) => c && c.type === "text" && typeof c.text === "string")
      : null;
    if (textBlock) {
      const m = textBlock.text.match(/<json>\\s*([\\s\\S]*?)\\s*<\\/json>/);
      if (m) {
        try { return JSON.parse(m[1]); } catch {}
      }
    }
    return null;
  }

  function makeSmartImg(primarySrc, fallbackSrc, alt) {
    const img = el("img", { src: primarySrc, alt: alt || "Photo", loading: "lazy", referrerpolicy: "no-referrer" });
    img.addEventListener("error", () => {
      if (fallbackSrc && img.src !== fallbackSrc) {
        img.src = fallbackSrc;
      } else {
        img.style.display = "none";
      }
    });
    img.addEventListener("load", sendSize);
    return img;
  }

  function renderStorefrontGrid(photos, container) {
    container.innerHTML = "";
    if (!photos || photos.length === 0) {
      container.appendChild(el("div", { class: "subline", text: "No storefront photos found for this spot." }));
      sendSize();
      return;
    }

    const lightboxHost = el("div");
    const grid = el(
      "div",
      { class: "sf-grid" },
      photos.map((photo) => {
        const src = safeUrl(photo.displayUrl) || safeUrl(photo.thumbnailUrl) || safeUrl(photo.imageUrl);
        const fb = safeUrl(photo.thumbnailUrl) || safeUrl(photo.imageUrl);
        if (!src) return null;
        return el(
          "div",
          {
            class: "sf-tile",
            onclick: () => {
              lightboxHost.innerHTML = "";
              lightboxHost.appendChild(
                el("div", { class: "lightbox" }, [
                  makeSmartImg(src, fb, photo.title),
                  el("div", { class: "lightbox-bar" }, [
                    el("span", { text: photo.title || "Storefront" }),
                    el("div", { style: "display:flex;gap:6px;flex-shrink:0;" }, [
                      photo.sourcePageUrl
                        ? el("button", { class: "btn", type: "button", text: "Source", onclick: () => openExternal(photo.sourcePageUrl) })
                        : null,
                      el("button", {
                        class: "btn",
                        type: "button",
                        text: "Close",
                        onclick: () => { lightboxHost.innerHTML = ""; sendSize(); },
                      }),
                    ]),
                  ]),
                ])
              );
              sendSize();
            },
          },
          [
            makeSmartImg(src, fb, photo.title),
            el("div", { class: "sf-caption", text: photo.title || photo.source || "Storefront photo" }),
          ]
        );
      })
    );

    container.appendChild(grid);
    container.appendChild(lightboxHost);
    sendSize();
  }

  function renderPlaceCard(place, index, cityNameHint) {
    const sfDrawer = el("div", { class: "sf-drawer", style: "display:none;" });
    const sfContent = el("div");
    sfDrawer.appendChild(
      el("div", { class: "sf-label" }, [
        el("span", { text: "Street-level Storefront Photos (门头)" }),
        el("button", {
          class: "btn",
          type: "button",
          text: "Hide",
          onclick: () => { sfDrawer.style.display = "none"; sendSize(); },
        }),
      ])
    );
    sfDrawer.appendChild(sfContent);

    const imgSrc = safeUrl(place.coverImageWidgetUrl || place.coverImage);
    const thumbChildren = [];
    if (imgSrc) {
      thumbChildren.push(makeSmartImg(imgSrc, safeUrl(place.coverImage), place.name));
    } else {
      thumbChildren.push(el("div", { class: "thumb-fallback", text: (place.name || "评").slice(0, 1) }));
    }
    if (typeof index === "number") {
      thumbChildren.push(el("span", { class: "idx-badge", text: "#" + (index + 1) }));
    }

    const displayName =
      place.altName && !String(place.name || "").includes(place.altName)
        ? place.name + " (" + place.altName + ")"
        : place.name || ("Shop " + (place.shopId || ""));

    const pills = [el("h3", { class: "place-name", text: displayName })];
    if (place.mustEat) pills.push(el("span", { class: "pill must-eat", text: "Must-Eat 必吃榜" }));
    if (place.blackPearl) pills.push(el("span", { class: "pill black-pearl", text: "Black Pearl 黑珍珠" }));
    if (typeof place.rating === "number") {
      pills.push(el("span", { class: "pill rating", text: "★ " + place.rating }));
    } else if (typeof place.googleRating === "number") {
      pills.push(el("span", { class: "pill rating", text: "Google ★ " + place.googleRating }));
    }
    if (place.priceText) pills.push(el("span", { class: "pill", text: place.priceText }));
    if (place.status && place.status !== "Unknown") {
      const cls = place.isClosed ? "pill closed" : place.status === "Open" ? "pill open" : "pill warn";
      pills.push(el("span", { class: cls, text: place.status, title: place.statusNote || undefined }));
    }
    if (place.dataSource === "google_places") {
      pills.push(el("span", { class: "pill source", text: "Google Places" }));
    }

    const subBits = [
      place.category,
      place.neighborhood,
      place.favorCount ? "Saves " + place.favorCount : place.photoCount ? "Photos " + place.photoCount : null,
    ].filter(Boolean).join(" · ");

    const bodyChildren = [
      el("div", { class: "title-row" }, pills),
      subBits ? el("div", { class: "subline", text: subBits }) : null,
      place.rankBadge ? el("div", { style: "margin-top:4px;" }, [el("span", { class: "pill rank", text: place.rankBadge })]) : null,
    ];

    const topRow = el("div", { class: "card-top" }, [
      el("div", {
        class: "thumb-wrap",
        title: imgSrc ? "Open photo" : undefined,
        onclick: () => { if (imgSrc) openExternal(imgSrc); },
      }, thumbChildren),
      el("div", { class: "card-body" }, bodyChildren),
    ]);

    const extras = [];
    if (place.openingHours) extras.push(el("div", { class: "subline", text: "Hours: " + place.openingHours }));
    const addr = place.unmaskedAddress || place.address;
    if (addr) {
      extras.push(el("div", {
        class: "subline",
        text: "Address: " + addr + (!place.unmaskedAddress && place.addressMasked ? " (use map pin for exact entrance)" : ""),
      }));
    }
    if (Array.isArray(place.nearLandmarks) && place.nearLandmarks.length) {
      extras.push(el("div", { class: "subline", text: "Near: " + place.nearLandmarks.join(", ") }));
    }
    if (Array.isArray(place.highlights) && place.highlights.length) {
      extras.push(el("div", { class: "highlight", text: place.highlights.slice(0, 2).join(" · ") }));
    }
    if (Array.isArray(place.topDishes) && place.topDishes.length) {
      extras.push(
        el(
          "div",
          { class: "dishes" },
          place.topDishes.slice(0, 6).map((d) =>
            el("button", {
              class: "chip",
              type: "button",
              text: d.recommendCount ? d.name + " (" + d.recommendCount + ")" : d.name,
              onclick: () => copyText(d.name, "Copied dish"),
            })
          )
        )
      );
    }

    let sfLoaded = false;
    const sfBtn = el("button", {
      class: "btn storefront",
      type: "button",
      text: "📷 Storefront (门头)",
      onclick: async () => {
        if (sfLoaded) {
          sfDrawer.style.display = sfDrawer.style.display === "none" ? "block" : "none";
          sendSize();
          return;
        }
        sfBtn.disabled = true;
        sfBtn.textContent = "Loading 门头...";
        sfDrawer.style.display = "block";
        sfContent.innerHTML = '<div class="subline">Fetching street-level storefront photos...</div>';
        sendSize();
        try {
          const res = await rpcRequest("tools/call", {
            name: "get_shop_storefront",
            arguments: {
              shopName: place.name,
              city: cityNameHint || place.cityName || "Shanghai",
              neighborhood: place.neighborhood || "",
              shopId: place.shopId || "",
              limit: 4,
            },
          });
          const payload = extractPayload(res);
          sfLoaded = true;
          sfBtn.textContent = "📷 Storefront (门头)";
          renderStorefrontGrid(payload && payload.photos ? payload.photos : [], sfContent);
        } catch (err) {
          sfContent.innerHTML = "";
          sfContent.appendChild(el("div", { class: "subline", text: "Could not load storefront inline (" + (err.message || "error") + "). Ask me in chat for storefront #" + ((index ?? 0) + 1) + "!" }));
          sfBtn.textContent = "📷 Storefront (门头)";
          sendSize();
        } finally {
          sfBtn.disabled = false;
        }
      },
    });

    const actionBtns = [
      sfBtn,
      el("button", { class: "btn", type: "button", text: "Copy 中文", onclick: () => copyText(place.name, "Copied") }),
    ];
    const addLink = (label, url, primary = false) => {
      const safe = safeUrl(url);
      if (!safe) return;
      actionBtns.push(
        el("button", {
          class: primary ? "btn primary" : "btn",
          type: "button",
          text: label,
          onclick: () => openExternal(safe),
        })
      );
    };
    addLink("Apple Maps", place.links && place.links.appleMaps, true);
    addLink("AMap", place.links && place.links.amap);
    addLink("Google Maps", place.links && place.links.googleMaps);
    addLink("Dianping", place.links && (place.links.dianpingWeb || place.links.dianpingSearch));

    return el("article", { class: "card" }, [
      topRow,
      ...extras,
      el("div", { class: "actions" }, actionBtns),
      sfDrawer,
    ]);
  }

  function renderData(data) {
    currentData = data;
    appEl.innerHTML = "";
    if (!data) {
      appEl.appendChild(el("div", { class: "empty", text: "No Dianping data received yet." }));
      sendSize();
      return;
    }

    // Storefront viewer mode
    if (data.mode === "storefront") {
      const cityLabel = data.city ? (data.city.en + (data.city.zh ? " (" + data.city.zh + ")" : "")) : "";
      appEl.appendChild(
        el("div", { class: "header" }, [
          el("div", { class: "title-block" }, [
            el("div", { class: "logo", text: "门" }),
            el("div", {}, [
              el("h2", { class: "heading", text: data.shopName + " — Storefront Photos" }),
              el("div", { class: "meta", text: [cityLabel, data.neighborhood, (data.count || 0) + " photo(s)"].filter(Boolean).join(" · ") }),
            ]),
          ]),
          el("div", { class: "actions" }, [
            el("button", { class: "btn", type: "button", text: "Copy 中文", onclick: () => copyText(data.shopName, "Copied") }),
            data.links && data.links.googleImages
              ? el("button", { class: "btn", type: "button", text: "More Images", onclick: () => openExternal(data.links.googleImages) })
              : null,
            data.links && (data.links.dianpingWeb || data.links.dianpingSearch)
              ? el("button", { class: "btn primary", type: "button", text: "Dianping", onclick: () => openExternal(data.links.dianpingWeb || data.links.dianpingSearch) })
              : null,
          ]),
        ])
      );
      const gridWrap = el("div");
      appEl.appendChild(gridWrap);
      renderStorefrontGrid(data.photos || [], gridWrap);
      sendSize();
      return;
    }

    // Places / Lists / Single Shop / Compare mode
    let places = [];
    let title = "Dianping Results";
    let subtitle = "";
    const cityHint = (data.city && (data.city.en || data.city.zh)) || "";

    if (Array.isArray(data.places)) {
      places = data.places;
      title = (data.query ? '"' + data.query + '"' : "Dianping") + (cityHint ? " in " + cityHint : "");
      subtitle = places.length + " place(s)" + (data.sourcesUsed && data.sourcesUsed.length ? " · " + data.sourcesUsed.join(", ") : "");
    } else if (Array.isArray(data.featuredShops)) {
      places = data.featuredShops;
      title = (cityHint || "Dianping") + " " + (data.topic || "Must-Eat List");
      subtitle = places.length + " featured venue(s)";
    } else if (Array.isArray(data.shops)) {
      places = data.shops.filter((s) => s && !s.error);
      title = "Shop Comparison (" + places.length + ")";
    } else if (data.shopId || data.name) {
      places = [data];
      title = data.name || ("Shop " + data.shopId);
      subtitle = data.cityName || "";
    }

    appEl.appendChild(
      el("div", { class: "header" }, [
        el("div", { class: "title-block" }, [
          el("div", { class: "logo", text: "评" }),
          el("div", {}, [
            el("h2", { class: "heading", text: title }),
            subtitle ? el("div", { class: "meta", text: subtitle }) : null,
          ]),
        ]),
      ])
    );

    if (places.length === 0) {
      appEl.appendChild(el("div", { class: "empty", text: data.error || "No matching venues found." }));
      sendSize();
      return;
    }

    const listEl = el(
      "div",
      { class: "cards" },
      places.map((p, i) => renderPlaceCard(p, places.length > 1 ? i : null, cityHint))
    );
    appEl.appendChild(listEl);

    appEl.appendChild(
      el("div", {
        class: "footer-tip",
        text: "Tap 📷 Storefront (门头) on any card — or reply with a result number — to load street-level entrance photos.",
      })
    );
    sendSize();
  }

  window.addEventListener("message", (event) => {
    const msg = event.data;
    if (!msg || msg.jsonrpc !== "2.0") return;

    // Response to our outgoing JSON-RPC request
    if (msg.id !== undefined && !msg.method) {
      const waiter = pending.get(msg.id);
      if (waiter) {
        pending.delete(msg.id);
        if (msg.error) waiter.reject(new Error(msg.error.message || "RPC error"));
        else waiter.resolve(msg.result);
      }
      return;
    }

    // Incoming request from host
    if (msg.id !== undefined && msg.method) {
      if (msg.method === "ping" || msg.method === "ui/resource-teardown") {
        window.parent.postMessage({ jsonrpc: "2.0", id: msg.id, result: {} }, "*");
      }
      return;
    }

    // Incoming notification from host
    if (msg.method === "ui/notifications/host-context-changed") {
      applyHostContext(msg.params);
      sendSize();
    } else if (msg.method === "ui/notifications/tool-input" || msg.method === "ui/notifications/tool-input-partial") {
      if (!currentData) {
        const args = (msg.params && msg.params.arguments) || {};
        const label = args.shopName
          ? "Fetching storefront photos for " + args.shopName + "..."
          : args.query
            ? 'Searching Dianping for "' + args.query + '"' + (args.city ? " in " + args.city : "") + "..."
            : "Loading Dianping data...";
        appEl.innerHTML = "";
        appEl.appendChild(el("div", { class: "loading", text: label }));
        sendSize();
      }
    } else if (msg.method === "ui/notifications/tool-result") {
      const payload = extractPayload(msg.params);
      renderData(payload);
    }
  });

  async function init() {
    if (window.parent === window) return;
    try {
      const res = await rpcRequest("ui/initialize", {
        protocolVersion: "2026-01-26",
        appInfo: { name: "dianping-explorer-ui", version: "2.1.0" },
        appCapabilities: {},
      });
      if (res && res.hostContext) applyHostContext(res.hostContext);
      rpcNotify("ui/notifications/initialized", {});
      hostReady = true;
      if (typeof ResizeObserver !== "undefined") {
        const ro = new ResizeObserver(sendSize);
        ro.observe(document.documentElement);
        ro.observe(document.body);
      }
      sendSize();
    } catch {
      // Standalone preview fallback
    }
  }

  init();
})();
</script>
</body>
</html>`;
}
