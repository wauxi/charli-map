// Validate all generated HTML JSON-LD blocks and run SHACL validation over docs/data.jsonld + docs/vocab.ttl.
// Usage: npm run validate   (outputs console summary and writes queries/validation.md)
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BASE, OUT, file, withBase } from "../config.mjs";

const toolsPkg = file(".tools/package.json");
if (!existsSync(file(".tools/node_modules/oxigraph")) || !existsSync(file(".tools/node_modules/shacl-engine"))) {
  console.error("Missing validation tools in .tools/. Run: npm run tools");
  process.exit(1);
}

const require = createRequire(toolsPkg);
const ox = require("oxigraph");
const { Validator } = require("shacl-engine");
const rdf = require("@rdfjs/dataset").default;

const SITE = fileURLToPath(OUT);
const ABS_URI = /^https?:\/\/\S+$/;
const SH_NS = "http://www.w3.org/ns/shacl#";
const RDF_TYPE = ox.namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type");
const SH_TARGET_CLASS = ox.namedNode(`${SH_NS}targetClass`);

// ---------- 1. Check JSON-LD inside every HTML page ----------
const htmlFiles = [];
function collectHtml(dir) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, ent.name);
    if (ent.isDirectory()) collectHtml(full);
    else if (ent.name.endsWith(".html")) htmlFiles.push(full);
  }
}
collectHtml(SITE);
htmlFiles.sort();

let jsonLdBlocks = 0;
let firstContext = null;
const pageErrors = [];

function checkAbsoluteUris(node, idProps, pagePath) {
  if (Array.isArray(node)) {
    for (const item of node) checkAbsoluteUris(item, idProps, pagePath);
    return;
  }
  if (!node || typeof node !== "object") return;
  if ("@id" in node) {
    if (typeof node["@id"] !== "string" || !ABS_URI.test(node["@id"])) {
      pageErrors.push(`${pagePath}: non-absolute @id "${node["@id"]}"`);
    }
  }
  for (const [k, v] of Object.entries(node)) {
    if (k === "@context" || k === "@id") continue;
    if (idProps.has(k)) {
      for (const item of Array.isArray(v) ? v : [v]) {
        const val = typeof item === "string" ? item : item?.["@id"];
        if (typeof val !== "string" || !ABS_URI.test(val)) {
          pageErrors.push(`${pagePath}: non-absolute URI in "${k}": "${val}"`);
        }
      }
    } else {
      checkAbsoluteUris(v, idProps, pagePath);
    }
  }
}

for (const fullPath of htmlFiles) {
  const relPath = fullPath.slice(SITE.length);
  const html = readFileSync(fullPath, "utf8");
  const matches = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  if (!matches.length) {
    pageErrors.push(`${relPath}: missing <script type="application/ld+json">`);
    continue;
  }
  for (const m of matches) {
    jsonLdBlocks++;
    let doc;
    try {
      doc = JSON.parse(m[1]);
    } catch (err) {
      pageErrors.push(`${relPath}: JSON.parse failed (${err.message})`);
      continue;
    }
    const ctx = doc["@context"];
    if (!firstContext) firstContext = JSON.stringify(ctx);
    else if (JSON.stringify(ctx) !== firstContext) {
      pageErrors.push(`${relPath}: inconsistent @context`);
    }
    const idProps = new Set(
      Object.entries(ctx || {})
        .filter(([, def]) => def && typeof def === "object" && def["@type"] === "@id")
        .map(([k]) => k)
    );
    checkAbsoluteUris(doc["@graph"] || doc, idProps, relPath);
  }
}

// ---------- 2. SHACL validation over data.jsonld + vocab.ttl + inference.ru ----------
const store = new ox.Store();
store.load(readFileSync(new URL("data.jsonld", OUT), "utf8"), { format: "application/ld+json" });
const fromPages = store.size;

// SHACL only looks at what a shape names, so three checks are done here on the triples of the pages.
const termErrors = [];
{
  const NS = { schema: "https://schema.org/", mc: `${BASE}vocab#`, prov: "http://www.w3.org/ns/prov#", rdf: "http://www.w3.org/1999/02/22-rdf-syntax-ns#" };
  const ns = Object.entries(NS).map(([p, u]) => `PREFIX ${p}: <${u}>`).join("\n") + "\n";
  const short = (u) => { for (const [p, x] of Object.entries(NS)) if (u.startsWith(x)) return `${p}:${u.slice(x.length)}`; return u; };
  // a) Only known terms: every mc: term must be defined in vocab.ttl, every other one must be in this list
  const vocab = new ox.Store();
  vocab.load(readFileSync(new URL("vocab.ttl", OUT), "utf8"), { format: "text/turtle" });
  const known = new Set(vocab.match(null, RDF_TYPE, null, null).map((q) => q.subject.value).filter((u) => u.startsWith(NS.mc)));
  for (const t of `schema:about schema:alternateName schema:byArtist schema:citation schema:composer schema:creator schema:dateCreated
    schema:dateModified schema:datePublished schema:description schema:distribution schema:encodingFormat schema:contentUrl schema:hasPart
    schema:inAlbum schema:isBasedOn schema:isPartOf schema:itemListElement schema:license schema:mainEntity schema:member schema:memberOf
    schema:name schema:numTracks schema:numberOfItems schema:producer schema:recordingOf schema:sameAs schema:track schema:url
    schema:CollectionPage schema:DataDownload schema:Dataset schema:ItemList schema:MusicAlbum schema:MusicComposition schema:MusicGroup
    schema:MusicRecording schema:Person schema:PropertyValue schema:value schema:variableMeasured schema:WebPage schema:WebSite prov:wasDerivedFrom rdf:type`.split(/\s+/)) {
    const [p, l] = t.split(":"); known.add(NS[p] + l);
  }
  const used = [...store.query("SELECT DISTINCT ?t WHERE { ?s ?t ?o }"), ...store.query("SELECT DISTINCT ?t WHERE { ?s a ?t }")].map((r) => r.get("t").value);
  for (const u of new Set(used)) if (!known.has(u)) termErrors.push(`unknown term ${short(u)}`);
  // b) No links to a page of ours that does not exist
  for (const r of store.query(`${ns}SELECT DISTINCT ?p ?o WHERE { ?s ?p ?o . FILTER(isIRI(?o) && STRSTARTS(STR(?o), "${BASE}")) FILTER(?p NOT IN (rdf:type, schema:url, schema:isPartOf, schema:contentUrl, schema:hasPart, schema:mainEntity, schema:about)) FILTER NOT EXISTS { ?o a ?c } }`))
    termErrors.push(`${short(r.get("p").value)} points to a missing node ${r.get("o").value}`);
  // c) Every role is written twice (plain property + Credit node): both must name the same agents
  for (const [path, cls] of [["schema:byArtist", "mc:PerformerCredit"], ["schema:producer", "mc:ProducerCredit"], ["mc:featuredArtist", "mc:FeaturingCredit"],
    ["mc:remixer", "mc:RemixerCredit"], ["schema:recordingOf/schema:composer", "mc:WriterCredit"]]) {
    const credit = `?t mc:hasCredit ?c . ?c a ${cls} ; mc:creditedAgent ?a .`;
    for (const r of store.query(`${ns}SELECT DISTINCT ?t ?a WHERE { { ?t a schema:MusicRecording ; ${path} ?a . FILTER NOT EXISTS { ${credit} } } UNION { ${credit} FILTER NOT EXISTS { ?t ${path} ?a } } }`))
      termErrors.push(`${path} and ${cls} disagree about ${short(r.get("a").value)} on ${r.get("t").value}`);
  }
}
store.load(readFileSync(new URL("vocab.ttl", OUT), "utf8"), { format: "text/turtle" });
const withVocab = store.size;
store.update(readFileSync(new URL("queries/inference.ru", OUT), "utf8"));
const totalTriples = store.size;

const shapesStore = new ox.Store();
shapesStore.load(withBase(readFileSync(file("ontology/shapes.ttl"), "utf8")), { format: "text/turtle" });

const dataDataset = rdf.dataset(store.match(null, null, null, null));
const shapesDataset = rdf.dataset(shapesStore.match(null, null, null, null));

const shapeStats = [];
for (const q of shapesDataset.match(null, SH_TARGET_CLASS, null, null)) {
  const target = q.object.value;
  const count = new Set(
    [...dataDataset.match(null, RDF_TYPE, q.object, null)].map((t) => t.subject.value)
  ).size;
  shapeStats.push({
    shape: q.subject.value.split("#").pop(),
    target: target.startsWith(BASE) ? "mc:" + target.split("#").pop() : target.replace(/^https?:\/\/schema\.org\//, "schema:"),
    count,
  });
}
shapeStats.sort((a, b) => b.count - a.count || a.shape.localeCompare(b.shape));

const t0 = performance.now();
const validator = new Validator(shapesDataset, { factory: ox });
const report = await validator.validate({ dataset: dataDataset });
const shaclMs = Math.round(performance.now() - t0);

const violations = [];
const warnings = [];
for (const r of report.results) {
  const sev = r.severity?.value || `${SH_NS}Violation`;
  const entry = {
    severity: sev.split("#").pop(),
    focusNode: r.focusNode?.value || "",
    path: r.path?.value || "",
    message: (r.message || []).map((m) => m.value).join("; ") || "Constraint violated",
  };
  if (sev === `${SH_NS}Warning`) warnings.push(entry);
  else violations.push(entry);
}

const shortUri = (u) => (u.startsWith(BASE) ? u.slice(BASE.length) : u);
const groupByRule = (items) => {
  const map = new Map();
  for (const it of items) {
    const arr = map.get(it.message) || [];
    arr.push(it);
    map.set(it.message, arr);
  }
  return [...map.entries()];
};

// ---------- 3. Console output and Markdown report ----------
console.log(`HTML pages checked: ${htmlFiles.length} (${jsonLdBlocks} JSON-LD blocks, ${pageErrors.length} errors)`);
console.log(`RDF store: ${fromPages} data + ${withVocab - fromPages} vocab + ${totalTriples - withVocab} inferred = ${totalTriples} triples`);
console.log(`SHACL validation (${shaclMs} ms): conforms=${report.conforms}, violations=${violations.length}, warnings=${warnings.length}`);
for (const s of shapeStats) console.log(`  - ${s.shape} (${s.target}): ${s.count} nodes`);
console.log(`Terms, links and double roles: ${termErrors.length} errors`);
for (const e of termErrors.slice(0, 20)) console.log(`  ! ${e}`);
if (pageErrors.length) {
  console.log("Page JSON-LD errors:");
  for (const e of pageErrors.slice(0, 20)) console.log(`  ! ${e}`);
}
if (violations.length) {
  console.log("SHACL violations:");
  for (const v of violations) console.log(`  ! [${v.severity}] ${shortUri(v.focusNode)} — ${v.message}`);
}
if (warnings.length) {
  console.log("SHACL warnings:");
  for (const w of warnings.slice(0, 20)) console.log(`  ? [${w.severity}] ${shortUri(w.focusNode)} — ${w.message}`);
}

const lines = [
  "# Validation report",
  "",
  `Generated by \`npm run validate\` on ${new Date().toISOString().slice(0, 10)} using \`ontology/shapes.ttl\` (\`shacl-engine\` + Oxigraph 0.5.14).`,
  "",
  "## 1. HTML pages & JSON-LD",
  "",
  `- Pages checked: **${htmlFiles.length}**`,
  `- JSON-LD blocks parsed: **${jsonLdBlocks}**`,
  `- Parse / \`@context\` / non-absolute URI errors: **${pageErrors.length}**`,
  "",
];

if (pageErrors.length) {
  lines.push(...pageErrors.slice(0, 20).map((e) => `- \`${e}\``), "");
}

lines.push(
  "### Checks on the triples of the pages",
  "",
  "- Every term is defined in `vocab.ttl` (mc:) or is in the list of schema.org / PROV-O terms we use",
  "- Every link to a node of this site leads to a node that exists",
  "- Every role is written twice (plain property and `mc:Credit` node), and both name the same agents",
  `- Errors: **${termErrors.length}**`,
  "",
  ...termErrors.slice(0, 20).map((e) => `- ${e}`),
  "",
  "What no check here can see: a wrong fact that is well formed, such as a source page naming the wrong producer.",
  ""
);

lines.push(
  "## 2. SHACL validation (`docs/data.jsonld` + `docs/vocab.ttl` + `inference.ru`)",
  "",
  `- Triples validated: **${totalTriples}** (${fromPages} from pages + ${withVocab - fromPages} from vocabulary + ${totalTriples - withVocab} inferred)`,
  `- Validation time: **${shaclMs} ms**`,
  `- Conforms: **${report.conforms}**`,
  `- Violations: **${violations.length}** · Warnings: **${warnings.length}**`,
  "",
  "### Nodes checked per shape",
  "",
  "| Shape | Target class | Nodes checked |",
  "|---|---|---:|",
  ...shapeStats.map((s) => `| \`${s.shape}\` | \`${s.target}\` | ${s.count} |`),
  ""
);

if (violations.length || warnings.length) {
  lines.push("### Findings by rule", "");
  for (const [msg, items] of groupByRule([...violations, ...warnings])) {
    lines.push(`- **${items[0].severity}** (${items.length}): ${msg}`);
    for (const it of items.slice(0, 10)) {
      lines.push(`  - \`${shortUri(it.focusNode)}\``);
    }
    if (items.length > 10) lines.push(`  - … and ${items.length - 10} more`);
  }
  lines.push("");
} else {
  lines.push("No SHACL violations or warnings found.", "");
}

writeFileSync(file("queries/validation.md"), lines.join("\n"));
if (existsSync(new URL("queries/", OUT))) writeFileSync(new URL("queries/validation.md", OUT), lines.join("\n")); // the copy on the site
console.log("→ queries/validation.md");

if (pageErrors.length || termErrors.length || violations.length) {
  process.exitCode = 1;
}
