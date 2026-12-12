// The home page: the station's front door. Ten articles worth watching, as
// instant prints that each start an episode, over a search for any other
// article. The Worker writes the whole page, links and all; the app's script
// is loaded only for its styles and fonts (client.css, inside the bundle).

import { UA } from "./article";
import { APP, reactorUrl } from "../shared/config";
import { markSvg } from "../shared/mark";
import { TOPICS } from "../shared/topics";

/** How many prints the line-up shows, and how many topics are asked about to fill them. */
const SHOWN = 10;
const ASKED = 14;

type Pick = { title: string; picture: string; about: string };
type Page = { title: string; missing?: boolean; description?: string; thumbnail?: { source: string } };

const esc = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Today's line-up: the same topics for everyone all day (UTC), and others tomorrow. */
function lineup(day: number): string[] {
  let x = day || 1;
  const rand = () => ((x = Math.imul(x ^ (x >>> 15), 2246822507) ^ Math.imul(x ^ (x >>> 13), 3266489909)) >>> 0) / 4294967296;
  return TOPICS.map((t) => ({ t, at: rand() }))
    .sort((a, b) => a.at - b.at)
    .slice(0, ASKED)
    .map((x) => x.t);
}

/** Each topic's picture and Wikipedia's one-line description of it: one request, kept for an hour. */
async function picks(titles: string[]): Promise<Pick[]> {
  const query = new URLSearchParams({ action: "query", format: "json", formatversion: "2", redirects: "1", titles: titles.join("|"), prop: "pageimages|description", piprop: "thumbnail", pithumbsize: "480", pilimit: "max" });
  const res = await fetch(`https://en.wikipedia.org/w/api.php?${query}`, { headers: { "User-Agent": UA, Accept: "application/json" }, cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!res.ok) return [];
  const pages = ((await res.json()) as { query?: { pages?: Page[] } }).query?.pages ?? [];
  // The API answers in its own order: put the pages back in the line-up's.
  const found = new Map(pages.map((p) => [p.title, p]));
  return titles.flatMap((t) => {
    const p = found.get(t);
    return p?.thumbnail && !p.missing ? [{ title: p.title, picture: p.thumbnail.source, about: p.description ?? "" }] : [];
  });
}

const print = (p: Pick, i: number) => `
      <li>
        <a class="wtv-print" href="/wiki/${encodeURIComponent(p.title.replace(/ /g, "_"))}?watch=tv" title="Watch ${esc(p.title)}" style="--wtv-tilt:${((((i * 5) % 7) - 3) * 0.8).toFixed(1)}deg">
          <span class="wtv-print-exposure" aria-hidden="true"><img src="${esc(p.picture)}" alt="" loading="${i < 5 ? "eager" : "lazy"}"></span>
          <span class="wtv-print-title">${esc(p.title)}</span>
        </a>
        ${p.about ? `<p>${esc(p.about)}</p>` : ""}
      </li>`;

export async function home(dev: boolean): Promise<Response> {
  const shown = (await picks(lineup(Math.floor(Date.now() / 86_400_000))).catch(() => [])).slice(0, SHOWN);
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
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" } });
}
