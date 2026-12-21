// Страница словаря vocab.html: читает ontology/vocab.ttl и показывает каждый термин mc: с якорем,
// чтобы адрес термина (…/vocab#ProducerCredit) открывался в браузере и объяснял себя.
// Turtle разбираем маленьким парсером: его хватает на наш файл и на обычный экспорт из Protégé.
import { readFileSync } from "node:fs";
import { VOCAB, file, withBase } from "../../config.mjs";
import { data, uri, ROLES } from "./model.mjs";
import { page, esc, ext } from "./html.mjs";
import { webPageJsonLd } from "./jsonld.mjs";

// ---------- мини-парсер Turtle ----------
function tokenize(src) {
  const out = [];
  for (let i = 0; i < src.length;) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === "#") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (ch === "<") { const j = src.indexOf(">", i); out.push({ iri: src.slice(i + 1, j) }); i = j + 1; continue; }
    if (ch === '"') {
      let j = i + 1, v = "";
      while (src[j] !== '"') { if (src[j] === "\\") j++; v += src[j++]; }
      j++;
      const m = src.slice(j).match(/^(@[a-zA-Z-]+|\^\^\S+?(?=[\s;,.]))?/);
      out.push({ lit: v, lang: m[0].startsWith("@") ? m[0].slice(1) : undefined }); i = j + m[0].length; continue;
    }
    if (";,.[]".includes(ch)) { out.push({ p: ch }); i++; continue; }
    const m = src.slice(i).match(/^[^\s;,\[\]]+?(?=[\s;,\[\]]|\.(\s|$))/);
    out.push({ name: m[0] }); i += m[0].length;
  }
  return out;
}
function parseTurtle(src) {
  const toks = tokenize(src), prefixes = {}, triples = [];
  let i = 0, bn = 0;
  const term = (t) => t.iri ?? (t.lit !== undefined ? t : t.name === "a" ? "http://www.w3.org/1999/02/22-rdf-syntax-ns#type"
    : (([pre, local]) => (prefixes[pre] ?? "") + local)(t.name.split(/:(.*)/s)));
  function object() {
    if (toks[i].p === "[") { i++; const b = `_:b${bn++}`; predicates(b); i++; return b; }
    return term(toks[i++]);
  }
  function predicates(s) {
    while (i < toks.length && toks[i].p !== "." && toks[i].p !== "]") {
      if (toks[i].p === ";") { i++; continue; }
      const p = term(toks[i++]);
      do { triples.push([s, p, object()]); } while (toks[i]?.p === "," && ++i);
    }
  }
  while (i < toks.length) {
    if (toks[i].name === "@prefix" || toks[i].name?.toUpperCase() === "PREFIX") {
      prefixes[toks[i + 1].name.replace(/:$/, "")] = toks[i + 2].iri; i += toks[i].name === "@prefix" ? 4 : 3; continue;
    }
    predicates(object());
    i++; // точка
  }
  return { prefixes, triples };
}

// ---------- страница ----------
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#", RDFS = "http://www.w3.org/2000/01/rdf-schema#", OWL = "http://www.w3.org/2002/07/owl#";
const KNOWN = { "https://schema.org/": "schema:", "http://www.w3.org/ns/prov#": "prov:", [OWL]: "owl:", [RDFS]: "rdfs:", [VOCAB]: "mc:" };
const short = (iri) => { for (const [ns, p] of Object.entries(KNOWN)) if (iri.startsWith(ns)) return p + iri.slice(ns.length); return iri; };
const link = (iri) => iri.startsWith(VOCAB) ? `<a href="#${esc(iri.slice(VOCAB.length))}"><code>${esc(short(iri))}</code></a>`
  : ext(iri, short(iri)).replace(/>([^<]+)<\/a>$/, "><code>$1</code></a>");

// Сколько раз термин встречается в данных сайта — чтобы было видно, что словарь используется
function usage() {
  const n = {};
  const add = (k, v = 1) => (n[k] = (n[k] || 0) + v);
  for (const c of data.credits) { add(ROLES[c.role].cls.slice(3)); add("hasCredit"); add("creditedAgent"); }
  for (const t of data.tracks) {
    if (t.status !== "released") add("UnreleasedRecording");
    if (t.status === "leaked") add("LeakedRecording");
    if (t.status === "unleaked") add("UnleakedRecording");
    if (t.era) add("era");
  }
  for (const c of data.credits) { const prop = ROLES[c.role].prop; if (prop?.startsWith("mc:")) add(prop.slice(3)); }
  add("Era", new Set(data.tracks.map((t) => t.era).filter(Boolean)).size);
  return n;
}

export function vocabHtml() {
  const { triples } = parseTurtle(withBase(readFileSync(file("ontology/vocab.ttl"), "utf8")));
  const about = (s) => triples.filter((t) => t[0] === s);
  const val = (s, p) => about(s).filter((t) => t[1] === p).map((t) => t[2]);
  const ontology = triples.find((t) => t[1] === RDF + "type" && t[2] === OWL + "Ontology")?.[0];
  const terms = [...new Set(triples.map((t) => t[0]).filter((s) => s.startsWith(VOCAB)))];
  const isClass = (s) => val(s, RDF + "type").includes(OWL + "Class");
  const used = usage();
  const subOf = (s, p) => triples.filter((t) => t[1] === p && t[2] === s).map((t) => t[0]);
  const card = (s) => {
    const local = s.slice(VOCAB.length);
    const types = val(s, RDF + "type").filter((x) => x !== OWL + "Class" && x !== OWL + "ObjectProperty").map((x) => short(x).replace("owl:", ""));
    const rows = [
      ["subclass of", val(s, RDFS + "subClassOf")], ["subclasses", subOf(s, RDFS + "subClassOf")],
      ["subproperty of", val(s, RDFS + "subPropertyOf")], ["domain", val(s, RDFS + "domain")], ["range", val(s, RDFS + "range")],
      ["disjoint with", [...val(s, OWL + "disjointWith"), ...subOf(s, OWL + "disjointWith")]],
    ].filter(([, v]) => v.length);
    const label = val(s, RDFS + "label")[0]?.lit, comment = val(s, RDFS + "comment")[0]?.lit;
    return `<section class="term" id="${esc(local)}">
<h3><code>mc:${esc(local)}</code>${label ? ` <span class="meta">— ${esc(label)}</span>` : ""}${types.map((t) => ` <span class="tag">${esc(t)}</span>`).join("")}</h3>
${comment ? `<p>${esc(comment)}</p>` : ""}
${rows.length ? `<table class="kv">${rows.map(([k, v]) => `<tr><th>${k}</th><td>${v.map(link).join(", ")}</td></tr>`).join("")}</table>` : ""}
<p class="meta"><code>${esc(s)}</code>${used[local] ? ` · used ${used[local]} times in the data` : ""}</p>
</section>`;
  };
  const classes = terms.filter(isClass), props = terms.filter((s) => !isClass(s));
  // адрес этой страницы = IRI онтологии (…/vocab), поэтому в RDF страница и owl:Ontology — один узел
  return page({ uri: uri.page("vocab"), title: "Vocabulary",
    jsonld: webPageJsonLd(uri.page("vocab"), "mc: vocabulary", "Classes and properties added to schema.org."),
    head: `<link rel="alternate" type="text/turtle" href="vocab.ttl">\n`,
    desc: "The mc: vocabulary: classes and properties added to schema.org for unreleased recordings, credits and their provenance.",
    body: `<h1>${esc(val(ontology, RDFS + "label")[0]?.lit || "Vocabulary")}</h1>
<p>${esc(val(ontology, RDFS + "comment")[0]?.lit || "")}</p>
<p class="meta">Namespace <code>${esc(VOCAB)}</code> (prefix <code>mc:</code>) · download as <a href="vocab.ttl">Turtle</a> ·
everything else comes from ${ext("https://schema.org/", "schema.org")} and ${ext("https://www.w3.org/TR/prov-o/", "PROV-O")}.</p>
<p class="meta">Contents: ${[...classes, ...props].map((s) => `<a href="#${esc(s.slice(VOCAB.length))}">${esc(s.slice(VOCAB.length))}</a>`).join(" · ")}</p>
<h2>Classes (${classes.length})</h2>
${classes.map(card).join("\n")}
<h2>Properties (${props.length})</h2>
${props.map(card).join("\n")}` });
}
