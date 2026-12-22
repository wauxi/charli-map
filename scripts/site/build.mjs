// Шаг 3 из 3. Генератор сайта: из data/graph-data.json делает папку docs/ —
// HTML-страницы с разметкой JSON-LD, граф, SPARQL, словарь, страницу о качестве данных.
// Запуск: npm run site   (сразу после него collect.mjs собирает docs/data.jsonld для SPARQL)
import { writeFileSync, readFileSync, mkdirSync, rmSync, copyFileSync, existsSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { BASE, OUT, file, withBase } from "../../config.mjs";
import { data, albums, eras, uri, pathOf, people } from "./model.mjs";
import { trackHtml, personHtml, albumHtml, eraHtml, peopleHtml, tracksHtml, indexHtml } from "./pages.mjs";
import { sparqlHtml, queryFiles } from "./sparql.mjs";
import { vocabHtml } from "./vocab.mjs";
import { dataHtml } from "./data-page.mjs";
import { webPageJsonLd } from "./jsonld.mjs";

const out = (f) => new URL(f, OUT);
if (existsSync(OUT)) {
  for (const name of readdirSync(OUT)) {
    rmSync(out(name), { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}
for (const d of ["track", "person", "album", "era", "assets", "queries"]) mkdirSync(out(d), { recursive: true });
const write = (u, html) => writeFileSync(out(pathOf(u)), html);

// страницы сущностей
for (const t of data.tracks) write(uri.track(t.id), trackHtml(t));
for (const p of data.people) write(uri.person(p.id), personHtml(p.id));
for (const a of albums) write(uri.album(a.name), albumHtml(a));
for (const e of eras) write(uri.era(e), eraHtml(e));
// общие страницы
write(BASE, indexHtml());
write(uri.page("people"), peopleHtml());
write(uri.page("tracks"), tracksHtml());
write(uri.page("sparql"), sparqlHtml());
write(uri.page("vocab"), vocabHtml());
write(uri.page("data"), dataHtml());

// граф: страница + данные для него (только то, что нужно графу, и ссылка на страницу каждого узла)
// в шаблон графа вставляем такой же <head>-блок JSON-LD, как у остальных страниц
const graphLd = webPageJsonLd(uri.page("graph"), "Collaboration graph", "Interactive graph of who worked with whom.", BASE);
// "?v=…" changes together with the file, so browsers never run an old script from their cache
const version = (f) => createHash("md5").update(readFileSync(file(`assets/${f}`))).digest("hex").slice(0, 8);
writeFileSync(out("graph.html"), readFileSync(file("templates/graph.html"), "utf8")
  .replace(/assets\/(graph\.(?:js|css))/g, (m, f) => `${m}?v=${version(f)}`)
  .replace("<!--JSONLD-->", () => `<script type="application/ld+json">\n${JSON.stringify(graphLd, null, 2)}\n</script>`));
const page = (u) => pathOf(u);
writeFileSync(out("graph-data.json"), JSON.stringify({
  center: data.center,
  people: data.people.map(({ id, name, group, members, aliases }) => ({ id, name, group, members, aliases, page: page(uri.person(id)) })),
  tracks: data.tracks.map(({ id, title, album, owner, year, status, era, source, outsideCore, otherTitles, alsoOn }) => ({ id, title, album, owner, year, status, era, source, outsideCore, otherTitles, alsoOn, page: page(uri.track(id)) })),
  credits: data.credits.map(({ track, person, role }) => ({ track, person, role })),
}));

// файлы как есть
for (const f of ["style.css", "graph.css", "graph.js"]) copyFileSync(file(`assets/${f}`), out(`assets/${f}`));
// словарь и запросы — с адресом сайта из config.mjs
for (const f of queryFiles()) writeFileSync(out(`queries/${f}`), withBase(readFileSync(file(`queries/${f}`), "utf8")));
writeFileSync(out("vocab.ttl"), withBase(readFileSync(file("ontology/vocab.ttl"), "utf8")));
writeFileSync(out(".nojekyll"), ""); // GitHub Pages: отдавать файлы как есть, без обработки Jekyll

console.log(`Сайт готов: ${data.tracks.length} треков, ${people.size} людей, ${albums.length} альбомов, ${eras.length} эр → docs/`);
