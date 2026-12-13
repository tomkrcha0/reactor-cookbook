// The home page: the station's front door. Ten articles worth watching, as
// instant prints that each start an episode, over a search for any other
// article. The ten are drawn afresh from the whole topic list on every visit. The Worker writes the whole page, links and all; the app's script
// is loaded only for its styles and fonts (client.css, inside the bundle).

import { UA } from "./article";
import { APP, reactorUrl } from "../shared/config";
import { markSvg } from "../shared/mark";
import { TOPICS } from "../shared/topics";

/** How many prints the line-up shows. */
const SHOWN = 10;
/** The most titles Wikipedia's API answers about in one request. */
const BATCH = 50;
/** How long the topics' pictures and descriptions are kept before they are asked for again. */
const KEPT_MS = 3_600_000;

type Pick = { title: string; picture: string; about: string };
type Page = { title: string; missing?: boolean; description?: string; thumbnail?: { source: string } };

const esc = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** One batch of topics, each with its picture and Wikipedia's one-line description of it. The address is the same every time, so Cloudflare keeps the answer. */
async function batch(titles: string[]): Promise<Pick[]> {
  const query = new URLSearchParams({ action: "query", format: "json", formatversion: "2", redirects: "1", titles: titles.join("|"), prop: "pageimages|description", piprop: "thumbnail", pithumbsize: "480", pilimit: "max" });
  const res = await fetch(`https://en.wikipedia.org/w/api.php?${query}`, { headers: { "User-Agent": UA, Accept: "application/json" }, cf: { cacheTtl: KEPT_MS / 1000, cacheEverything: true } });
  if (!res.ok) throw new Error(`Wikipedia answered ${res.status}`);
  const pages = ((await res.json()) as { query?: { pages?: Page[] } }).query?.pages ?? [];
  return pages.flatMap((p) => (p.thumbnail && !p.missing ? [{ title: p.title, picture: p.thumbnail.source, about: p.description ?? "" }] : []));
}

/** Every topic that has a picture: asked for once, then kept in this Worker's memory for an hour. A failed answer is not kept. */
let kept: { at: number; all: Promise<Pick[]> } | null = null;
function pool(): Promise<Pick[]> {
  if (!kept || Date.now() - kept.at > KEPT_MS) {
    const batches = Array.from({ length: Math.ceil(TOPICS.length / BATCH) }, (_, i) => batch(TOPICS.slice(i * BATCH, (i + 1) * BATCH)));
    const all = Promise.all(batches).then((b) => b.flat());
    all.catch(() => (kept = null));
    kept = { at: Date.now(), all };
  }
  return kept.all;
}

/** This visit's line-up: ten of the topics at random, so a refresh brings others. */
async function lineup(): Promise<Pick[]> {
  const all = await pool().catch(() => []);
  return all
    .map((p) => ({ p, at: Math.random() }))
    .sort((a, b) => a.at - b.at)
    .slice(0, SHOWN)
    .map((x) => x.p);
}

const print = (p: Pick, i: number) => `
      <li>
        <a class="wtv-print" href="/wiki/${encodeURIComponent(p.title.replace(/ /g, "_"))}?watch=tv" title="Watch ${esc(p.title)}" style="--wtv-tilt:${((((i * 5) % 7) - 3) * 0.8).toFixed(1)}deg">
          <span class="wtv-print-exposure" aria-hidden="true"><img src="${esc(p.picture)}" alt="" loading="${i < 5 ? "eager" : "lazy"}"></span>
          <span class="wtv-print-title">${esc(p.title)}</span>
        </a>
        ${p.about ? `<p>${esc(p.about)}</p>` : ""}
      </li>`;

export async function home(url: URL, dev: boolean): Promise<Response> {
  const shown = await lineup();
  const client = dev ? "/src/client/main.tsx" : "/assets/wtv-client.js";
  const about = "Any Wikipedia article as a short TV episode, filmed live while you watch.";
  // Until the script brings the styles, the page is the TV's dark and nothing else. Without scripts it is shown as it is.
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${APP.station}</title>
<meta name="description" content="${about}">
<meta property="og:title" content="${APP.station}">
<meta property="og:description" content="${about}">
<meta property="og:type" content="website">
<meta property="og:image" content="${url.origin}/og.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>body{margin:0;background:#140f10}.wtv-home{visibility:hidden}</style>
<noscript><style>.wtv-home{visibility:visible;color:#fff7ea;font-family:system-ui,sans-serif}.wtv-home a{color:inherit}.wtv-home img,.wtv-home svg{max-width:160px}</style></noscript>
<script type="module" src="${client}"></script>
</head>
<body>
<main class="wtv-home">
  <header class="wtv-home-bar">
    <a class="wtv-home-logo" href="/" aria-label="${APP.station} home">${markSvg('class="wtv-mark"')}<span>${APP.station}</span></a>
    <a class="wtv-powered wtv-powered-home" href="${esc(reactorUrl("home"))}" target="_blank" rel="noopener" title="Real-time video by Reactor"><span class="wtv-powered-label">powered by</span><img class="wtv-r-symbol" src="/brand/reactor-symbol.svg" alt="" width="18" height="13"><span class="wtv-r-word" role="img" aria-label="Reactor"></span></a>
  </header>
  <section class="wtv-home-hero">
    <p class="wtv-home-kicker">The free encyclopedia, now on TV</p>
    <h1>Any Wikipedia article, as a TV episode</h1>
    <p class="wtv-home-sub">Pick one and it is filmed live while you watch, in about a minute.</p>
    <form class="wtv-home-search" action="/w/index.php" method="get" role="search">
      <input type="search" name="search" placeholder="Search Wikipedia" aria-label="Search Wikipedia" autocomplete="off" required>
      <button type="submit">Search</button>
    </form>
  </section>
  <section class="wtv-home-lineup" aria-labelledby="wtv-home-tonight">
    <h2 id="wtv-home-tonight">Tonight&rsquo;s line-up</h2>
    <ol>${shown.map(print).join("")}
    </ol>
  </section>
  <nav class="wtv-home-more" aria-label="More">
    <a class="wtv-home-key" href="/wiki/Special:Random?watch=tv"><span aria-hidden="true">🎲</span>Random article</a>
    <a class="wtv-home-key" href="/wiki/Main_Page">Wikipedia&rsquo;s front page</a>
  </nav>
  <footer class="wtv-home-foot">Articles and pictures from Wikipedia (CC BY-SA). Not affiliated with the Wikimedia Foundation.</footer>
</main>
</body>
</html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
