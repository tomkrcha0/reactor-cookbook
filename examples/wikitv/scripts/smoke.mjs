// Check that a running WikiTV works end to end, without opening a browser.
//   npm run smoke                          # http://localhost:5173 (npm run dev)
//   npm run smoke -- https://your.workers.dev
// Exit code 0 means every check passed. It opens no video session (no GPU time),
// but it does mint one session token and run the planner and the director once.

const base = (process.argv[2] ?? "http://localhost:5173").replace(/\/$/, "");
let failed = 0;

async function check(name, fn) {
  const started = Date.now();
  try {
    const note = await fn();
    console.log(`ok    ${name} (${((Date.now() - started) / 1000).toFixed(1)}s)${note ? ` - ${note}` : ""}`);
    return true;
  } catch (error) {
    failed += 1;
    console.log(`FAIL  ${name}: ${error instanceof Error ? error.message : error}`);
    return false;
  }
}

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

let plan = null;

await check("root is the home page, with its line-up", async () => {
  const res = await fetch(`${base}/`, { redirect: "manual" });
  expect(res.status === 200, `expected 200, got ${res.status}`);
  const html = await res.text();
  expect(html.includes('class="wtv-home-featured-img"'), "no featured episode");
  const thumbs = (html.match(/class="wtv-home-thumb"/g) ?? []).length;
  expect(thumbs === 10, `expected 10 articles in the gallery, got ${thumbs}`);
});

await check("article page is proxied with the client injected", async () => {
  const html = await (await fetch(`${base}/wiki/Octopus?vibe=scifi`)).text();
  const block = html.match(/<script[^>]*id="wtv-data"[^>]*>([^<]+)<\/script>/);
  expect(block, "no #wtv-data block: the Worker did not rewrite the page");
  const page = JSON.parse(block[1]);
  expect(page.watchable, "the page is not marked watchable");
  const styles = Object.keys(page.styles);
  expect(styles[0] === "auto" && styles[1] === "kids", "the pickers should start with Surprise me and Kids' TV");
  expect(page.vibe === "scifi" && page.styles.scifi, "the sci-fi watch link did not select its style");
  expect(page.styles.romcom?.label === "Romantic Comedy", "the romcom picker label should be Romantic Comedy");
  expect(/<script type="module" src="[^"]*(wtv-client\.js|main\.tsx)">/.test(html), "the client script is not injected");
});

await check("session token (REACTOR_API_KEY)", async () => {
  const res = await fetch(`${base}/api/token`);
  const data = await res.json();
  expect(res.ok && typeof data.jwt === "string", data.error ?? `status ${res.status}`);
});

await check("planner (/api/plan)", async () => {
  const res = await fetch(`${base}/api/plan`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ slug: "Octopus", vibe: "documentary" }),
  });
  const data = await res.json();
  expect(res.ok && data.plan?.chapters?.length >= 3, data.error ?? `status ${res.status}`);
  plan = data.plan;
  expect(plan.look?.trim(), "the plan has no visual style");
  expect(plan.chapters.every((chapter) => chapter.camera?.trim()), "a chapter has no camera direction");
  const fallback = data.model === "@cf/openai/gpt-oss-20b" ? " (the Workers AI fallback: see README, Change the LLM)" : "";
  const kept = data.cached ? " (from the cache: the planner was not called)" : "";
  return `"${plan.show}", ${plan.chapters.length} chapters, written by ${data.model}${fallback}${kept}`;
});

if (plan) {
  await check("director (/api/director)", async () => {
    const chapter = plan.chapters[0];
    const res = await fetch(`${base}/api/director`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "Octopus",
        show: plan.show,
        format: plan.format,
        look: plan.look,
        bible: plan.bible,
        voice: plan.voice,
        chapter,
        number: 1,
        total: plan.chapters.length,
        recent: [],
        clip: { kind: "t2va" },
      }),
    });
    const data = await res.json();
    expect(res.ok && typeof data.prompt === "string", data.error ?? `status ${res.status}`);
    expect(data.prompt.includes("<d>[English]"), "the prompt has no spoken line");
    expect(data.prompt.includes(plan.look.trim()), "the prompt lost the plan's visual style");
    expect(typeof plan.voice === "string", "the plan has no voice");
    expect(data.prompt.includes(plan.voice.trim().replace(/[.,;:\s]+$/, "")), "the prompt does not repeat the plan's voice");
    if (!chapter.host) expect(data.prompt.includes("says in an off-screen voiceover"), "an off-screen line is not marked as a voiceover");
  });
}

if (plan) {
  await check("script editor (/api/script)", async () => {
    const res = await fetch(`${base}/api/script`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "Octopus",
        serious: false,
        vibe: "documentary",
        show: plan.show,
        format: plan.format,
        voice: plan.voice,
        story: plan.story,
        chapters: plan.chapters.map((c, i) => ({ title: c.title, beat: c.beat, line: c.line, dark: c.dark, host: c.host, fact: plan.facts?.[i] })),
      }),
    });
    const data = await res.json();
    expect(res.ok && Array.isArray(data.order) && data.order.length === plan.chapters.length, data.error ?? `status ${res.status}`);
    expect(data.order[0] === 0 && data.lines[0] === plan.chapters[0].line, "chapter 1 moved or changed");
    return `${(data.ms / 1000).toFixed(1)}s on ${data.model}`;
  });
}

console.log(failed ? `\n${failed} check(s) failed against ${base}` : `\nAll checks passed against ${base}`);
process.exit(failed ? 1 : 0);
