const LIVE_INTENT_RE =
  /\b(latest|today|recent|news|schedule|exam\s*date|dates|2026|2027|2028|score|winner|price|weather|stock|prime\s*minister|president|chief\s*minister|current\s+(?:year|date|time|pm|cm|ceo|price|score|status|version|release)|right\s+now|aaj|abhi|kal|taaza|kab\s*hoga|kab\s*hai|kitni\s*tarikh)\b/i;

function decodeXmlEntities(str) {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function needsLiveWebInfo(promptText) {
  if (typeof promptText !== "string") return false;
  const trimmed = promptText.trim();
  if (!trimmed || trimmed.length > 500) return false;
  return LIVE_INTENT_RE.test(trimmed);
}

async function fetchGoogleNewsRss(query) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(
    query
  )}&hl=en-IN&gl=IN&ceid=IN:en`;

  const res = await fetch(url, {
    headers: { "User-Agent": "GRAVITY-Assistant/1.0" },
    signal: AbortSignal.timeout(1100),
  });
  if (!res.ok) return [];

  const xml = await res.text();
  const items = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/g;
  let match;
  while ((match = itemRegex.exec(xml)) !== null && items.length < 5) {
    const block = match[1];
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/);
    const pubMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
    const sourceMatch = block.match(/<source[^>]*>([\s\S]*?)<\/source>/);

    const title = titleMatch ? decodeXmlEntities(titleMatch[1]) : "";
    const pubDate = pubMatch ? decodeXmlEntities(pubMatch[1]) : "";
    const source = sourceMatch ? decodeXmlEntities(sourceMatch[1]) : "";

    if (title) {
      items.push(
        `- ${title}${source ? ` (${source})` : ""}${pubDate ? ` [${pubDate}]` : ""}`
      );
    }
  }
  return items;
}

async function fetchWikipediaSummary(query) {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query
  )}&format=json&srlimit=2`;

  const res = await fetch(url, {
    headers: { "User-Agent": "GRAVITY-Assistant/1.0" },
    signal: AbortSignal.timeout(1100),
  });
  if (!res.ok) return [];

  const json = await res.json();
  const results = Array.isArray(json?.query?.search) ? json.query.search : [];
  return results
    .slice(0, 2)
    .map((r) => `- ${r.title}: ${decodeXmlEntities(String(r.snippet || ""))}`)
    .filter(Boolean);
}

export async function fetchLiveWebContext(promptText) {
  if (process.env.NODE_ENV === "test") return "";
  if (!needsLiveWebInfo(promptText)) return "";

  const cleanQuery = promptText.trim().slice(0, 180);

  try {
    const fetchBoth = Promise.allSettled([
      fetchGoogleNewsRss(cleanQuery),
      fetchWikipediaSummary(cleanQuery),
    ]);
    const timeoutCap = new Promise((resolve) =>
      setTimeout(() => resolve([]), 1200)
    );
    const settled = await Promise.race([fetchBoth, timeoutCap]);
    if (!Array.isArray(settled) || settled.length < 2) return "";
    const [newsResult, wikiResult] = settled;

    const newsItems =
      newsResult.status === "fulfilled" ? newsResult.value : [];
    const wikiItems =
      wikiResult.status === "fulfilled" ? wikiResult.value : [];

    if (newsItems.length === 0 && wikiItems.length === 0) return "";

    const sections = [];
    if (newsItems.length > 0) {
      sections.push(`Recent News Headlines:\n${newsItems.join("\n")}`);
    }
    if (wikiItems.length > 0) {
      sections.push(`Reference Summaries:\n${wikiItems.join("\n")}`);
    }

    return `\n\n[Live Web Search Context retrieved right now (${new Date().toISOString()}):\n${sections.join(
      "\n\n"
    )}\nUse these live results to provide up-to-date information. Do not invent unverified dates or facts.]`;
  } catch {
    return "";
  }
}
