// Находит людей и треки в Wikidata — по их id в MusicBrainz и Discogs, без угадывания по имени.
// В Wikidata у артиста есть свойство P434 (MusicBrainz artist ID) и P1953 (Discogs artist ID),
// у записи — P4404 (MusicBrainz recording ID). Ищем совпадения одним SPARQL-запросом на пачку.
// Запуск: node scripts/fetch/wikidata.mjs   → data/raw/wikidata.json (нужен собранный data/graph-data.json)

import { UA, file, raw, readJson, writeJson } from "../../config.mjs";

const ENDPOINT = "https://query.wikidata.org/sparql";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function sparql(query) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "User-Agent": UA, Accept: "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ query }),
    });
    if (res.ok) return (await res.json()).results.bindings;
    await sleep(3000 * (attempt + 1));
  }
  throw new Error("Wikidata не ответила");
}
const chunks = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

const data = readJson(file("data/graph-data.json"));
const people = {}; // наш id → { qid, group }
const tracks = {}; // наш id → qid

// Группа ли это: «экземпляр» (P31) чего-то, что является подклассом «музыкального коллектива» (Q215380)
const GROUP_CHECK = `OPTIONAL { ?item wdt:P31/wdt:P279* wd:Q215380 . BIND(true AS ?isGroup) }`;

// 1. Люди по MusicBrainz id
const mbPeople = data.people.filter((p) => !p.id.includes(":"));
for (const batch of chunks(mbPeople, 150)) {
  const rows = await sparql(`SELECT ?item ?mb ?isGroup WHERE {
    VALUES ?mb { ${batch.map((p) => `"${p.id}"`).join(" ")} }
    ?item wdt:P434 ?mb . ${GROUP_CHECK} }`);
  for (const r of rows) people[r.mb.value] = { qid: r.item.value.split("/").pop(), group: !!r.isGroup };
  await sleep(1000);
}

// 2. Остальные — по Discogs id (если он есть)
const dgPeople = data.people.filter((p) => p.discogs && !people[p.id]);
for (const batch of chunks(dgPeople, 150)) {
  const byDg = new Map(batch.map((p) => [String(p.discogs), p.id]));
  const rows = await sparql(`SELECT ?item ?dg ?isGroup WHERE {
    VALUES ?dg { ${batch.map((p) => `"${p.discogs}"`).join(" ")} }
    ?item wdt:P1953 ?dg . ${GROUP_CHECK} }`);
  for (const r of rows) people[byDg.get(r.dg.value)] = { qid: r.item.value.split("/").pop(), group: !!r.isGroup };
  await sleep(1000);
}

// 3. Треки по MusicBrainz recording id
const mbTracks = data.tracks.filter((t) => t.status === "released");
for (const batch of chunks(mbTracks, 150)) {
  const rows = await sparql(`SELECT ?item ?mb WHERE {
    VALUES ?mb { ${batch.map((t) => `"${t.id}"`).join(" ")} }
    ?item wdt:P4404 ?mb . }`);
  for (const r of rows) tracks[r.mb.value] = r.item.value.split("/").pop();
  await sleep(1000);
}

// 4. Другие имена найденных людей: имя при рождении (P1477), псевдоним (P742), псевдонимы-алиасы.
// По ним build.mjs склеивает «Rachel Keen» с RAYE: вики пишет паспортное имя, MusicBrainz — сценическое.
const byQid = new Map(Object.entries(people).map(([id, w]) => [w.qid, id]));
for (const batch of chunks([...byQid.keys()], 150)) {
  const rows = await sparql(`SELECT ?item ?name WHERE {
    VALUES ?item { ${batch.map((q) => `wd:${q}`).join(" ")} }
    { ?item wdt:P1477 ?name } UNION { ?item wdt:P742 ?name } UNION { ?item wdt:P1449 ?name }
    UNION { ?item skos:altLabel ?name . FILTER(LANG(?name) = "en") }
    UNION { ?item rdfs:label ?name . FILTER(LANG(?name) = "en") } }`);
  for (const r of rows) {
    const p = people[byQid.get(r.item.value.split("/").pop())];
    (p.names ??= []).includes(r.name.value) || p.names.push(r.name.value);
  }
  await sleep(1000);
}

writeJson(raw("wikidata.json"), { source: "Wikidata (https://www.wikidata.org), CC0", people, tracks });
const groups = Object.values(people).filter((p) => p.group).length;
console.log(`Wikidata: людей ${Object.keys(people).length} из ${data.people.length} (из них групп ${groups}), ` +
            `треков ${Object.keys(tracks).length} из ${mbTracks.length}`);
