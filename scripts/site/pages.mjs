// HTML-страницы сущностей (трек, человек, альбом, эра) и списков (люди, треки, главная).
import { BASE, SINGLES, OTHERS } from "../../config.mjs";
import { data, CHARLI, ROLES, STATUS, SOURCE_KINDS, uri, people, tracks, creditsByTrack, creditsByPerson, albums, eras,
  isMb, mbTrackId, isGroup, inRealAlbum, albumsOf, remixesOf, sourcesOf, wikiName, collaborators, pathToCharli, onlyViaUnreleased } from "./model.mjs";
import { trackJsonLd, personJsonLd, albumJsonLd, eraJsonLd, websiteJsonLd, listJsonLd } from "./jsonld.mjs";
import { page, esc, a, ext, rel, plural, filterBox } from "./html.mjs";


// ---------- трек ----------
const ROLE_HEAD = { performer: "Performed by", featuring: "Featuring", producer: "Produced by", writer: "Written by",
  remixer: "Remixed by", mixing: "Mixed by", engineer: "Recorded by", vocals: "Vocals by" };
// Другие треки с двумя и больше людьми из этого: сначала те, где общих людей больше. Одно название показываем один раз.
function sameTeam(t, cs) {
  const who = new Set(cs.map((c) => c.person)), shared = new Map();
  for (const p of who) for (const c of creditsByPerson.get(p) || []) {
    if (c.track === t.id) continue;
    (shared.get(c.track) || shared.set(c.track, new Set()).get(c.track)).add(p);
  }
  const seen = new Set([t.title.toLowerCase()]);
  return [...shared].filter(([, ps]) => ps.size > 1).map(([id, ps]) => [id, ps.size])
    .sort((x, y) => y[1] - x[1] || tracks.get(x[0]).title.localeCompare(tracks.get(y[0]).title))
    .filter(([id]) => { const k = tracks.get(id).title.toLowerCase(); return !seen.has(k) && seen.add(k); }).slice(0, 8);
}
// Таблица источников: строка = человек + роль, столбец = источник. ✓ — источник подтверждает эту роль.
function sourcesTable(t, cs) {
  const kinds = SOURCE_KINDS.filter((k) => cs.some((c) => sourcesOf(c).some((s) => s.kind === k)));
  // все разные страницы-источники одного вида (у трека может быть два релиза Discogs)
  const linksFor = Object.fromEntries(kinds.map((k) => [k, [...new Set(cs.flatMap(sourcesOf).filter((s) => s.kind === k && s.url).map((s) => s.url))]]));
  const rows = cs.map((c) => {
    const have = new Set(sourcesOf(c).map((s) => s.kind));
    const n = new Set(sourcesOf(c).map((x) => x.url || x.kind)).size; // число разных страниц-источников, как в prov:wasDerivedFrom
    return `<tr class="${n > 1 ? "multi" : "single"}"><td>${a(uri.track(t.id), uri.person(c.person), people.get(c.person).name)}</td>
<td><span class="tag">${ROLES[c.role].label}</span></td>${kinds.map((k) => `<td class="c">${have.has(k) ? "✓" : ""}</td>`).join("")}
<td class="c meta">${n}</td></tr>`;
  });
  return `<table class="sources"><thead><tr><th>Who</th><th>Role</th>${kinds.map((k) =>
    `<th class="c">${linksFor[k].length ? linksFor[k].map((u, i) => ext(u, i ? `${i + 1}` : k)).join(" ") : esc(k)}</th>`).join("")}<th class="c">Sources</th></tr></thead>
<tbody>${rows.join("\n")}</tbody></table>
<p class="meta">Each role is stored as a <code>mc:Credit</code> node; every ✓ is a <code>prov:wasDerivedFrom</code> link to that source.
Rows with one source only are not confirmed elsewhere.${cs.some((c) => c.source === "manual") ? " “Manual” roles were added by the authors; a role with no source has no <code>prov:wasDerivedFrom</code>." : ""}</p>`;
}

export function trackHtml(t) {
  const u = uri.track(t.id);
  const cs = (creditsByTrack.get(t.id) || []).slice().sort((x, y) => Object.keys(ROLES).indexOf(x.role) - Object.keys(ROLES).indexOf(y.role));
  const where = t.status !== "released"
    ? `${t.era ? `${a(u, uri.era(t.era), t.era)} era` : t.source?.includes("msmsmsm") ? "SOPHIE Wiki" : "era not given"}${t.year ? ` · recorded ${t.year}` : ""}`
    : inRealAlbum(t) ? `album ${albumsOf(t).map((n) => a(u, uri.album(n), n)).join(" and ")}${t.year ? `, ${t.year}` : ""}`
    : `${t.album === OTHERS ? `song by ${esc(t.owner)}` : "single"}${t.year ? `, ${t.year}` : ""}`;
  const mbId = mbTrackId(t);
  const links = [mbId && ext(`https://musicbrainz.org/recording/${mbId}`, "MusicBrainz"),
    t.source && ext(t.source, wikiName(t.source)), t.wikidata && ext(`https://www.wikidata.org/wiki/${t.wikidata}`, "Wikidata")].filter(Boolean);
  const remixes = remixesOf(t.id);
  const owner = cs.find((c) => c.role === "performer");
  const names = [...new Set(cs.map((c) => people.get(c.person).name))];
  const personLinks = (ids) => ids.map((id) => a(u, uri.person(id), people.get(id).name)).join(", ");
  const credits = Object.keys(ROLES).map((r) => [r, [...new Set(cs.filter((c) => c.role === r).map((c) => c.person))]]).filter(([, ids]) => ids.length);
  const original = t.versionOf && tracks.get(t.versionOf);
  const releasedAs = t.status === "released" ? [] : [...tracks.values()].filter((x) => x.versionOf === t.id);
  const side = [
    t.basedOn && `<p>Remix of ${a(u, uri.track(t.basedOn), tracks.get(t.basedOn).title)}</p>`,
    original && (original.status === "released"
      ? `<p>Same song as ${a(u, uri.track(original.id), original.title)} <span class="meta">(${esc(original.album)}${original.year ? `, ${original.year}` : ""})</span>, another recording</p>`
      : `<p>Released version of the demo ${a(u, uri.track(original.id), original.title)}</p>`),
    ...releasedAs.map((x) => `<p>Released as ${a(u, uri.track(x.id), x.title)} <span class="meta">(${esc(x.owner)}${x.year ? `, ${x.year}` : ""})</span></p>`),
    remixes.length && `<h3>Remixes</h3><ul class="plain">${remixes.map((x) => `<li>${a(u, uri.track(x.id), x.title)}</li>`).join("")}</ul>`,
    links.length && `<h3>Pages about this track</h3><p>${links.join(" · ")}</p>`,
  ].filter(Boolean).join("\n");
  const related = sameTeam(t, cs);
  return page({
    uri: u, title: t.title, jsonld: trackJsonLd(t), ogType: "music.song",
    desc: `${t.title}${owner ? " — " + people.get(owner.person).name : ""} (${STATUS[t.status].label}). Credits: ${names.join(", ")}.`,
    body: `<div class="trk">
<div class="trk-head">
<h1>${esc(t.title)}</h1>
${t.otherTitles ? `<p class="meta">Also known as ${t.otherTitles.map(esc).join(", ")}</p>\n` : ""}<p class="meta"><span class="st ${t.status}">${STATUS[t.status].label}</span> · ${where}</p>
<a class="go" href="${rel(u, uri.page("graph"))}?focus=${encodeURIComponent(t.id)}">Show in graph →</a>
${side ? `<div class="side">${side}</div>` : ""}
</div>
${credits.length ? `<dl class="credits">${credits.map(([r, ids]) => `<dt>${ROLE_HEAD[r]}</dt><dd>${personLinks(ids)}</dd>`).join("\n")}</dl>` : `<p class="meta">No credits are known.</p>`}
</div>
${related.length ? `<h2>Made by the same people</h2><ul class="rel">${related.map(([id, n]) => `<li>${a(u, uri.track(id), tracks.get(id).title)}<span>${n} in common</span></li>`).join("\n")}</ul>` : ""}
${cs.length ? `<details class="src"><summary>Where these credits come from</summary>\n${sourcesTable(t, cs)}</details>` : ""}`,
  });
}

// ---------- человек ----------
const DID = { producer: "Producer", writer: "Writer", performer: "Performer", featuring: "Featured artist",
  vocals: "Vocals", remixer: "Remixer", mixing: "Mixing", engineer: "Recording engineer" };
const LEAK = { leaked: "leaked", unleaked: "not leaked", unreleased: "to check" };
// Полная дата выхода, если источник её даёт, иначе год. Новые сверху.
const when = (x) => x.date || x.year || "0";
const newest = (x, y) => when(y).localeCompare(when(x)) || (x.title || x.name).localeCompare(y.title || y.name);
const byTitle = (x, y) => x.title.localeCompare(y.title, "en", { ignorePunctuation: true });
const idByName = new Map(data.people.map((p) => [p.name, p.id]));
const personA = (u, id) => a(u, uri.person(id), people.get(id).name);
const artistA = (u, name) => (idByName.has(name) ? personA(u, idByName.get(name)) : esc(name)); // артист трека хранится именем
const nTracks = (id) => new Set((creditsByPerson.get(id) || []).map((c) => c.track)).size;
const heading = (text, n) => `<h2>${text}${n === undefined ? "" : ` <span>${n}</span>`}</h2>`;
const facts = (rows) => `<dl class="credits">${rows.filter(Boolean).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("\n")}</dl>`;
const where = (u, t) => t.status !== "released" ? `unreleased, ${LEAK[t.status]}`
  : t.album === SINGLES ? "single" : t.album === OTHERS ? `by ${artistA(u, t.owner)}` : a(u, uri.album(t.album), t.album);
// второе название песни: по нему её тоже находит поле «Find»
const alsoFind = (t) => (t.otherTitles ? ` data-find="${esc(t.otherTitles.join(" | "))}"` : "");
const unreleasedList = (u, ts) => `<ul class="rel three">${ts.map((t) => `<li${alsoFind(t)}>${a(u, uri.track(t.id), t.title)}<span>${LEAK[t.status]}</span></li>`).join("\n")}</ul>`;

export function personHtml(id) {
  const u = uri.person(id), p = people.get(id);
  const cs = creditsByPerson.get(id) || [];
  const roles = new Map(); // трек → роли человека на нём
  for (const c of cs) (roles.get(c.track) || roles.set(c.track, new Set()).get(c.track)).add(DID[c.role].toLowerCase());
  const ts = [...roles.keys()].map((t) => tracks.get(t));
  // У неизданных песен нет даты выхода, только примерный год записи: они отдельно и по алфавиту
  const out = ts.filter((t) => t.status === "released").sort(newest), unr = ts.filter((t) => t.status !== "released").sort(byTitle);
  const yrs = out.map((t) => +t.year).filter(Boolean), from = Math.min(...yrs), to = Math.max(...yrs);
  const co = collaborators(id), direct = co.find(([x]) => x === CHARLI);
  const count = Object.keys(DID).map((r) => [DID[r], new Set(cs.filter((c) => c.role === r).map((c) => c.track)).size])
    .filter(([, n]) => n).sort((x, y) => y[1] - x[1]);
  const path = pathToCharli(id);
  const connection = id === CHARLI ? "" : direct ? `Directly, ${plural(direct[1], "track")}` : !path ? "No shared track"
    : `Through ${path.slice(1).map((st) => personA(u, st.person)).join(" and ")} (${path.map((st) => a(u, uri.track(st.track), tracks.get(st.track).title)).join(", ")})`;
  const links = [isMb(id) && ext(`https://musicbrainz.org/artist/${id}`, "MusicBrainz"),
    p.discogs && ext(`https://www.discogs.com/artist/${p.discogs}`, "Discogs"),
    p.wikidata && ext(`https://www.wikidata.org/wiki/${p.wikidata}`, "Wikidata")].filter(Boolean);
  const known = id.startsWith("fandom-person:") ? `Known only from ${wikiName(cs.map((c) => c.source).find((s) => /fandom/.test(s || "")))}`
    : id.startsWith("discogs:") ? "Known from Discogs" : "Added by hand";
  const bands = data.people.filter((g) => g.members?.includes(id));
  const side = [connection && `<h3>Connection to Charli</h3><p>${connection}</p>`,
    bands.length && `<h3>Member of</h3><p>${bands.map((g) => personA(u, g.id)).join(", ")}</p>`,
    p.memberNames?.length && `<h3>Members</h3><p>${p.memberNames.map((n) => { const m = (p.members || []).find((x) => people.get(x).name === n); return m ? a(u, uri.person(m), n) : esc(n); }).join(", ")}</p>`,
    links.length ? `<h3>Pages about this artist</h3><p>${links.join(" · ")}</p>` : `<h3>Source</h3><p>${known}</p>`].filter(Boolean).join("\n");
  const kind = isGroup(p) ? "group" : "person", LIMIT = 30;
  const rows = (list) => `<ul class="rows works">${list.map((t) => `<li><span class="y">${t.year || ""}</span>${a(u, uri.track(t.id), t.title)}<span>${where(u, t)}</span><span>${[...roles.get(t.id)].join(", ")}</span></li>`).join("\n")}</ul>`;
  return page({
    uri: u, title: p.name, jsonld: personJsonLd(id), ogType: "profile",
    desc: `${p.name} (${kind}): ${plural(ts.length, "track")} in the Charli XCX collaboration map, worked with ${plural(co.length, "person")}.`,
    body: `<div class="trk">
<div class="trk-head">
<h1>${esc(p.name)}</h1>
<p class="meta">${kind === "group" ? "Group, " : ""}${plural(ts.length, "track")}${!yrs.length ? "" : from === to ? `, ${from}` : `, ${from}–${to}`}${onlyViaUnreleased(id) ? ", all unreleased" : ""}</p>
${p.aliases?.length ? `<p class="meta aka">Also credited as ${p.aliases.map(esc).join(", ")}</p>` : ""}
<a class="go" href="${rel(u, uri.page("graph"))}?focus=${encodeURIComponent(id)}">Show in graph →</a>
<div class="side">${side}</div>
</div>
${facts([...count.map(([r, n]) => [r, plural(n, "track")]), co.length && ["Worked most with", co.slice(0, 6).map(([x, n]) => `${personA(u, x)} <small>${n}</small>`).join(", ")]])}
</div>
${out.length ? heading("Released", out.length) + rows(out.slice(0, LIMIT)) : ""}
${out.length > LIMIT ? `<details class="more"><summary>Show ${out.length - LIMIT} more</summary>${rows(out.slice(LIMIT))}</details>` : ""}
${unr.length ? heading("Unreleased", unr.length) + unreleasedList(u, unr) : ""}
${co.length > 6 ? `<details class="more all"><summary>Everyone ${esc(p.name)} worked with (${co.length})</summary><ul class="rel three">${co.map(([x, n]) => `<li>${personA(u, x)}<span>${n}</span></li>`).join("\n")}</ul></details>` : ""}`,
  });
}

// ---------- альбом и эра ----------
function albumTracks(al) {
  const list = data.tracks.filter((t) => t.status === "released" && t.album === al.name);
  for (const t of data.tracks) for (const x of t.alsoOn || []) if (x.album === al.name) list.splice(x.position - 1, 0, t); // на своё место
  return list;
}
const albumDate = new Map(albums.map((al) => [al.name, albumTracks(al).map((t) => t.date).filter(Boolean).sort()[0] || al.year]));
const albumsNewest = (list) => [...list].sort((x, y) => newest({ ...x, date: albumDate.get(x.name) }, { ...y, date: albumDate.get(y.name) }));

export function albumHtml(al) {
  const u = uri.album(al.name), ts = albumTracks(al);
  const roleOn = (t, r) => [...new Set((creditsByTrack.get(t.id) || []).filter((c) => c.role === r).map((c) => c.person))];
  const top = (r) => { // кто в этой роли на большем числе треков альбома
    const m = new Map();
    for (const t of ts) for (const p of roleOn(t, r)) m.set(p, (m.get(p) || 0) + 1);
    return [...m].sort((x, y) => y[1] - x[1] || people.get(x[0]).name.localeCompare(people.get(y[0]).name)).slice(0, 6)
      .map(([p, n]) => `${personA(u, p)} <small>${n}</small>`).join(", ");
  };
  const everyone = new Set(ts.flatMap((t) => (creditsByTrack.get(t.id) || []).map((c) => c.person)));
  const others = albumsNewest(albums.filter((x) => x.owner === al.owner && x.name !== al.name));
  return page({
    uri: u, title: al.name, jsonld: albumJsonLd(al, ts), ogType: "music.album",
    desc: `${al.name} — ${al.owner}${al.year ? ", " + al.year : ""}, ${plural(ts.length, "track")}.`,
    body: `<div class="trk">
<div class="trk-head">
<h1>${esc(al.name)}</h1>
<p class="meta">Album by ${artistA(u, al.owner)}${al.year ? `, ${al.year}` : ""}</p>
<p class="meta aka">${plural(ts.length, "track")}, ${everyone.size} people</p>
</div>
${facts([["Produced by", top("producer")], ["Written by", top("writer")], ["Featuring", top("featuring")], ["Mixed by", top("mixing")]].filter((x) => x[1]))}
</div>
${heading("Tracks")}
<ol class="rows album">${ts.map((t, i) => `<li><span class="y">${i + 1}</span>${a(u, uri.track(t.id), t.title)}<span>${roleOn(t, "producer").map((p) => esc(people.get(p).name)).join(", ")}</span></li>`).join("\n")}</ol>
${others.length ? heading(`Other albums by ${esc(al.owner)}`) + `<ul class="rel">${others.map((x) => `<li>${a(u, uri.album(x.name), x.name)}<span>${x.year}</span></li>`).join("\n")}</ul>` : ""}`,
  });
}

export function eraHtml(e) {
  const u = uri.era(e);
  const ts = data.tracks.filter((t) => t.era === e).sort((x, y) => x.title.localeCompare(y.title));
  const leaked = ts.filter((t) => t.status === "leaked").length;
  return page({
    uri: u, title: `${e} era`, jsonld: eraJsonLd(e, ts),
    desc: `Unreleased Charli XCX tracks of the ${e} era: ${ts.length}, of which ${leaked} leaked.`,
    body: `<h1>${esc(e)} era</h1>
<p class="meta">${plural(ts.length, "unreleased track")}: ${leaked} leaked, ${ts.length - leaked} not leaked. Source: Charli XCX Wiki</p>
<ul class="rows era">${ts.map((t) => {
      const who = [...new Set((creditsByTrack.get(t.id) || []).filter((c) => c.person !== CHARLI).map((c) => people.get(c.person).name))];
      return `<li>${a(u, uri.track(t.id), t.title)}<span>${esc(who.slice(0, 4).join(", "))}${who.length > 4 ? "…" : ""}</span><span>${LEAK[t.status]}</span></li>`;
    }).join("\n")}</ul>`,
  });
}

// ---------- списки ----------
export function peopleHtml() {
  const u = uri.page("people");
  const list = data.people.map((p) => [p, nTracks(p.id)]).sort((x, y) => y[1] - x[1] || x[0].name.localeCompare(y[0].name, "en", { ignorePunctuation: true }));
  return page({ uri: u, title: "People", jsonld: listJsonLd(u, "People and groups", data.people.map((p) => uri.person(p.id))), desc: `All ${data.people.length} people and groups in the map.`,
    body: `<h1>People</h1>
<p class="meta">${data.people.length} people and groups. The number is how many tracks they are on. <span class="dot"></span> only on unreleased tracks</p>
<div class="tools">${filterBox("a person or group")}<div class="seg" hidden><button class="on" data-sort="n">Most tracks</button><button data-sort="name">A–Z</button></div></div>
<ul class="rel three" id="list">${list.map(([p, n]) => `<li data-find="${esc([p.name, ...(p.aliases || [])].join(" | "))}"><b>${a(u, uri.person(p.id), p.name)}${onlyViaUnreleased(p.id) ? '<i class="dot" title="Only on unreleased tracks"></i>' : ""}</b><span>${n}</span></li>`).join("\n")}</ul>
<script>
{ // two orders of the same list
  const ul = document.getElementById("list"), seg = document.querySelector(".seg"), byCount = [...ul.children];
  const byName = [...byCount].sort((x, y) => x.dataset.find.localeCompare(y.dataset.find, "en", { ignorePunctuation: true }));
  seg.hidden = false;
  seg.addEventListener("click", (e) => {
    const sort = e.target.dataset.sort;
    if (!sort) return;
    for (const b of seg.children) b.classList.toggle("on", b === e.target);
    ul.append(...(sort === "n" ? byCount : byName));
  });
}
</script>` });
}

export function tracksHtml() {
  const u = uri.page("tracks");
  const list = (ts, note) => `<ul class="rel three">${ts.map((t) => `<li${alsoFind(t)}>${a(u, uri.track(t.id), t.title)}<span>${note(t)}</span></li>`).join("\n")}</ul>`;
  const section = (title, n, body, id) => `<section${id ? ` id="${id}"` : ""}>${heading(title, n)}${body}</section>`;
  const of = (album) => data.tracks.filter((t) => t.album === album && t.status === "released").sort(newest);
  const singles = of(SINGLES), others = of(OTHERS), unreleased = data.tracks.filter((t) => t.status !== "released").sort(byTitle);
  return page({ uri: u, title: "Tracks", jsonld: listJsonLd(u, "Recordings", data.tracks.map((t) => uri.track(t.id))), desc: `${data.tracks.length} tracks: albums, singles, songs for other artists and unreleased songs.`,
    body: `<h1>Tracks</h1>
<p class="meta">${data.tracks.length} tracks: albums, singles, songs with other artists and unreleased songs</p>
<div class="tools">${filterBox("a track, album or artist")}</div>
${[...new Set(albums.map((al) => al.owner))].map((o) => { const l = albumsNewest(albums.filter((al) => al.owner === o));
      return section(`Albums by ${esc(o)}`, l.length, `<ul class="rows albums">${l.map((al) => `<li><span class="y">${al.year}</span>${a(u, uri.album(al.name), al.name)}<span>${plural(albumTracks(al).length, "track")}</span></li>`).join("\n")}</ul>`); }).join("\n")}
<section data-search-only hidden>${heading("Songs on albums")}${list(data.tracks.filter(inRealAlbum).sort(byTitle), (t) => a(u, uri.album(t.album), t.album))}</section>
${section("Singles", singles.length, list(singles, (t) => t.year || ""))}
${section("Songs with other artists", others.length, list(others, (t) => artistA(u, t.owner)))}
${section("Unreleased, by era", eras.length, `<ul class="rel three">${eras.map((e) => `<li>${a(u, uri.era(e), `${e} era`)}<span>${data.tracks.filter((t) => t.era === e).length}</span></li>`).join("\n")}</ul>`)}
${section("All unreleased", unreleased.length, unreleasedList(u, unreleased), "unreleased")}` });
}

// Вопросы проекта (competency questions) — на главной, каждый открывает свой запрос на странице SPARQL
export const CQS = [
  ["cq1-track-credits.rq", "Who worked on a track (including its remixes), and in what role?"],
  ["cq2-path-to-charli.rq", "Through whom is a person connected to Charli?"],
  ["cq3-charli-and-sophie.rq", "Who worked with both Charli and SOPHIE?"],
  ["cq4-most-with-charli.rq", "Who worked with Charli the most?"],
  ["cq5-only-unreleased.rq", "Who is visible only through unreleased tracks?"],
];

export function indexHtml() {
  const description = "Who worked with Charli XCX, A. G. Cook and SOPHIE — on released and on unreleased tracks.";
  const released = data.tracks.filter((t) => t.status === "released").length;
  const num = (href, n) => `<a href="${href}">${n}</a>`;
  return page({ uri: BASE, title: "Home", jsonld: websiteJsonLd(description), desc: description,
    body: `<div class="trk">
<div class="trk-head">
<h1>Charli XCX collaboration map</h1>
<p class="lead">Who worked with Charli XCX, A. G. Cook and SOPHIE, on released and unreleased tracks.</p>
<a class="go" href="graph.html">Open the graph →</a>
</div>
${facts([["People and groups", num("people.html", data.people.length)], ["Released tracks", num("tracks.html", released)],
      ["Unreleased tracks", num("tracks.html#unreleased", data.tracks.length - released)], ["Credits, each with its source", num("data.html", data.credits.length.toLocaleString("en"))]])}
</div>
${heading("Worked with Charli the most")}
<ul class="rel">${collaborators(CHARLI).slice(0, 10).map(([id, n]) => `<li>${personA(BASE, id)}<span>${plural(n, "track")}</span></li>`).join("\n")}</ul>
${heading("Latest albums")}
<ul class="rows albums">${albumsNewest(albums).slice(0, 6).map((al) => `<li><span class="y">${al.year}</span>${a(BASE, uri.album(al.name), al.name)}<span>${artistA(BASE, al.owner)}</span></li>`).join("\n")}</ul>
<p><a href="tracks.html">All albums and tracks →</a></p>
${heading("Questions the data answers")}
<ul class="rows">${CQS.map(([f, q]) => `<li><a href="sparql.html#${f}">${esc(q)}</a></li>`).join("\n")}</ul>
${heading("For programs")}
<p>Every page carries JSON-LD markup (schema.org, our own <a href="vocab.html">mc: vocabulary</a> and PROV-O), so programs can read who did what and where each fact comes from.
All of it in one file: <a href="data.jsonld">data.jsonld</a>. How complete it is: <a href="data.html">Data & quality</a>.</p>` });
}
