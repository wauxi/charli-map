// Шаг 2 из 3. Объединяет скачанные данные (data/raw/*.json) в один файл data/graph-data.json:
// одни люди, одни треки, роли с источниками. Порядок: MusicBrainz → вики → ручные → Discogs → Wikidata.
// Запуск: npm run data   (или node scripts/build-data.mjs)
import { SINGLES, OTHERS, UNRELEASED, file, raw, exists, readJson, writeJson } from "../config.mjs";

// В старых скачанных файлах «альбомы» подписаны по-русски — приводим к общим названиям
const ALBUM_LABEL = { "Синглы": SINGLES, "Для других артистов": OTHERS, "Неизданное": UNRELEASED,
  "Heartbreaks and Earthquakes - The Mixtape": "Heartbreaks and Earthquakes" }; // так альбом называется на обложке
const albumLabel = (a) => ALBUM_LABEL[a] || a;
const mb = readJson(raw("musicbrainz.json"));
for (const t of mb.tracks) t.album = albumLabel(t.album);
const fandom = readJson(raw("charli-wiki-unreleased.json"));

// Ключ названия песни для сравнения источников: без «feat.», регистра и знаков.
// Цифры-слова приводим к одному виду: «B Who I Want 2 B» (MusicBrainz) = «B Who I Want To B» (вики).
const songKey = (title) => title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/\s*[\(\[](feat|ft|with)\.?[^\)\]]*[\)\]]/g, "")
  .replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim()
  .replace(/\b(to|too|two)\b/g, "2").replace(/\b(for|four)\b/g, "4").replace(/\byou\b/g, "u");

// Один человек — одно имя. Fandom иногда пишет иначе, чем MusicBrainz.
const ALIASES = {
  "Charlotte Aitchison": "Charli xcx", "Chari XCX": "Charli xcx", "Charli XCX": "Charli xcx",
  "Sophie Xeon": "SOPHIE", "Sophie": "SOPHIE", "MSMSMSM": "SOPHIE", // MSMSMSM — псевдоним SOPHIE
  "Alexander Cook": "A. G. Cook",
  "Jonathan Shave": "Jon Shave",
  "Tom Erik Hermansen": "Tor Hermansen", "Tor Erik Hermansen": "Tor Hermansen",
  "Will.I.Am.": "will.i.am", "Will.I.Am": "will.i.am", "William Adams Jr.": "will.i.am",
  "Eyelar": "Eyelar Mirzazadeh",
  "Finlay Dow-Smith": "Starsmith",
  "Arthur": "Arthur Marques", "Marques": "Arthur Marques", // «Flash Pose»: вики разорвала имя на две строки
  "Mattey Healy": "Matthew Healy", "George Daniels": "George Daniel", // опечатки на странице «Spinning»
  "Alexander Guy Cook": "A. G. Cook", "Hayden Dunham": "Hyd", "HYD": "Hyd",
};
// ключ имени: без регистра, диакритики и знаков («Valère» = «Valere»)
// Буквы любого алфавита сохраняются: иначе у всех японских и корейских имён ключ был бы пустым и одинаковым.
const norm = (s) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
// не люди: так вики иногда заполняет поле «writer» («fans» у трека «anthems»)
const NOT_AGENTS = new Set(["fans", "unknown", "various", "variousartists", "na", "tba", "tbc"]);
const clean = (s) => s.replace(/^\[\S+\s+(.*)\]$/, "$1").trim(); // [https://… Имя] → Имя

const people = new Map(mb.people.map((p) => [p.id, { ...p }]));
const byName = new Map(mb.people.map((p) => [norm(p.name), p.id]));
// Служебные названия MusicBrainz в квадратных скобках — не песни: «[unknown]» (сторона 7" пластинки
// в комплекте BRAT), «[untitled]», «[silence]», «[data track]»
const PLACEHOLDER = /^\[[^\]]*\]$/;
const tracks = mb.tracks.filter((t) => !PLACEHOLDER.test(t.title)).map((t) => ({ ...t, status: "released" }));
const credits = mb.credits.map((c) => ({ ...c, source: "musicbrainz" }));
// Сингл, где Charli или SOPHIE только гость («I Love It» — песня Icona Pop): MusicBrainz тоже отдаёт его
// в списке её синглов. Песня принадлежит тому, кто записан первым
{
  const first = new Map();
  for (const c of mb.credits) if (c.role === "performer" && !first.has(c.track)) first.set(c.track, people.get(c.person).name);
  for (const t of tracks) if (t.album === SINGLES && first.has(t.id) && first.get(t.id) !== t.owner) { t.owner = first.get(t.id); t.album = OTHERS; }
}

// Песни для других артистов и фиты (others.json от fetch-mb-others.mjs)
const othersSource = [];
for (const otherFile of ["musicbrainz-others.json", "musicbrainz-remixes.json"]) if (exists(raw(otherFile))) {
  const ot = readJson(raw(otherFile));
  for (const t of ot.tracks) t.album = albumLabel(t.album);
  othersSource.push(ot.source);
  for (const p of ot.people) if (!people.has(p.id)) { people.set(p.id, { ...p }); byName.set(norm(p.name), p.id); }
  const have = new Set(tracks.map((t) => t.id));
  for (const t of ot.tracks) if (!have.has(t.id)) {
    const status = t.status || "released";
    tracks.push({
      ...t,
      status,
      ...(status !== "released" ? { album: UNRELEASED, source: t.source || `https://musicbrainz.org/recording/${t.id}` } : {}),
    });
  }
  credits.push(...ot.credits.map((c) => ({ ...c, source: "musicbrainz" })));
  console.log(`Песни с другими артистами: ${ot.tracks.length}`);
}

// id записи, склеенной с другой → id оставшейся (Discogs и Wikidata ссылаются на старые id)
const trackAlias = new Map();
// Одна песня — две записи в MusicBrainz на одном альбоме (например, explicit и clean версии). Одинаковое название + альбом + артист → оставляем одну запись,
// роли второй переносим на неё, а её id запоминаем (sameAs на обе записи MusicBrainz).
// Между разными альбомами так не склеиваем.
{
  const first = new Map(), drop = new Map();
  for (const t of tracks) {
    const k = `${t.album}|${t.owner}|${songKey(t.title)}`;
    if (!first.has(k)) first.set(k, t);
    else { const keep = first.get(k); (keep.alsoIds ??= []).push(t.id); drop.set(t.id, keep.id); }
  }
  for (const c of credits) if (drop.has(c.track)) c.track = drop.get(c.track);
  for (const [from, to] of drop) trackAlias.set(from, to);
  for (let i = tracks.length - 1; i >= 0; i--) if (drop.has(tracks[i].id)) tracks.splice(i, 1);
  console.log(`Одна песня — две записи на одном альбоме: склеено ${drop.size}`);
}

// Второй источник подтвердил уже известную роль — запоминаем его (для таблицы источников на сайте)
function confirm(credit, source) {
  if (credit.source !== source && !(credit.alsoFrom ??= []).includes(source)) credit.alsoFrom.push(source);
}

// The prefix differs from the one of wiki tracks («fandom:»): the writer One Love and the song «One Love»
// used to share the id «fandom:onelove», and the graph took one for the other
function personId(rawName, prefix = "fandom-person") {
  let name = clean(rawName);
  name = ALIASES[name] ?? name;
  const key = norm(name);
  if (!key || NOT_AGENTS.has(key)) return null;
  if (!byName.has(key)) {
    const id = `${prefix}:${key}`;
    people.set(id, { id, name });
    byName.set(key, id);
  }
  return byName.get(key);
}

const charli = mb.center;
const fandomIds = new Set();
for (const t of fandom.tracks) {
  // The wiki has different songs with the same title ("100 (2015 Song)" and "100 (2017 Song)"):
  // the second one gets its year in the id, otherwise their credits would be mixed
  let id = `fandom:${norm(t.title)}`;
  if (fandomIds.has(id)) id += `:${t.year}`;
  fandomIds.add(id);
  tracks.push({ id, title: t.title, album: UNRELEASED, year: t.year, status: t.status, era: t.era, source: t.source });
  credits.push({ track: id, person: charli, role: "performer", source: "fandom" });
  const seen = new Set();
  for (const c of t.credits) {
    const pid = personId(c.name);
    if (!pid || seen.has(pid + c.role)) continue;
    seen.add(pid + c.role);
    credits.push({ track: id, person: pid, role: c.role, source: "fandom" });
  }
}

// Неизданное SOPHIE (SOPHIE Wiki, unreleased-sophie.json).
// Если такой трек уже есть (например, «Taxi» на вики Charli) — не дублируем, а добавляем роли к нему.
const extraSources = [];
if (exists(raw("sophie-wiki-unreleased.json"))) {
  const sw = readJson(raw("sophie-wiki-unreleased.json"));
  extraSources.push(sw.source);
  const key = (title) => norm(title.replace(/\s*\([^)]*song\)\s*$/i, ""));
  const byKey = new Map(tracks.map((t) => [key(t.title), t]));
  let added = 0, merged = 0;
  for (const t of sw.tracks) {
    let track = byKey.get(key(t.title));
    if (track) merged++;
    else {
      track = { id: `sophiewiki:${key(t.title)}`, title: t.title.replace(/\s*\([^)]*song\)\s*$/i, ""),
                album: UNRELEASED, year: t.year, status: t.status, era: "", source: t.source };
      tracks.push(track); byKey.set(key(t.title), track); added++;
    }
    const cs = t.credits.some((c) => c.role === "performer") ? t.credits : [{ name: sw.owner, role: "performer" }, ...t.credits];
    for (const c of cs) {
      const pid = personId(c.name);
      if (!pid || credits.some((x) => x.track === track.id && x.person === pid && x.role === c.role)) continue;
      credits.push({ track: track.id, person: pid, role: c.role, source: t.source });
    }
  }
  console.log(`SOPHIE Wiki: ${added} новых неизданных треков, ${merged} уже были (роли добавлены к ним)`);
}

// Выпущенные песни с Charli XCX Wiki (released-wiki.json): сверка с MusicBrainz.
// Песня уже есть → добавляем роли, которых не хватало (например, SOPHIE — продюсер After the Afterparty).
// Песни нет → добавляем её (так появляются песни для других: «Bel Air» KATSEYE, «2 Die 4» Addison Rae).
for (const f of ["charli-wiki-released.json", "sophie-wiki-released.json"]) {
  if (!exists(raw(f))) continue;
  const rw = readJson(raw(f));
  extraSources.push(rw.source);
  const released = new Map();
  for (const t of tracks) if (t.status === "released" && !released.has(songKey(t.title))) released.set(songKey(t.title), t);
  let added = 0, enriched = 0, newRoles = 0;
  for (const w of rw.tracks) {
    let track = released.get(songKey(w.title));
    if (track) {
      enriched++;
      // точная дата с вики, если MusicBrainz знает только год (и год тот же)
      if ((track.date || "").length < 10 && w.date && w.date.startsWith(track.year || "-")) track.date = w.date;
    }
    else {
      const performer = w.credits.find((c) => c.role === "performer")?.name || rw.owner;
      const isOwner = personId(performer) === personId(rw.owner); // песня самой Charli / самой SOPHIE
      track = { id: `wiki:${norm(w.title)}`, title: w.title, owner: people.get(personId(performer))?.name || performer,
                album: isOwner ? SINGLES : OTHERS, year: w.year, date: w.date || "", status: "released", source: w.source };
      tracks.push(track); released.set(songKey(w.title), track); added++;
    }
    for (const c of w.credits) {
      const pid = personId(c.name);
      if (!pid) continue;
      const same = credits.find((x) => x.track === track.id && x.person === pid && x.role === c.role);
      if (same) { confirm(same, w.source); continue; } // факт уже есть — вики его подтверждает
      credits.push({ track: track.id, person: pid, role: c.role, source: w.source });
      newRoles++;
    }
  }
  console.log(`${rw.source.split(" (")[0]} (выпущенные): ${enriched} песен уже были, ${added} новых, добавлено ролей ${newRoles}`);
}

// Ручные поправки (manual.json): роли, которых нет в MusicBrainz
const manual = readJson(file("data/manual.json"));
for (const m of manual.credits) {
  const key = m.track.toLowerCase();
  const t = m.trackId ? tracks.find((x) => x.id === m.trackId) : tracks.find((x) => x.status === "released" && x.title.toLowerCase().startsWith(key));
  if (!t) { console.log(`  поправка пропущена, трек не найден: ${m.track}`); continue; }
  const pid = personId(m.person, "manual");
  if (!credits.some((c) => c.track === t.id && c.person === pid && c.role === m.role)) {
    credits.push({ track: t.id, person: pid, role: m.role, source: m.source });
  }
}

// Manual tracks (manual.json → tracks): songs that no automated source has. Credits cite the page in "source".
for (const mt of manual.tracks || []) {
  if (tracks.some((x) => x.id === mt.id)) continue;
  const { credits: mcredits, ...track } = mt;
  tracks.push({ ...track, status: "released" });
  for (const c of mcredits) {
    const pid = personId(c.person, "manual");
    if (pid) credits.push({ track: mt.id, person: pid, role: c.role, source: mt.source || "manual" });
  }
}

// Manual overrides for tracks that MusicBrainz or wiki-released marked as released without an official release
// Точные даты выхода, которых нет ни в MusicBrainz, ни в старой загрузке вики
// Название, которое на альбоме пишется иначе, чем у записи в MusicBrainz («Open up», «OOH»)
for (const x of manual.titles || []) { const t = tracks.find((y) => y.id === x.id); if (t) t.title = x.title; }
for (const x of manual.dates || []) { const t = tracks.find((y) => y.id === x.id); if (t) { t.date = x.date; t.year = x.date.slice(0, 4); } }
for (const ov of manual.unreleasedOverrides || []) {
  const t = tracks.find((x) => x.id === ov.id);
  if (!t) continue;
  if (ov.mergeInto) {
    const target = tracks.find((x) => x.id === ov.mergeInto);
    if (target) {
      if (!ov.id.includes(":") && target.id.includes(":")) target.mbId = ov.id;
      // demo: пел её другой артист («Girls Like Us» TWICE сначала записали Charli и Fifth Harmony).
      // Авторы и продюсеры общие, а исполнителей демо к вышедшей песне не приписываем
      if (ov.demo) for (let i = credits.length - 1; i >= 0; i--)
        if (credits[i].track === ov.id && ["performer", "featuring", "vocals"].includes(credits[i].role)) credits.splice(i, 1);
      // «fandom» значит «страница вики этого трека»: после склейки нужна сама ссылка, иначе источник потеряется
      const link = (x) => (x === "fandom" && t.source ? t.source : x);
      for (const c of credits) if (c.track === ov.id) { c.track = target.id; c.source = link(c.source); if (c.alsoFrom) c.alsoFrom = c.alsoFrom.map(link); }
      trackAlias.set(ov.id, target.id);
      tracks.splice(tracks.indexOf(t), 1);
      continue;
    }
  }
  t.status = ov.status || "unreleased";
  t.album = UNRELEASED;
  delete t.date; // у неизданного трека нет даты выхода
  if (ov.year) t.year = ov.year;
  if (ov.source) t.source = ov.source;
  if (ov.title) t.title = ov.title;
  if (ov.otherTitles) t.otherTitles = ov.otherTitles;
}
// Демо, которое потом вышло под другим названием у другого артиста: автоматически это не найти
for (const s of manual.sameSong || []) { const t = tracks.find((x) => x.id === s.id); if (t && tracks.some((x) => x.id === s.versionOf)) t.versionOf = s.versionOf; }

// Роли из Discogs (discogs.json): дополняют MusicBrainz там, где ролей не хватает
const sources = [mb.source, ...othersSource, fandom.source, ...extraSources];
if (exists(raw("discogs.json"))) {
  const dg = readJson(raw("discogs.json"));
  sources.push(dg.source);
  let added = 0;
  const trackIds = new Set(tracks.map((t) => t.id));
  for (const c of dg.credits) {
    if (trackAlias.has(c.track)) c.track = trackAlias.get(c.track);
    c.track = manual.sourceTracks?.[c.source] || c.track; // страница про другую версию песни (data/manual.json)
    if (!trackIds.has(c.track)) continue; // трек больше не входит в выборку (например, альбомы A. G. Cook)
    const pid = personId(c.person, "discogs");
    if (!pid) continue;
    people.get(pid).discogs ??= c.discogsId;
    const same = credits.find((x) => x.track === c.track && x.person === pid && x.role === c.role);
    if (same) { confirm(same, c.source); continue; } // факт уже есть — Discogs его подтверждает
    credits.push({ track: c.track, person: pid, role: c.role, source: c.source });
    added++;
  }
  console.log(`Discogs: добавлено ${added} новых ролей`);
}

// Wikidata (wikidata.json): ссылки sameAs и признак «это группа»
if (exists(raw("wikidata.json"))) {
  const wd = readJson(raw("wikidata.json"));
  sources.push(wd.source);
  for (const [pid, w] of Object.entries(wd.people)) {
    const p = people.get(pid);
    if (p) { p.wikidata = w.qid; if (w.group) p.wdGroup = true; if (w.names) p.wdNames = w.names; }
  }
  for (const t of tracks) t.wikidata = wd.tracks[t.id] || (t.alsoIds || []).map((id) => wd.tracks[id]).find(Boolean);
  for (const t of tracks) if (!t.wikidata) delete t.wikidata;
}

// Ремиксы: ремикс → оригинал того же артиста (schema:isBasedOn)
const stripRemix = (title) => title.replace(/\s*[\(\[][^\)\]]*(remix|mix|version|edit)[^\)\]]*[\)\]]/gi, "");
const isRemix = (t) => /remix/i.test(t.title) || /completely different/i.test(t.album);
const originals = new Map();
for (const t of tracks) if (t.status === "released" && !isRemix(t)) {
  const k = `${t.owner}|${songKey(t.title)}`;
  if (!originals.has(k)) originals.set(k, t.id);
}
let remixLinks = 0;
for (const t of tracks) if (t.status === "released" && isRemix(t)) {
  // «Von dutch (A. G. Cook remix)» → по названию без скобок;
  // «Von dutch a. g. cook remix» → самое длинное название оригинала, с которого начинается ремикс
  const k = songKey(stripRemix(t.title));
  let orig = originals.get(`${t.owner}|${k}`);
  if (!orig) {
    let best = "";
    for (const key of originals.keys()) {
      const [owner, name] = key.split("|");
      if (owner === t.owner && name.length > best.length && k.startsWith(name + " ")) best = name;
    }
    if (best) orig = originals.get(`${t.owner}|${best}`);
  }
  if (orig && orig !== t.id) { t.basedOn = orig; remixLinks++; }
}
console.log(`Ремиксов связано с оригиналом: ${remixLinks}`);

// Один человек под разными именами (сценическое и паспортное, разные написания) в разных источниках.
// Склеиваем: все роли переходят к одной записи — той, у которой есть id MusicBrainz.
const SAME_PERSON = [
  ["Fred again..", "Fred Gibson", "Frederick Gibson"],
  ["RAYE", "Rachel Keen"],
  ["Lil Yachty", "Miles McCollum"],
  ["Tor Erik Hermansen", "Tor Hermansen"],
  ["Mikkel Storleer Eriksen", "Mikkel S. Eriksen", "Mikkel Eriksen"],
  ["Robin Fredriksson", "Robin Fredrickson"],
  // опечатки в источниках (проверено: те же треки и роли); часть опечаток — отдельные записи в самом MusicBrainz
  ["Iggy Azalea", "Iggy Azealia"],
  ["God's Paparazzi", "God's Papparazi"],
  ["Johnathan Pashayan", "Johnathan Jean-Luc Pashayan"],
  ["Jesse Saint John", "Jesse St. John Geller"],
  ["Jasper Harris", "Jasoer Harris"],
  ["Fredrik Berger", "Fedrik Berger"],
  ["Klenord Raphael", "Kleonard Raphael"],
  ["Aaron Joseph Aguilar", "Aaron Aguilar"], // в MusicBrainz это псевдоним с пометкой «подсказка для поиска»
  ["Eric Scoggins", "Eric Scroggins"], // две записи в MusicBrainz, обе — автор «Basketball» Kim Petras
  ["Lostboy", "LOSTBOY"], // два id в MusicBrainz, один трек: автор и продюсер «Don’t Want Your Love»
  // паспортное имя или другое написание (проверено: тот же трек в другом источнике или псевдоним в MusicBrainz)
  ["Harlœ", "Harloe"], ["DJ Sonikku", "SONIKKU", "SONNIKU"], ["Andrew Watt", "Watt"],
  ["Chordz", "Marlon Barrow", "Marlonwiththeglasses"], ["Afrojack", "Nick van de Wall"],
  ["Sir Nolan", "Nolan Lambroza"], ["KUČKA", "Laura Lowther"], ["Rollo", "Roland Spreckley"],
  ["Sasha Sloan", "Alexandra Yatchenko"], ["Diplo", "Thomas Pentz"], ["umru", "Umru Rothenberg"],
  ["Yaeji", "Katherine Yaeji Lee"], ["Jim-E Stack", "James Stack"], ["MNDR", "MDNR", "Amanda Lucille Warner"],
  ["BURNS", "Matthew Burns"], ["Mike Chapman", "Michael Chapman"], ["Nat Dunn", "Natalie Dunn"],
  ["Peter Wade", "Peter Wade Keusch", "Peter Keusch"], ["Daniel Aslet", "Dan Aslet"],
  ["Alexander Soifer", "Alex Soifer"], ["Alexandre Teiller", "Alexandre Pierre Henri Teiller"],
  ["Charles Teiller", "Charles Cyril Andre Teiller", "Charles Andre"], ["Chris Cummings", "Chris A.T. Cummings"],
  ["Ian Kirkpatrick", "Erik Kirkpatrick"], // Ian Eric Kirkpatrick, «Sweat»
  ["Peter Karlsson", "Peter Carlsson"], ["Bart Schoudel", "Bart Shoudel"], ["Ben Billions", "Ben Billion$"],
  ["Anoo Bhagavan", "Anoo Bhagava"], ["Amy Allen", "Ammy Allen"],
  ["Nömak", "Ö", "Nicolas Petitfrere"], // Nicolas Petitfrère: старый и новый псевдоним, «Gone» указывает все три
  ["J£ZUS MILLION", "Jezus Million", "Joseph Zucco"], // Dazed: «J£zus Million (aka Joseph Zucco)»
  ["Cissi Efraimsson", "Cecilia Efraimsson"], // обе песни написаны с SOPHIE и Marcus Andersson
  ["Linus Nordstrom", "Desembra"], // «Hot in It»: в списках вики и Discogs шесть авторов те же, отличается только это имя
  ["Palmistry", "Benjamin Keating"], ["Snob Scrilla", "Sean Mullins"],
];
// Под каким именем показывать: самое известное, а не паспортное и не то, что чаще в источниках.
// Слева — имя, которое получилось после склейки; оно остаётся в «Also credited as» и находится поиском.
const KNOWN_AS = {
  "Dev Hynes": "Blood Orange", "Hyd": "QT", "Łukasz Gottwald": "Dr. Luke", "Brian Burton": "Danger Mouse",
  "Daniel Lopatin": "Oneohtrix Point Never", "Jordan Thorpe": "Pardison Fontaine", "Kalifa": "Le1f",
  "Rami": "Rami Yacoub", "Eyelar Mirzazadeh": "Eyelar", "Matthew Healy": "Matty Healy", "Melanie Brown": "Mel B",
  "Mark Stent": "Mark “Spike” Stent",
  // после склейки выше взялось имя, под которым больше ролей
  "Marlon Barrow": "Chordz", "Nick van de Wall": "Afrojack", "Nolan Lambroza": "Sir Nolan",
  "Michael Chapman": "Mike Chapman", "Natalie Dunn": "Nat Dunn", "SONIKKU": "DJ Sonikku", "Harloe": "Harlœ",
  "Peter Wade Keusch": "Peter Wade", "Peter Keusch": "Peter Wade", "Bart Shoudel": "Bart Schoudel",
  "Alexandre Pierre Henri Teiller": "Alexandre Teiller", "Charles Cyril Andre Teiller": "Charles Teiller",
  "Chris A.T. Cummings": "Chris Cummings", "Peter Carlsson": "Peter Karlsson", "Alex Soifer": "Alexander Soifer",
  "Joseph Zucco": "J£ZUS MILLION", "Cecilia Efraimsson": "Cissi Efraimsson", "Desembra": "Linus Nordstrom",
  "Ö": "Nömak", "Nicolas Petitfrere": "Nömak", "Benjamin Keating": "Palmistry", "Sean Mullins": "Snob Scrilla",
  "Dan Aslet": "Daniel Aslet", "James Stack": "Jim‐E Stack",
  // латиницей, как остальные имена
  "이태섭": "Lee Taesub", "김민희": "Kim Min Hee", "별들의전쟁 *": "GALACTIKA *",
};
let mergedPeople = 0;
const mergedLog = [];
function mergeGroup(ids, why) {
  const unique = [...new Set(ids)].filter((id) => people.has(id));
  if (unique.length < 2) return;
  // разные записи в Wikidata — значит, это разные люди: не склеиваем
  const qids = new Set(unique.map((id) => people.get(id).wikidata).filter(Boolean));
  if (qids.size > 1) { console.log(`Не склеено, разные карточки Wikidata: ${unique.map((id) => people.get(id).name).join(" / ")}`); return; }
  const main = unique.find((id) => !id.includes(":")) || unique[0]; // MusicBrainz id — без двоеточия
  const keep = people.get(main);
  // Какое имя показывать: латиницей и то, под которым больше ролей (обычно сценическое)
  const count = (id) => credits.filter((c) => c.person === id).length;
  const latin = (n) => /^[\x00-\u024f\s“”’]+$/.test(n);
  const shown = unique.map((id) => ({ name: people.get(id).name, n: count(id) }))
    .sort((x, y) => latin(y.name) - latin(x.name) || y.n - x.n)[0].name;
  for (const id of unique) if (id !== main) {
    const dup = people.get(id);
    keep.discogs ??= dup.discogs; keep.wikidata ??= dup.wikidata;
    (keep.aliases ??= []).push(dup.name);
    for (const c of credits) if (c.person === id) c.person = main;
    for (const [k, v] of byName) if (v === id) byName.set(k, main);
    people.delete(id); mergedPeople++;
    mergedLog.push({ id: main, gone: id, kept: shown, merged: dup.name === shown ? keep.name : dup.name, why });
  }
  if (keep.name !== shown) { keep.aliases.push(keep.name); keep.name = shown; }
  keep.aliases = keep.aliases.filter((n) => n !== shown);
}
// 0. Одна и та же карточка Wikidata — точно один человек (так ловятся и две записи в самом MusicBrainz:
//    у Finn Keane их две, третья — его псевдоним EASYFUN)
const byQid = new Map();
for (const p of people.values()) if (p.wikidata) (byQid.get(p.wikidata) || byQid.set(p.wikidata, []).get(p.wikidata)).push(p.id);
for (const ids of byQid.values()) if (ids.length > 1) mergeGroup(ids, "Wikidata: same item");
// 1. По Wikidata: другие имена того же человека (паспортное, псевдоним)
for (const p of [...people.values()]) {
  if (!people.has(p.id)) continue;
  const ids = (p.wdNames || [])
    .filter((n) => n.length >= 5 && /\s/.test(n)) // короткие алиасы («XCX») слишком легко совпадают с чужими
    .map((n) => byName.get(norm(n))).filter(Boolean);
  if (ids.length) mergeGroup([p.id, ...ids], "Wikidata: другое имя");
}
// 2. По псевдонимам MusicBrainz: вики или Discogs пишут другое имя того же артиста.
//    Склеиваем только с записями НЕ из MusicBrainz: два разных id в MusicBrainz — два разных артиста
//    (если только Wikidata не сказала обратное, шаг 0).
if (exists(raw("musicbrainz-aliases.json"))) {
  const { aliases } = readJson(raw("musicbrainz-aliases.json"));
  for (const [mbid, names] of Object.entries(aliases)) {
    if (!people.has(mbid)) continue;
    const ids = names.filter((n) => n.length >= 5 && /\s/.test(n))
      .map((n) => byName.get(norm(n))).filter((id) => id && id !== mbid && id.includes(":"));
    if (ids.length) mergeGroup([mbid, ...ids], "MusicBrainz: alias");
  }
}
// 3. Ручной список — для тех, кого нет ни в Wikidata, ни среди псевдонимов MusicBrainz
// ищем по всем записям, а не через byName: «LOSTBOY» и «Lostboy» дают один ключ, но это две записи
for (const group of SAME_PERSON) {
  const keys = new Set(group.map(norm));
  mergeGroup([...people.values()].filter((p) => keys.has(norm(p.name))).map((p) => p.id), "ручной список");
}
// после склейки могли появиться одинаковые строки «трек–человек–роль»
// (оставляем первую — она из более надёжного источника: MusicBrainz идёт раньше вики)
const seenCredit = new Map();
const uniqueCredits = credits.filter((c) => {
  const k = `${c.track}|${c.person}|${c.role}`;
  const first = seenCredit.get(k);
  if (!first) { seenCredit.set(k, c); return true; }
  for (const src of [c.source, ...(c.alsoFrom || [])]) confirm(first, src); // источники дубля не теряем
  return false;
});
credits.length = 0; credits.push(...uniqueCredits);
for (const [from, to] of Object.entries(KNOWN_AS)) for (const p of people.values()) if (p.name === from) {
  p.aliases = [...new Set([...(p.aliases || []), from])].filter((n) => n !== to);
  p.name = to;
  if (!byName.has(norm(to))) byName.set(norm(to), p.id);
}
// Трансгендерные артисты: прежнее имя (deadname) не показываем нигде. Источники его ещё пишут, и для склейки
// оно читается из data/raw, но дальше идут только имена из этого списка (сами прежние имена тут не пишем).
const ONLY_THESE_NAMES = { "SOPHIE": ["Sophie Long"], "Christine and the Queens": ["Rahim Redcar"], "Kim Petras": [] };
// Почти одинаковые имена не перечисляем: «Harrison Smith, Harrison Patrick Smith» → «Harrison Smith»
const words = (n) => n.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").split(/[^\p{L}\p{N}$]+/u).filter(Boolean);
const within = (a, b) => { const w = new Set(words(b)); return words(a).every((x) => w.has(x)); };
function typo(a, b) { // отличаются не больше чем двумя буквами
  a = norm(a); b = norm(b);
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return Math.min(a.length, b.length) >= 4 && row[b.length] <= 2;
}
const alike = (a, b) => within(a, b) || within(b, a) || typo(a, b);
for (const p of people.values()) {
  const only = ONLY_THESE_NAMES[p.name];
  if (only) { if (p.aliases) p.aliases = [...only]; if (p.wdNames) p.wdNames = [...only]; }
  if (!(p.aliases?.length > 1)) continue;
  const kept = [];
  for (const n of [...p.aliases].sort((x, y) => words(x).length - words(y).length)) // короткое имя обычнее полного
    if (!alike(n, p.name) && !kept.some((k) => alike(n, k))) kept.push(n);
  p.aliases = kept.length ? kept : [p.aliases[0]];
}
// Запись могли склеить дважды (A → B, потом B → C): для страницы Data берём ту, что осталась, и её имя
{
  const next = new Map(mergedLog.filter((m) => m.gone !== m.id).map((m) => [m.gone, m.id]));
  for (const m of mergedLog) { while (next.has(m.id)) m.id = next.get(m.id); m.kept = people.get(m.id).name; delete m.gone; delete m.merged; }
}
// Артист трека (owner) — строка с именем. После склейки людей приводим её к показываемому имени:
// иначе у трека из MusicBrainz осталось бы «安室奈美恵», а у того же трека с вики — «Namie Amuro».
for (const t of tracks) { const id = byName.get(norm(t.owner || "")); if (id && people.has(id)) t.owner = people.get(id).name; }
console.log(`Склеено записей об одних и тех же людях: ${mergedPeople}`);
writeJson(file("data/merged-people.json"), mergedLog); // для страницы Data quality

// Один человек и performer, и featuring на одном треке — противоречие источников (MusicBrainz пишет
// всех исполнителей как performer, вики выделяет feat.). Владелец трека — performer, остальные — featuring.
{
  const byTrack = new Map(tracks.map((t) => [t.id, t]));
  const has = new Set(credits.map((c) => `${c.track}|${c.person}|${c.role}`));
  let fixed = 0;
  for (let i = credits.length - 1; i >= 0; i--) {
    const c = credits[i];
    if (c.role !== "performer" && c.role !== "featuring") continue;
    const other = c.role === "performer" ? "featuring" : "performer";
    if (!has.has(`${c.track}|${c.person}|${other}`)) continue;
    const isOwner = people.get(c.person)?.name === byTrack.get(c.track)?.owner;
    if ((isOwner && c.role === "featuring") || (!isOwner && c.role === "performer")) {
      const keep = credits.find((x) => x.track === c.track && x.person === c.person && x.role === other);
      confirm(keep, c.source); for (const src of c.alsoFrom || []) confirm(keep, src); // источник не теряем
      credits.splice(i, 1); has.delete(`${c.track}|${c.person}|${c.role}`); fixed++;
    }
  }
  console.log(`performer + featuring у одного человека на одном треке: исправлено ${fixed}`);
}

// Та же песня на двух альбомах (микстейп 2012 → True Romance 2013): разные записи, одно произведение.
// Позднюю запись связываем с самой ранней (versionOf) — на сайте у них общий узел #composition.
{
  const earliest = new Map();
  const rel = tracks.filter((t) => t.status === "released" && !t.basedOn).sort((x, y) => (x.year || "9").localeCompare(y.year || "9"));
  let n = 0;
  for (const t of rel) {
    const k = `${t.owner}|${songKey(t.title)}`;
    if (!earliest.has(k)) earliest.set(k, t);
    else if (earliest.get(k).album !== t.album) { t.versionOf = earliest.get(k).id; n++; }
  }
  console.log(`Та же песня на разных альбомах (общее произведение): ${n}`);
}

// Участники группы на треке этой группы (ITZY на «24HRS»: группа — исполнитель, а YEJI, Ryujin… — вокал).
// Их вокал и исполнение — это и есть группа: отдельно не показываем. Другие роли участников (автор,
// продюсер) остаются — это их личный вклад. Charli, SOPHIE и A. G. Cook не трогаем (SOPHIE была в Sfire).
if (exists(raw("musicbrainz-groups.json"))) {
  const { members } = readJson(raw("musicbrainz-groups.json"));
  // составы, которых нет в MusicBrainz, — из data/manual.json (по именам)
  for (const [gname, names] of Object.entries(manual.members || {})) {
    const gid = byName.get(norm(gname));
    if (gid) members[gid] = names.map((n) => ({ id: byName.get(norm(n)) || n, name: n }));
  }
  const VOICE = new Set(["vocals", "performer", "featuring"]);
  const coreNames = new Set(["Charli xcx", "SOPHIE", "A. G. Cook"]);
  const memberOf = new Map(); // id участника → id групп
  for (const [gid, ms] of Object.entries(members)) {
    if (!people.has(gid)) continue;
    const ids = [...new Set(ms.map((m) => (people.has(m.id) ? m.id : null)).filter(Boolean))];
    people.get(gid).memberNames = [...new Set(ms.map((m) => m.name))]; // состав для страницы группы
    if (ids.length) people.get(gid).members = ids;
    for (const id of ids) (memberOf.get(id) || memberOf.set(id, []).get(id)).push(gid);
  }
  const groupOnTrack = new Set(credits.filter((c) => VOICE.has(c.role) && people.get(c.person)?.members).map((c) => `${c.track}|${c.person}`));
  let removed = 0;
  for (let i = credits.length - 1; i >= 0; i--) {
    const c = credits[i];
    if (!VOICE.has(c.role) || coreNames.has(people.get(c.person)?.name)) continue;
    if ((memberOf.get(c.person) || []).some((g) => groupOnTrack.has(`${c.track}|${g}`))) { credits.splice(i, 1); removed++; }
  }
  console.log(`Составы групп: ${Object.keys(members).length}; вокал участников на треках своей группы убран: ${removed}`);
}

// Роли без трека (трек отброшен раньше, например «[unknown]») — убираем
{ const ids = new Set(tracks.map((t) => t.id)); for (let i = credits.length - 1; i >= 0; i--) if (!ids.has(credits[i].track)) credits.splice(i, 1); }

// Трек остаётся, только если в нём есть Charli, SOPHIE или A. G. Cook (в любой роли).
// Так отсекаются чужие треки с общих релизов MusicBrainz и «pitch songs» с вики, где Charli нет в кредитах.
const CORE_NAMES = ["Charli xcx", "SOPHIE", "A. G. Cook"];
const coreIds = new Set([...people.values()].filter((p) => CORE_NAMES.includes(p.name)).map((p) => p.id));
const withCore = new Set(credits.filter((c) => coreIds.has(c.person)).map((c) => c.track));
// Explicit exception: manual tracks marked "outsideCore" stay (they link a core collaborator to someone outside the core).
for (const mt of manual.tracks || []) if (mt.outsideCore) withCore.add(mt.id);
// Tracks removed by hand (data/manual.json → exclude)
for (const x of manual.exclude || []) withCore.delete(x.id);
// Роль, которую источник приписал не тому человеку (data/manual.json → dropCredits).
// is — кто это на самом деле: его роль подтверждает тот же источник
for (const x of manual.dropCredits || []) {
  const i = credits.findIndex((c) => c.track === x.trackId && c.role === x.role && people.get(c.person)?.name === x.person);
  if (i < 0) { console.log(`Лишняя роль не найдена: ${x.person} — ${x.track}`); continue; }
  const [wrong] = credits.splice(i, 1);
  const right = x.is && credits.find((c) => c.track === x.trackId && c.role === x.role && people.get(c.person)?.name === x.is);
  if (x.is && !right) console.log(`Не найден тот, кто на самом деле: ${x.is} — ${x.track}`);
  if (right) for (const src of [wrong.source, ...(wrong.alsoFrom || [])]) confirm(right, src);
}
const dropped = tracks.filter((t) => !withCore.has(t.id));
for (let i = tracks.length - 1; i >= 0; i--) if (!withCore.has(tracks[i].id)) tracks.splice(i, 1);
for (let i = credits.length - 1; i >= 0; i--) if (!withCore.has(credits[i].track)) credits.splice(i, 1);
for (const t of tracks) if (t.basedOn && !withCore.has(t.basedOn)) delete t.basedOn;
for (const t of tracks) if (t.versionOf && !withCore.has(t.versionOf)) delete t.versionOf;
for (const [id] of people) if (!credits.some((c) => c.person === id)) people.delete(id); // никого не осталось
// участники без своих ролей (их вокал засчитан группе) остаются в составе по имени, без ссылки
for (const p of people.values()) if (p.members) { p.members = p.members.filter((id) => people.has(id)); if (!p.members.length) delete p.members; }
console.log(`Убрано треков без Charli, SOPHIE и A. G. Cook: ${dropped.length} (${dropped.slice(0, 6).map((t) => t.title).join(", ")}…)`);
// Подсказка при сборке: одно название и два общих человека у двух треков — возможно, одна песня записана дважды
{
  const team = (t) => new Set(credits.filter((c) => c.track === t.id && ["writer", "producer"].includes(c.role)).map((c) => c.person));
  const seen = new Map();
  for (const t of tracks) {
    if (t.basedOn || t.versionOf || /remix|version|mix\b/i.test(t.title)) continue;
    const k = norm(t.title.replace(/\s*[([].*$/, "") || t.title);
    for (const o of seen.get(k) || []) if ([...team(o)].filter((p) => team(t).has(p)).length > 1) console.log(`Похоже на повтор: ${o.title} (${o.id}) и ${t.title} (${t.id})`);
    (seen.get(k) || seen.set(k, []).get(k)).push(t);
  }
}
writeJson(file("data/dropped-tracks.json"), dropped.map(({ id, title, owner, source }) => ({ id, title, owner, source })));

// Группа или человек: тип из MusicBrainz, иначе Wikidata, иначе ручной список (data/manual.json → groups)
const GROUP_TYPES = ["Group", "Orchestra", "Choir"];
const manualGroups = new Set((manual.groups || []).map(norm));
for (const p of people.values()) p.group = GROUP_TYPES.includes(p.type) || !!p.wdGroup || manualGroups.has(norm(p.name));

const data = { sources, center: charli, people: [...people.values()], tracks, credits };
const released = new Set(tracks.filter((t) => t.status === "released").map((t) => t.id));
const onlyUnreleased = [...people.keys()].filter((pid) =>
  credits.some((c) => c.person === pid) && !credits.some((c) => c.person === pid && released.has(c.track)));
console.log(`Треков: ${tracks.length} (неизданных ${tracks.length - released.size}), людей: ${people.size}, ` +
            `видны только через неизданное: ${onlyUnreleased.length}`);

writeJson(file("data/graph-data.json"), data); // дальше: npm run site
console.log("data/graph-data.json готов");
