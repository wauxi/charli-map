// Страница «Data & quality»: откуда данные, сколько фактов подтверждено несколькими источниками,
// какие записи о людях склеены и почему, известные пробелы. Почти готовый кусок evaluation report.
import { BASE } from "../../config.mjs";
import { data, mergedPeople, ROLES, STATUS, SOURCE_KINDS, uri, people, tracks, sourcesOf, isMb } from "./model.mjs";
import { CONTEXT } from "./jsonld.mjs";
import { page, esc, a, ext } from "./html.mjs";

const pct = (n, all) => all ? `${Math.round((n / all) * 100)}%` : "–";
const bar = (n, all) => `<span class="bar"><i style="width:${all ? (n / all) * 100 : 0}%"></i></span>`;

const SOURCE_INFO = {
  "MusicBrainz": ["https://musicbrainz.org", "CC0", "Released recordings, their credits and artist relations (API, 1 request/s)."],
  "Discogs": ["https://www.discogs.com", "Discogs API terms", "Release credits for tracks already in the map (confirms or adds roles)."],
  "Charli XCX Wiki": ["https://charlixcx.fandom.com", "CC BY-SA 3.0", "Unreleased songs (with eras and leak status) and released collaborations."],
  "SOPHIE Wiki": ["https://msmsmsm.fandom.com", "CC BY-SA 3.0", "Unreleased SOPHIE songs and her work for other artists."],
  "Article": [null, "—", "Press article cited by hand for a track that the databases do not have (singasong)."],
  "Manual": [null, "—", "Roles added by the authors where no source was found (such a credit has no prov:wasDerivedFrom)."],
};

export function dataHtml() {
  const u = uri.page("data");
  const cs = data.credits;
  const kindsOf = (c) => new Set(sourcesOf(c).map((s) => s.kind));
  const byKind = Object.fromEntries(SOURCE_KINDS.map((k) => [k, { any: 0, only: 0 }]));
  const confirm = [0, 0, 0, 0]; // 1, 2, 3, 4+ источника
  const byRole = {};
  for (const c of cs) {
    const ks = kindsOf(c);
    for (const k of ks) { byKind[k].any++; if (ks.size === 1) byKind[k].only++; }
    confirm[Math.min(ks.size, 4) - 1]++;
    const r = (byRole[c.role] ??= { all: 0, multi: 0 });
    r.all++; if (ks.size > 1) r.multi++;
  }
  const multi = cs.length - confirm[0];
  const status = Object.fromEntries(Object.keys(STATUS).map((s) => [s, data.tracks.filter((t) => t.status === s).length]));
  const released = status.released;
  const toCheck = data.tracks.filter((t) => t.status === "unreleased").sort((x, y) => x.title.localeCompare(y.title));
  const wikiOnlyTracks = data.tracks.filter((t) => t.status === "released" && !isMb(t.id)).length;
  const peopleOrigin = { "MusicBrainz": 0, "Discogs only": 0, "wiki only": 0, "manual": 0 };
  for (const p of data.people) peopleOrigin[isMb(p.id) ? "MusicBrainz" : p.id.startsWith("discogs:") ? "Discogs only" : p.id.startsWith("manual:") ? "manual" : "wiki only"]++;
  const withWd = data.people.filter((p) => p.wikidata).length;
  const manual = cs.filter((c) => c.source === "manual");
  const byWd = mergedPeople.filter((m) => m.why.startsWith("Wikidata")).length;
  // one row per person, with all the other names together
  const merges = new Map();
  for (const m of mergedPeople) {
    const row = merges.get(m.id) || merges.set(m.id, { kept: m.kept, names: new Set(), how: new Set() }).get(m.id);
    for (const n of people.get(m.id).aliases || []) row.names.add(n);
    row.how.add(m.why.startsWith("Wikidata") ? "Wikidata" : m.why.startsWith("MusicBrainz") ? "MusicBrainz" : "manual list");
  }
  const mergeRows = [...merges.values()].filter((m) => m.names.size).sort((x, y) => x.kept.localeCompare(y.kept));
  const byMb = mergedPeople.filter((m) => m.why.startsWith("MusicBrainz")).length;
  const personLink = (name) => {
    const p = data.people.find((x) => x.name === name);
    return p ? a(u, uri.person(p.id), name) : esc(name);
  };

  const dataset = {
    "@context": CONTEXT, "@id": `${BASE}data.jsonld`, "@type": "Dataset", name: "Charli XCX collaboration map — data",
    description: "Credits of released and unreleased recordings around Charli XCX, A. G. Cook and SOPHIE, with the source of every credit.",
    url: u, license: "https://creativecommons.org/licenses/by-sa/3.0/",
    isBasedOn: Object.values(SOURCE_INFO).map(([url]) => url).filter(Boolean),
    distribution: { "@type": "DataDownload", encodingFormat: "application/ld+json", contentUrl: `${BASE}data.jsonld` },
    variableMeasured: [
      { "@type": "PropertyValue", name: "credits", value: cs.length },
      { "@type": "PropertyValue", name: "credits confirmed by two or more sources", value: multi },
      { "@type": "PropertyValue", name: "recordings", value: data.tracks.length },
      { "@type": "PropertyValue", name: "agents", value: data.people.length },
    ],
  };

  return page({ uri: u, title: "Data & quality", jsonld: dataset,
    desc: `Where the data comes from and how reliable it is: ${cs.length} credits, ${pct(multi, cs.length)} confirmed by two or more sources.`,
    body: `<h1>Data & quality</h1>
<p>Every credit (a person, a role, a recording) keeps the list of sources that state it. When two sources say the same,
the fact is stored once with both links (<code>prov:wasDerivedFrom</code>). This page counts how often that happens.</p>
<div class="stats">
<div><b>${cs.length}</b>credits</div>
<div><b>${pct(multi, cs.length)}</b>confirmed by 2+ sources</div>
<div><b>${data.tracks.length}</b>recordings (${status.released} released)</div>
<div><b>${data.people.length}</b>people and groups</div>
</div>

<h2>Sources</h2>
<table><tr><th>Source</th><th>Licence</th><th>Used for</th><th class="n">Credits</th><th class="n">Only here</th></tr>
${SOURCE_KINDS.filter((k) => byKind[k].any).map((k) => { const [url, lic, what] = SOURCE_INFO[k]; return `<tr><td>${url ? ext(url, k) : k}</td><td>${lic}</td><td>${what}</td>
<td class="n">${byKind[k].any}</td><td class="n">${byKind[k].only}</td></tr>`; }).join("\n")}
<tr><td>${ext("https://www.wikidata.org", "Wikidata")}</td><td>CC0</td><td>Links (<code>sameAs</code>), person or group, other names of the same person.</td><td class="n">—</td><td class="n">—</td></tr>
</table>
<p class="meta">“Credits” — how many credits this source states; “only here” — how many no other source confirms.</p>

<h2>How many sources confirm a credit</h2>
<table>${["1 source", "2 sources", "3 sources", "4 or more"].map((l, i) => `<tr><td>${l}</td><td class="n">${confirm[i]}</td><td class="n">${pct(confirm[i], cs.length)}</td><td class="w">${bar(confirm[i], cs.length)}</td></tr>`).join("")}</table>

<h2>By role</h2>
<table><tr><th>Role</th><th class="n">Credits</th><th class="n">Confirmed by 2+</th><th></th></tr>
${Object.entries(byRole).sort((x, y) => y[1].all - x[1].all).map(([r, v]) => `<tr><td>${ROLES[r].label}</td><td class="n">${v.all}</td><td class="n">${pct(v.multi, v.all)}</td><td class="w">${bar(v.multi, v.all)}</td></tr>`).join("\n")}</table>
<p class="meta">Unreleased songs usually have one source only (the fan wiki), so their credits are rarely confirmed.</p>

<h2>Recordings</h2>
<table>
<tr><td>released</td><td class="n">${released}</td><td class="meta">of which ${wikiOnlyTracks} found only on a wiki (not in MusicBrainz)</td></tr>
<tr><td>unreleased · leaked</td><td class="n">${status.leaked}</td><td class="meta">the wiki page is in the “Leaked songs” category</td></tr>
<tr><td>unreleased · not leaked</td><td class="n">${status.unleaked}</td><td class="meta">known by title and credits only</td></tr>
${toCheck.length ? `<tr><td>unreleased · leak status to check</td><td class="n">${toCheck.length}</td><td class="meta">SOPHIE Wiki pages that do not say it clearly</td></tr>` : ""}
</table>
${toCheck.length ? `<details id="to-check"><summary>Tracks whose leak status is still to be checked by hand (${toCheck.length})</summary>
<ul>${toCheck.map((t) => `<li>${a(u, uri.track(t.id), t.title)} <span class="meta">${t.year ? `${t.year} · ` : ""}${ext(t.source, "wiki page")}</span></li>`).join("\n")}</ul></details>` : ""}

<h2>People</h2>
<table>${Object.entries(peopleOrigin).map(([k, n]) => `<tr><td>${k}</td><td class="n">${n}</td></tr>`).join("")}
<tr><td>linked to Wikidata</td><td class="n">${withWd}</td></tr></table>

<h2>Same person, different names (${mergeRows.length})</h2>
<p>Sources often credit the same person differently: the wiki writes the legal name, MusicBrainz the stage name.
${byWd} other names were found automatically through Wikidata (birth name, pseudonym, aliases; two different Wikidata items are never merged),
${byMb} through MusicBrainz aliases, ${mergedPeople.length - byWd - byMb} come from a manual list. The best-known name is shown.</p>
<details><summary>Show all merges</summary>
<table><tr><th>Shown as</th><th>Also credited as</th><th>How found</th></tr>
${mergeRows.map((m) => `<tr><td>${personLink(m.kept)}</td><td>${[...m.names].map(esc).join(", ")}</td><td class="meta">${[...m.how].join(", ")}</td></tr>`).join("\n")}</table>
</details>

<h2>Credits without a source (${manual.length})</h2>
${manual.length ? "" : `<p>None: every credit has at least one source. Roles that were once added by hand (e.g. Life Sim on “Lipgloss”) are now confirmed by MusicBrainz, Discogs or a wiki.</p>`}
<ul>${manual.map((c) => `<li>${a(u, uri.person(c.person), people.get(c.person).name)} — ${ROLES[c.role].label} on ${a(u, uri.track(c.track), tracks.get(c.track).title)}</li>`).join("\n")}</ul>

<h2>Known limitations</h2>
<ul>
<li>Leak status comes from wiki categories and page text, not from listening; SOPHIE Wiki often does not state it.</li>
<li>Songs are matched across sources by title (without “feat.” and brackets). Different songs with the same title can be joined by mistake.</li>
<li>A person is matched by name. Two people with the same name would become one; one person under two names stays two unless Wikidata or the manual list links them.</li>
<li>Work with no page on either wiki and no MusicBrainz entry is missing — e.g. SOPHIE's work for Rihanna.</li>
<li>Remixes are linked to the original by title only, and only for the same artist.</li>
<li>Some wiki credits give a first name only; such a person cannot be identified or linked to other sources.</li>
<li>Wiki credits are split into names at commas, “&amp;” and “and”; duo names that contain them are protected by a list (e.g. “Jack &amp; Coke”), a duo missing from that list would be split into two people.</li>
<li>Page addresses are kept in <code>data/ids.json</code>: an address once given to a person or a track never moves to another one, even after merges.</li>
</ul>` });
}
