import { createRoot } from "react-dom/client";
import type { PageData } from "../shared/show";
import { App } from "./App";
import { startAnalytics } from "./analytics";
import css from "./client.css?inline";

// No web fonts: like Wikipedia, the app sets its type in the reader's own system faces
// (Georgia for headings, the system sans for everything else; see client.css).
const style = document.createElement("style");
style.id = "wtv-style";
style.textContent = css;
document.head.append(style);

// In `npm run dev`, a style edit swaps in place instead of reloading the page,
// so an episode on screen keeps playing.
if (import.meta.hot) {
  import.meta.hot.accept("./client.css?inline", (mod) => {
    if (mod) style.textContent = mod.default as string;
  });
}

const data = JSON.parse(document.getElementById("wtv-data")?.textContent ?? "null") as PageData | null;
const root = document.getElementById("wtv-root");
if (data) startAnalytics(data);
if (data && root) createRoot(root).render(<App page={data} />);
