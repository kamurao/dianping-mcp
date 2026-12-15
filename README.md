# Dianping MCP (`dianping-mcp`)

An English-friendly **Model Context Protocol (MCP)** remote server and mobile web finder for **Dianping (大众点评)**, deployable to **Vercel** in one click.

Search Chinese restaurants, cafes, bars, shopping malls, boutiques, massage/spa spots, and Dianping Must-Eat lists (必吃榜) in **English** from **Claude**, **Gemini**, **Antigravity**, **Cursor**, or your browser—without running local Chrome or logging into Dianping.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fkamurao%2Fdianping-mcp&env=SERPER_API_KEY&envDescription=Free%20Google%20Search%20API%20key%20from%20serper.dev%20(2500%20free%20searches)%20-%20or%20use%20TAVILY_API_KEY%20or%20BRAVE_API_KEY&envLink=https%3A%2F%2Fserper.dev)

---

## How It Works

Direct `www.dianping.com/search/...` pages redirect unauthenticated cloud requests to login/CAPTCHA. Instead, `dianping-mcp` separates discovery from live enrichment:

1. **English → Chinese Query Translation**: Automatically expands English queries (`hotpot`, `dim sum`, `peking duck`, `specialty coffee`, `shopping mall`, `vintage`, `foot massage`) and neighborhoods (`French Concession`, `Sanlitun`, `Taikoo Li`, `The Bund`) into Chinese Dianping terms across 40+ built-in cities (and any custom city).
2. **Cloud-Reliable Discovery**: Uses whichever free Search API key you configure (`SERPER_API_KEY`, `TAVILY_API_KEY`, or `BRAVE_API_KEY`)—or optionally `DIANPING_COOKIE` with automatic failover.
3. **Live Zero-Login Shop Enrichment**: Fetches real-time data directly from Dianping mobile shop pages (`m.dianping.com/shop/<id>`) to extract:
   - Overall star rating (`/5`) & Taste / Ambiance / Service sub-scores
   - Average spend (`¥/person`)
   - Live Open / Closed status & opening hours
   - Official Dianping area popularity / Must-Eat rank badges
   - Top recommended dishes with customer vote counts (great for ordering!)
   - Exact GCJ-02 coordinates converted to WGS-84, plus 1-tap **Apple Maps**, **AMap (高德)**, **Google Maps**, and **Dianping** links

> **Zero-key feature:** Even without any Search API key, `get_dianping_shop`, `compare_dianping_shops`, and the Web UI's **Inspect Dianping Link** tab work immediately on any Dianping URL, `dpurl.cn` share link, or shop ID.

---

## Quick Start (3 Steps)

### Step 1: Get a Free Search API Key (takes ~1 minute)
Pick **any one** of these free tiers (no credit card required for starter tiers):
- **Serper.dev** *(recommended)*: [serper.dev](https://serper.dev) — **2,500 free Google queries** → set `SERPER_API_KEY`
- **Tavily**: [tavily.com](https://tavily.com) — **1,000 free queries/month** → set `TAVILY_API_KEY`
- **Brave Search**: [brave.com/search/api](https://brave.com/search/api/) — free tier → set `BRAVE_API_KEY`

### Step 2: Deploy to Vercel
Click **Deploy with Vercel** above (or import `kamurao/dianping-mcp` in the Vercel dashboard), paste your `SERPER_API_KEY` (or `TAVILY_API_KEY` / `BRAVE_API_KEY`), and deploy.

Your deployment gives you:
- **Remote MCP Endpoint:** `https://<your-app>.vercel.app/api/mcp` (also aliased at `/mcp`)
- **Mobile-friendly Web UI:** `https://<your-app>.vercel.app/`

### Step 3: Connect Your AI Client

#### Claude (Web, Mobile, and Claude Desktop)
1. Open [claude.ai](https://claude.ai) → **Customize** → **Connectors** → **Add custom connector**.
2. Name: `Dianping`
3. Remote MCP Server URL: `https://<your-app>.vercel.app/api/mcp`
4. Click **Add** and enable it in any chat (on web, iOS/Android, or Desktop).

#### Claude Code
```bash
claude mcp add --transport http dianping https://<your-app>.vercel.app/api/mcp
```

#### Gemini (Web App)
1. Open [gemini.google.com](https://gemini.google.com) → **Settings & help** → **Connected Apps** → **Add a custom app** (under *Custom apps*).
2. Paste `https://<your-app>.vercel.app/api/mcp` and follow the prompt.
3. In chat, mention `@Dianping` to search places.

> **Note:** Google's Custom MCP Apps feature in the Gemini consumer web app is currently gated by region/account eligibility (e.g., US personal accounts in English with History on). If you don't see **Add a custom app** in your Gemini account yet, you can still use **Claude** or open your deployed Web UI directly at `https://<your-app>.vercel.app/` on any browser/phone!

#### Antigravity / Cursor / Windsurf
Add to `~/.gemini/config/mcp_config.json` (Antigravity) or `.cursor/mcp.json`:
```json
{
  "mcpServers": {
    "dianping": {
      "url": "https://<your-app>.vercel.app/api/mcp"
    }
  }
}
```

---

## MCP Tools

| Tool | Description | Requires Search API Key? |
| --- | --- | --- |
| `search_dianping` | Search places in English or Chinese by city, neighborhood, category, and sort order (`relevance`, `rating`, `price_asc`, `price_desc`), automatically filtering closed venues unless `includeClosed=true`. | Yes |
| `get_dianping_shop` | Inspect any Dianping shop ID, full URL, `dpurl.cn` short link, or pasted share text for live ratings, sub-scores, ¥/person, hours, top dishes, and map links. | No |
| `compare_dianping_shops` | Side-by-side comparison table for 2–5 Dianping shops. | No |
| `search_dianping_lists` | Discover Dianping Must-Eat Lists (必吃榜), Black Pearl (黑珍珠), popularity rankings, and local guides. | Yes |
| `check_dianping_status` | Show active search providers, auth status, and built-in city list. | No |

---

## Optional Security & Local Usage

### Protect Your Public Vercel Endpoint
Set `MCP_AUTH_TOKEN` in Vercel Environment Variables to require authentication on `/api/mcp`, `/api/search`, and `/api/shop`.
Clients can authenticate using either:
- Header: `Authorization: Bearer <your-token>`
- Query string: `https://<your-app>.vercel.app/api/mcp?token=<your-token>`

### Optional Native Dianping Cookie
If you prefer searching `www.dianping.com` directly with your own session cookie, set `DIANPING_COOKIE`. Note that Dianping frequently triggers login/verification challenges from cloud datacenter IPs; if that happens, `dianping-mcp` never attempts to bypass CAPTCHAs and cleanly fails over to any configured Search API key.

### Run Locally (HTTP or Stdio)
```bash
npm install
cp .env.example .env   # add your SERPER_API_KEY / TAVILY_API_KEY
npm run dev            # starts http://127.0.0.1:3000 (Web UI + /api/mcp)
```
Or run over stdio:
```bash
npx .
```

### Run Tests
```bash
npm run check
npm test
```

---

## Notes & Limitations
- Unauthenticated Dianping mobile pages mask the trailing digits of street addresses (e.g., `愚园路68******`). Use the included **Apple Maps**, **AMap (高德)**, or **Google Maps** links generated from the venue's live GPS coordinates for exact navigation.
- Full text user reviews require Dianping login/verification on cloud IPs, so this server focuses on ratings, sub-scores, ranking badges, opening hours, and community-voted **top recommended dishes**.
