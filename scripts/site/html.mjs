// Общий каркас HTML-страницы: <head> с Open Graph и JSON-LD, меню, подвал. Плюс мелкие помощники.
import { BASE } from "../../config.mjs";
import { pathOf } from "./model.mjs";

export const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ld = (obj) => `<script type="application/ld+json">\n${JSON.stringify(obj, null, 2).replace(/</g, "\\u003c")}\n</script>`;

// Относительная ссылка с одной страницы на другую (чтобы сайт работал и локально, и на GitHub Pages)
export const rel = (from, to) => "../".repeat(pathOf(from).split("/").length - 1) + pathOf(to);
export const a = (from, to, text) => `<a href="${rel(from, to)}">${esc(text)}</a>`;
export const ext = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;
export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

const NAV = [["index", "Home"], ["graph", "Graph"], ["people", "People"], ["tracks", "Tracks"],
  ["sparql", "SPARQL"], ["vocab", "Vocabulary"], ["data", "Data & quality"]];

export function page({ uri, title, body, jsonld, desc = "", ogType = "website", head = "" }) {
  const root = "../".repeat(pathOf(uri).split("/").length - 1);
  const og = [["og:title", title], ["og:type", ogType], ["og:url", uri], ["og:site_name", "Charli XCX collaboration map"],
    ...(desc ? [["og:description", desc]] : [])]
    .map(([k, v]) => `<meta property="${k}" content="${esc(v)}">`).join("\n");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(title)} — Charli XCX collaboration map</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
${desc ? `<meta name="description" content="${esc(desc)}">\n` : ""}<link rel="canonical" href="${esc(uri)}">
${og}
<link rel="stylesheet" href="${root}assets/style.css">
${head}${jsonld ? ld(jsonld) : ""}
</head>
<body>
<nav>${NAV.map(([p, label]) => `<a href="${root}${p}.html"${uri === (p === "index" ? BASE : BASE + p) ? ' class="on"' : ""}>${label}</a>`).join("")}</nav>
<main>
${body}
</main>
<footer>Data: MusicBrainz (CC0), Discogs, Wikidata (CC0), Charli XCX Wiki and SOPHIE Wiki (CC BY-SA 3.0).
Student project for <i>Data Semantics for Arts</i>, University of Genoa.</footer>
</body>
</html>
`;
}

// Поле «найти» над списком: прячет строки без введённого текста и пустые разделы (без сервера).
// data-find у строки — другие имена, по которым её тоже находим.
export const filterBox = (what) => `<input type="search" class="filter" placeholder="Find ${what}…" aria-label="Find ${what}">
<p class="none" hidden>Nothing found.</p>
<script>
document.querySelector(".filter").addEventListener("input", (e) => {
  const q = e.target.value.trim().toLowerCase();
  const rows = [...document.querySelectorAll("main li")];
  for (const li of rows) li.hidden = q && !(li.textContent + " " + (li.dataset.find || "")).toLowerCase().includes(q);
  for (const s of document.querySelectorAll("main section")) s.hidden = !s.querySelector("li:not([hidden])") || (!q && "searchOnly" in s.dataset);
  document.querySelector(".none").hidden = rows.some((li) => !li.hidden);
});
</script>`;
