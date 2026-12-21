// Browser SPARQL runner. Queries live in queries/*.rq. Oxigraph WASM, docs/data.jsonld (~4.4 MB),
// and docs/vocab.ttl are loaded lazily on first run (or via the Load button) with download progress.
import { readFileSync, readdirSync } from "node:fs";
import { BASE, file, withBase } from "../../config.mjs";
import { uri } from "./model.mjs";
import { page, esc } from "./html.mjs";
import { webPageJsonLd } from "./jsonld.mjs";

export const queryFiles = () => readdirSync(file("queries")).filter((f) => /\.(rq|ru|md)$/.test(f));

export function sparqlHtml() {
  const queries = readdirSync(file("queries")).filter((f) => f.endsWith(".rq")).sort().map((f) => {
    const text = withBase(readFileSync(file(`queries/${f}`), "utf8"));
    return { file: f, title: text.split("\n")[0].replace(/^#\s*/, ""), text };
  });
  const inference = withBase(readFileSync(file("queries/inference.ru"), "utf8"));
  const js = (x) => JSON.stringify(x).replace(/</g, "\\u003c");
  return page({ uri: uri.page("sparql"), title: "SPARQL",
    jsonld: webPageJsonLd(uri.page("sparql"), "SPARQL", "The competency questions answered with SPARQL over the site's own data.", `${BASE}data.jsonld`),
    desc: "The project's competency questions, answered with SPARQL queries in the browser.",
    body: `<h1>SPARQL</h1>
<p>The project's questions, asked of the site's own data in SPARQL. Everything runs in your browser:</p>
<ol class="meta">
<li><a href="data.jsonld">data.jsonld</a> — all JSON-LD markup of all pages (collected by a crawler that follows the links, like a search engine);</li>
<li><a href="vocab.ttl">vocab.ttl</a> — our vocabulary (<a href="vocab.html">readable version</a>);</li>
<li><a href="queries/inference.ru">inference rules</a> — subclasses, subproperties, symmetry (what a reasoner would add);</li>
<li>the <a href="https://github.com/oxigraph/oxigraph">Oxigraph</a> engine runs the query.</li>
</ol>
<p class="meta"><span id="status">Engine and data (~4.4 MB) load on demand when you run a query.</span> <button id="load" class="btn">Load data &amp; engine</button></p>
<p id="prog" class="bar" hidden><i id="progFill" style="width:0%"></i></p>
<div class="qbtns">${queries.map((q, i) => `<button data-i="${i}">${esc(q.title)}</button>`).join("")}</div>
<textarea id="q" spellcheck="false" aria-label="SPARQL query"></textarea>
<p><button id="run">Run ▶</button> <span id="time" class="meta"></span> <a class="meta" id="file" href=""></a></p>
<div id="out"></div>
<script type="module">
const QUERIES = ${js(queries)};
const INFERENCE = ${js(inference)};
const SITE = ${js(BASE)};
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let store = null;
let loadingPromise = null;

function choose(i) {
  $("q").value = QUERIES[i].text;
  $("file").textContent = "queries/" + QUERIES[i].file; $("file").href = "queries/" + QUERIES[i].file;
  for (const b of document.querySelectorAll(".qbtns button")) b.classList.toggle("on", +b.dataset.i === i);
  history.replaceState(null, "", "#" + QUERIES[i].file);
}
const fromHash = () => Math.max(0, QUERIES.findIndex((q) => q.file === decodeURIComponent(location.hash.slice(1))));
choose(fromHash());
document.querySelector(".qbtns").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { choose(+b.dataset.i); run(); } });

const nextPaint = () => new Promise((r) => setTimeout(r, 0));
function setProgress(pct, text) {
  $("prog").hidden = false;
  $("progFill").style.width = Math.max(0, Math.min(100, pct)) + "%";
  $("status").textContent = text;
}
async function fetchTextWithProgress(url, startPct, endPct) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(\`Failed to fetch \${url}: HTTP \${res.status}\`);
  const total = Number(res.headers.get("Content-Length")) || 0;
  if (!res.body) return res.text();
  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    const mb = (loaded / 1048576).toFixed(1);
    if (total > 0) {
      const ratio = Math.min(1, loaded / total);
      const totalMb = (total / 1048576).toFixed(1);
      setProgress(startPct + (endPct - startPct) * ratio, \`Downloading \${url} (\${mb} / \${totalMb} MB)…\`);
    } else {
      setProgress((startPct + endPct) / 2, \`Downloading \${url} (\${mb} MB)…\`);
    }
  }
  const buf = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) { buf.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(buf);
}

async function ensureLoaded() {
  if (store) return store;
  if (loadingPromise) return loadingPromise;
  if (location.protocol === "file:") {
    $("status").innerHTML = "This page needs a web server: run <code>npm run serve</code> and open http://localhost:8765/sparql.html";
    throw new Error("file://");
  }
  loadingPromise = (async () => {
    try {
      setProgress(5, "Loading Oxigraph WASM engine…");
      const oxigraph = await import("https://cdn.jsdelivr.net/npm/oxigraph@0.5.14/web.js");
      await oxigraph.default();
      setProgress(12, "Downloading data.jsonld and vocab.ttl…");
      const [data, vocab] = await Promise.all([
        fetchTextWithProgress("data.jsonld", 12, 75),
        fetch("vocab.ttl").then((r) => {
          if (!r.ok) throw new Error(\`Failed to fetch vocab.ttl: HTTP \${r.status}\`);
          return r.text();
        }),
      ]);
      setProgress(80, "Parsing JSON-LD and vocabulary…");
      await nextPaint();
      const s = new oxigraph.Store();
      s.load(data, { format: "application/ld+json" });
      const fromPages = s.size;
      s.load(vocab, { format: "text/turtle" });
      const withVocab = s.size;
      setProgress(92, "Applying inference rules…");
      await nextPaint();
      s.update(INFERENCE);
      store = s;
      $("prog").hidden = true;
      $("load").hidden = true;
      $("status").textContent = \`Triples: \${fromPages} from the pages + \${withVocab - fromPages} from the vocabulary + \${store.size - withVocab} inferred = \${store.size}.\`;
      return store;
    } catch (err) {
      loadingPromise = null;
      $("prog").hidden = true;
      $("status").textContent = \`Load failed: \${err.message || err}\`;
      throw err;
    }
  })();
  return loadingPromise;
}

// Render links to our own site as relative paths so they also work locally
const show = (term) => {
  if (term.termType !== "NamedNode")
    return esc(term.value).replace(/https?:\\/\\/\\S+/g, (u) => \`<a href="\${u}">\${u.replace(/^https?:\\/\\/(www\\.)?/, "").slice(0, 40)}…</a>\`);
  const v = term.value;
  const local = v.startsWith(SITE);
  const href = local ? v.slice(SITE.length).replace(/^([^#]*)/, (p) => (p || "index") + ".html") : v;
  const label = local ? v.slice(SITE.length) : v.replace(/^https?:\\/\\/(www\\.)?/, "");
  return \`<a href="\${esc(href)}">\${esc(label)}</a>\`;
};
async function run() {
  try {
    const s = await ensureLoaded();
    const t0 = performance.now();
    const rows = s.query($("q").value);
    const ms = Math.round(performance.now() - t0);
    if (!Array.isArray(rows)) { $("out").textContent = String(rows); return; }
    if (!rows.length) { $("time").textContent = \`0 rows · \${ms} ms\`; $("out").textContent = "Nothing matches. If you changed a name in the query, check its spelling: small letters for a title in CQ1, the exact name for a person."; return; }
    const cols = [...new Set(rows.flatMap((r) => [...r.keys()]))];
    $("time").textContent = \`\${rows.length} rows · \${ms} ms\`;
    $("out").innerHTML = \`<table><tr>\${cols.map((c) => \`<th>?\${esc(c)}</th>\`).join("")}</tr>\${
      rows.map((r) => \`<tr>\${cols.map((c) => \`<td>\${r.get(c) ? show(r.get(c)) : ""}</td>\`).join("")}</tr>\`).join("")}</table>\`;
  } catch (e) { $("time").textContent = ""; $("out").innerHTML = \`<pre class="err">\${esc(e.message || e)}</pre>\`; }
}
$("load").addEventListener("click", run);
$("run").addEventListener("click", run);
$("q").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) run(); });
</script>` });
}
