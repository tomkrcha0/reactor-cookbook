// The home page: the station's front door, laid out like Wikipedia's Main Page.
// A welcome with the number of articles there are to watch, tonight's featured
// episode (one article, its picture and the start of its text), a box on how it
// works, and ten more articles as a gallery, each a link that starts its episode.
// The eleven are drawn afresh from the whole topic list on every visit. The Worker
// writes the whole page, links and all; the app's script is loaded only for its
// styles (client.css, inside the bundle).

import { UA } from "./article";
import { APP, reactorUrl } from "../shared/config";
import { markSvg } from "../shared/mark";
import { VIBES } from "../shared/show";
import { TOPICS } from "../shared/topics";

/** How many articles the gallery shows, besides the featured one. */
const SHOWN = 10;
/** The most titles Wikipedia's API answers about in one request. */
const BATCH = 50;
/** How long the topics' pictures and descriptions are kept before they are asked for again. */
const KEPT_MS = 3_600_000;

type Pick = { title: string; picture: string; about: string };
type Page = { title: string; missing?: boolean; description?: string; thumbnail?: { source: string }; extract?: string };

const esc = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const wikiPath = (title: string) => `/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;

/** Ask Wikipedia's API. The address is the same for the same question, so Cloudflare keeps the answer for an hour. */
async function api<T>(params: Record<string, string>): Promise<T> {
  const query = new URLSearchParams({ action: "query", format: "json", formatversion: "2", redirects: "1", ...params });
  const res = await fetch(`https://en.wikipedia.org/w/api.php?${query}`, { headers: { "User-Agent": UA, Accept: "application/json" }, cf: { cacheTtl: KEPT_MS / 1000, cacheEverything: true } });
  if (!res.ok) throw new Error(`Wikipedia answered ${res.status}`);
  return (await res.json()) as T;
}

/** One batch of topics, each with its picture and Wikipedia's one-line description of it. */
async function batch(titles: string[]): Promise<Pick[]> {
  const data = await api<{ query?: { pages?: Page[] } }>({ titles: titles.join("|"), prop: "pageimages|description", piprop: "thumbnail", pithumbsize: "480", pilimit: "max" });
  return (data.query?.pages ?? []).flatMap((p) => (p.thumbnail && !p.missing ? [{ title: p.title, picture: p.thumbnail.source, about: p.description ?? "" }] : []));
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

/** This visit's line-up: the featured article and the gallery's ten, at random, so a refresh brings others. */
async function lineup(): Promise<Pick[]> {
  const all = await pool().catch(() => []);
  return all
    .map((p) => ({ p, at: Math.random() }))
    .sort((a, b) => a.at - b.at)
    .slice(0, SHOWN + 1)
    .map((x) => x.p);
}

/** The featured article's first sentences, and how many articles English Wikipedia has: one request. Either may be missing. */
async function featuredText(title: string): Promise<{ extract: string; articles: number | null }> {
  try {
    const data = await api<{ query?: { pages?: Page[]; statistics?: { articles?: number } } }>({
      titles: title,
      prop: "extracts",
      exintro: "1",
      explaintext: "1",
      exsentences: "3",
      meta: "siteinfo",
      siprop: "statistics",
    });
    return { extract: data.query?.pages?.[0]?.extract?.trim() ?? "", articles: data.query?.statistics?.articles ?? null };
  } catch {
    return { extract: "", articles: null };
  }
}

const watchHref = (title: string) => `${wikiPath(title)}?watch=tv`;

/**
 * The featured article's blurb, as Wikipedia's Main Page writes one: its first sentences, with the
 * article's name in bold where the text first gives it, linked to the episode. Without the text, the
 * name and its one-line description.
 */
function lead(p: Pick, extract: string): string {
  const name = `<b><a href="${watchHref(p.title)}">`;
  const at = extract.toLowerCase().indexOf(p.title.toLowerCase());
  if (extract && at >= 0 && at < 120) {
    const said = extract.slice(at, at + p.title.length);
    return `${esc(extract.slice(0, at))}${name}${esc(said)}</a></b>${esc(extract.slice(at + p.title.length))}`;
  }
  if (extract) return `${name}${esc(p.title)}</a></b>. ${esc(extract)}`;
  return `${name}${esc(p.title)}</a></b>${p.about ? `: ${esc(p.about)}` : ""}.`;
}

/** One article in the gallery: its picture framed as Wikipedia frames a thumbnail, its name and description under it. */
const thumb = (p: Pick, i: number) => `
        <li>
          <a class="wtv-home-thumb" href="${watchHref(p.title)}" title="Watch ${esc(p.title)}">
            <span class="wtv-home-thumb-img"><img src="${esc(p.picture)}" alt="" loading="${i < 5 ? "eager" : "lazy"}"></span>
            <span class="wtv-home-thumb-cap"><b>${esc(p.title)}</b>${p.about ? `<small>${esc(p.about)}</small>` : ""}</span>
          </a>
        </li>`;

export async function home(url: URL, dev: boolean): Promise<Response> {
  const [featured, ...gallery] = await lineup();
  const text = featured ? await featuredText(featured.title) : { extract: "", articles: null };
  const client = dev ? "/src/client/main.tsx" : "/assets/wtv-client.js";
  const about = "Any Wikipedia article as a short TV episode, filmed live while you watch.";
  const styles = Object.keys(VIBES).length - 1; // all but "Surprise me"
  const count = text.articles ? `<b>${text.articles.toLocaleString("en-US")}</b> articles in English, and every one is an episode.` : "Every article in English is an episode.";
  const reactor = esc(reactorUrl("home"));
  const featuredBox = featured
    ? `<div class="wtv-home-featured-body">
          <a class="wtv-home-featured-img" href="${watchHref(featured.title)}" title="Watch ${esc(featured.title)}"><img src="${esc(featured.picture)}" alt=""></a>
          <p>${lead(featured, text.extract)}</p>
          <p class="wtv-home-featured-go">
            <a class="wtv-home-btn wtv-home-btn-primary" href="${watchHref(featured.title)}"><span aria-hidden="true">▶</span> Watch this episode</a>
            <a href="${wikiPath(featured.title)}">Read the article</a>
          </p>
        </div>`
    : `<p>Search for an article above, or <a href="/wiki/Special:Random?watch=tv">watch a random one</a>.</p>`;
  // Until the script brings the styles, the page is plain white. Without scripts it is shown as it is.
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
<style>body{margin:0;background:#fff}.wtv-home{visibility:hidden}</style>
<noscript><style>.wtv-home{visibility:visible;color:#202122;font-family:sans-serif}.wtv-home img,.wtv-home svg{max-width:160px}</style></noscript>
<script type="module" src="${client}"></script>
</head>
<body>
<div class="wtv-home">
  <header class="wtv-home-header">
    <a class="wtv-home-logo" href="/" aria-label="${APP.station} home">${markSvg('class="wtv-mark"')}<span class="wtv-home-logo-text"><span class="wtv-home-word">${APP.station}</span><span class="wtv-home-tag">The free encyclopedia, now on TV</span></span></a>
    <form class="wtv-home-search" action="/w/index.php" method="get" role="search">
      <span class="wtv-home-search-field">
        <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M12.2 13.6a7 7 0 1 1 1.4-1.4l5.4 5.4-1.4 1.4zM3 8a5 5 0 1 0 10 0A5 5 0 0 0 3 8"/></svg>
        <input type="search" name="search" placeholder="Search Wikipedia" aria-label="Search Wikipedia" autocomplete="off" required>
      </span>
      <button class="wtv-home-btn" type="submit">Search</button>
    </form>
    <a class="wtv-powered wtv-powered-home" href="${reactor}" target="_blank" rel="noopener" title="Real-time video by Reactor"><span class="wtv-powered-label">powered by</span><img class="wtv-r-symbol" src="/brand/reactor-symbol.svg" alt="" width="18" height="13"><span class="wtv-r-word" role="img" aria-label="Reactor"></span></a>
  </header>

  <main class="wtv-home-page">
    <nav class="wtv-home-tabs" aria-label="Views">
      <span class="wtv-home-tabs-group"><a class="wtv-home-tab-on" href="/" aria-current="page">Main Page</a><a href="#wtv-home-how">How it works</a></span>
      <span class="wtv-home-tabs-group"><a href="/wiki/Special:Random?watch=tv">Watch a random article</a><a href="/wiki/Main_Page">Wikipedia&rsquo;s front page</a></span>
    </nav>

    <section class="wtv-home-welcome">
      <h1>Welcome to ${APP.station},</h1>
      <p class="wtv-home-welcome-line">the encyclopedia you can watch.</p>
      <p class="wtv-home-count">${count}</p>
    </section>

    <div class="wtv-home-columns">
      <section class="wtv-home-box wtv-home-box-green" aria-labelledby="wtv-home-featured">
        <h2 id="wtv-home-featured">Tonight&rsquo;s featured episode</h2>
        ${featuredBox}
      </section>
      <section class="wtv-home-box wtv-home-box-blue" id="wtv-home-how" aria-labelledby="wtv-home-how-title">
        <h2 id="wtv-home-how-title">How it works</h2>
        <ol class="wtv-home-steps">
          <li><b>Open any article</b>, exactly as on Wikipedia: search above, or follow a link.</li>
          <li><b>Press <span class="wtv-home-chip">▶ Watch</span></b> beside its title.</li>
          <li>The article becomes a short <b>TV episode</b>, written and filmed live by AI while you watch. The first picture comes in about 15 seconds.</li>
        </ol>
        <p>Pick one of ${styles} show styles, from a nature documentary to a telenovela, or let it surprise you. Turn the TV off at any time to get the page back.</p>
      </section>
    </div>

    <section class="wtv-home-box wtv-home-box-purple" aria-labelledby="wtv-home-tonight">
      <h2 id="wtv-home-tonight">Also on tonight</h2>
      <ol class="wtv-home-gallery">${gallery.map(thumb).join("")}
      </ol>
      <p class="wtv-home-more">Can&rsquo;t decide? <a href="/wiki/Special:Random?watch=tv">Watch a random article</a> · <a href="/wiki/Main_Page">Browse Wikipedia&rsquo;s front page</a></p>
    </section>
  </main>

  <footer class="wtv-home-footer">
    <p>Articles and pictures are from <a href="https://www.wikipedia.org/" rel="noopener">Wikipedia</a>, available under the <a href="https://creativecommons.org/licenses/by-sa/4.0/" rel="noopener">Creative Commons Attribution-ShareAlike License</a>. ${APP.station} is not affiliated with the Wikimedia Foundation.</p>
    <p class="wtv-home-footer-links"><a href="${reactor}" target="_blank" rel="noopener">Real-time video by Reactor</a><a href="${esc(APP.sourceUrl)}" target="_blank" rel="noopener">Make your own</a><a href="/wiki/Main_Page">Wikipedia&rsquo;s front page</a></p>
  </footer>
</div>
</body>
</html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
