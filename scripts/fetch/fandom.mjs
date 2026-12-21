// Собирает неизданные треки с вики на Fandom.
// Запуск: node scripts/fetch/fandom.mjs charli   → data/raw/charli-wiki-unreleased.json (charlixcx.fandom.com)
//         node scripts/fetch/fandom.mjs sophie   → data/raw/sophie-wiki-unreleased.json (msmsmsm.fandom.com, SOPHIE Wiki)
//         node scripts/fetch/fandom.mjs charli-released → data/raw/charli-wiki-released.json (выпущенные песни, коллаборации,
//                                         песни, написанные для других — для сверки с MusicBrainz)
//         node scripts/fetch/fandom.mjs sophie-released → data/raw/sophie-wiki-released.json (то же для SOPHIE Wiki)
// Тексты Fandom распространяются по лицензии CC BY-SA: источник указан у каждого трека.

import { UA, raw, writeJson, readJson, exists } from "../../config.mjs";

const WIKIS = {
  charli: { host: "charlixcx.fandom.com", name: "Charli XCX Wiki", owner: "Charli XCX",
            out: "charli-wiki-unreleased.json", leakedCategory: "Leaked songs" },
  // На SOPHIE Wiki нет категории «утёкшие»: статус берём из текста статьи (см. statusFromText)
  sophie: { host: "msmsmsm.fandom.com", name: "SOPHIE Wiki", owner: "SOPHIE",
            out: "sophie-wiki-unreleased.json", leakedCategory: null },
  "charli-released": { host: "charlixcx.fandom.com", name: "Charli XCX Wiki", owner: "Charli XCX",
            out: "charli-wiki-released.json", released: true,
            categories: ["Released songs", "Collaborations", "Pitch songs", "Features", "Soundtrack songs"] },
  "sophie-released": { host: "msmsmsm.fandom.com", name: "SOPHIE Wiki", owner: "SOPHIE",
            out: "sophie-wiki-released.json", released: true,
            categories: ["Released songs", "Released Songs", "Collaborations", "Songs"],
            // у людей на SOPHIE Wiki есть раздел «Work with SOPHIE» со ссылками на песни
            // (например, у Rihanna — «Nothing is Promised (SOPHIE Remix)», «BILLON»)
            workWith: ["Collaborators", "People", "Vocalists", "Songwriters", "Producers"] },
};
const WIKI = WIKIS[process.argv[2] || "charli"];
if (!WIKI) throw new Error(`Неизвестная вики: ${process.argv[2]}. Есть: ${Object.keys(WIKIS).join(", ")}`);
const API = `https://${WIKI.host}/api.php`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(params) {
  const url = `${API}?${new URLSearchParams({ format: "json", ...params })}`;
  for (let attempt = 0; attempt < 5; attempt++) {
    await sleep(700); // вежливая пауза между запросами
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (res.ok) return res.json();
    await sleep(2000 * (attempt + 1));
  }
  throw new Error(`Fandom не ответил: ${url}`);
}

// 1. Все страницы из категории (с продолжением, если их больше 500)
async function category(name) {
  const titles = [];
  let cont = {};
  do {
    const d = await api({ action: "query", list: "categorymembers", cmtitle: `Category:${name}`, cmlimit: "500", cmnamespace: "0", ...cont });
    titles.push(...d.query.categorymembers.map((m) => m.title));
    cont = d.continue ?? null;
  } while (cont);
  return titles;
}

// 2. Разбор шаблона-карточки на странице: |поле=значение.
// Перед карточкой бывают служебные шаблоны ({{WIP}}, {{Stub}}, {{DISPLAYTITLE:…}}) — их пропускаем:
// берём первый шаблон, в котором есть хотя бы два поля.
function infobox(wikitext) {
  let from = 0;
  for (let tries = 0; tries < 5; tries++) {
    const box = oneTemplate(wikitext, from);
    if (!box) return {};
    if (Object.keys(box.fields).length >= 2) return box.fields;
    from = box.end;
  }
  return {};
}
function oneTemplate(wikitext, from) {
  const start = wikitext.indexOf("{{", from);
  if (start < 0) return null;
  let depth = 0, end = start;
  for (let i = start; i < wikitext.length - 1; i++) {
    if (wikitext.startsWith("{{", i)) { depth++; i++; }
    else if (wikitext.startsWith("}}", i)) { depth--; i++; if (depth === 0) { end = i + 1; break; } }
  }
  const body = wikitext.slice(start + 2, end - 2);
  // делим по | только на верхнем уровне (не внутри [[...]] и {{...}})
  const parts = [];
  let buf = "", d = 0;
  for (let i = 0; i < body.length; i++) {
    const two = body.slice(i, i + 2);
    if (two === "{{" || two === "[[") { d++; buf += two; i++; continue; }
    if (two === "}}" || two === "]]") { d--; buf += two; i++; continue; }
    if (body[i] === "|" && d === 0) { parts.push(buf); buf = ""; continue; }
    buf += body[i];
  }
  parts.push(buf);
  const fields = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf("=");
    if (eq > 0) fields[p.slice(0, eq).trim().toLowerCase()] = p.slice(eq + 1).trim();
  }
  return { fields, end };
}

// 3. Из значения поля вытаскиваем список имён
const SKIP = /^(unknown|n\/a|none|tba|tbc|various|\?+|-)$/i;
// «&» и «and» внутри названия ссылки прячем на время разбиения списка
const keep = (name) => name.replace(/&/g, "\u0001").replace(/\band\b/gi, "\u0002");
// Дуэты и группы с «&» / «and» в названии, которые вики пишет и простым текстом, без ссылки
const DUOS = ["Jack & Coke", "Mattman & Robin", "Young & Sick", "Christine and the Queens", "Bonnie & Clyde",
  "Simon & Garfunkel", "Chloe x Halle", "Florence and the Machine", "Marina and the Diamonds", "Disclosure & Friends"];
const DUO_RE = new RegExp(DUOS.map((d) => d.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "gi");
function names(value = "") {
  let v = value
    .replace(DUO_RE, (m) => keep(m))
    // «wikipedia:Cardi B{{!}}Cardi B» — та же ссылка «страница|текст», только через шаблон {{!}}: берём страницу
    .replace(/(?:wikipedia:|w:)?([^\n,*{}[\]]*)\{\{!\}\}[^\n,*]*/gi, "$1")
    .replace(/<ref[^>]*\/>/gi, "")
    .replace(/<ref[\s\S]*?<\/ref>/gi, "")
    .replace(/\{\{xcx\d*\}\}/gi, "Charli XCX") // шаблоны {{XCX}}, {{xcx2}} = Charli
    .replace(/\{\{(flatlist|plainlist|hlist)\s*\|/gi, "")
    .replace(/\{\{(S|small|i)\|([^{}]*)\}\}/gi, "")      // пометки в скобках убираем
    .replace(/\{\{[^{}]*\}\}/g, "")
    // [[Страница|Текст]] → Страница: на вики текст бывает паспортным именем («Rachel Keen»),
    // а страница — сценическим («Raye»), как в MusicBrainz. Без ссылки — сам текст.
    // Имя внутри ссылки не делим: [[Jack & Coke]] — это один дуэт, а не «Jack» и «Coke»
    .replace(/\[\[([^\]|]*)\|[^\]]*\]\]/g, (m, page) => keep(page.replace(/^w:c:[^:]+:/, "").replace(/#.*/, "").replace(/_/g, " ")))
    .replace(/\[\[([^\]]*)\]\]/g, (m, page) => keep(page))
    .replace(/<br\s*\/?>/gi, ",")
    .replace(/<[^>]+>/g, "")
    .replace(/\([^)]*\)/g, "")
    .replace(/'''?/g, "");
  return v
    .split(/,|\n|\*|•|·|&|\band\b|;/i)
    .map((s) => s.replace(/[}{]/g, "").replace(/\u0001/g, "&").replace(/\u0002/g, "and").trim())
    .filter((s) => s.length > 1 && !SKIP.test(s));
}

const FIELDS = {
  writers: "writer", writer: "writer", songwriters: "writer",
  producers: "producer", producer: "producer",
  remixers: "remixer", remixer: "remixer",
  featuring: "featuring", feat: "featuring", feature: "featuring", features: "featuring",
  vocal: "vocals", vocals: "vocals", vocalist: "vocals",
};

// Поле artist: «SOPHIE Ft. Sarah Bonito» → до Ft. исполнители, после — featuring
function artists(value = "") {
  const [main, feat = ""] = value.split(/\s+(?:ft\.?|feat\.?|featuring)\s+/i);
  return [...names(main).map((name) => ({ name, role: "performer" })),
          ...names(feat).map((name) => ({ name, role: "featuring" }))];
}

// Статус по тексту статьи (только для вики без категории «утёкшие»):
// «not leaked / has not been leaked / unleaked» → не утёк; иначе упоминание leak → утёк; иначе неизвестно
function statusFromText(text) {
  const t = text.replace(/\{\{[\s\S]*?\}\}/, "").toLowerCase(); // без карточки
  if (/\b(not|never)\s+(been\s+|yet\s+)?leaked|\bunleaked/.test(t)) return "unleaked";
  if (/\bleak(ed|s)?\b/.test(t)) return "leaked";
  return "unreleased"; // неизвестно, утёк ли
}

let unreleased, leaked = null;
const known = new Set();
if (WIKI.released) {
  // выпущенные песни: объединяем категории, но без неизданных (они уже в unreleased.json)
  const skip = new Set(await category("Unreleased songs"));
  const all = new Set();
  for (const c of WIKI.categories) for (const t of await category(c)) if (!skip.has(t)) all.add(t);
  if (WIKI.workWith) {
    const persons = new Set();
    for (const c of WIKI.workWith) for (const t of await category(c)) persons.add(t);
    const list = [...persons];
    for (let i = 0; i < list.length; i += 50) {
      const d = await api({ action: "query", prop: "revisions", rvprop: "content", rvslots: "main", titles: list.slice(i, i + 50).join("|") });
      for (const page of Object.values(d.query.pages)) {
        const text = page.revisions?.[0]?.slots?.main?.["*"] || "";
        const sec = text.match(/==\s*Work with[^=]*==([\s\S]*?)(\n==[^=]|$)/i);
        if (!sec) continue;
        for (const m of sec[1].matchAll(/\[\[([^\]|#]+)/g)) if (!skip.has(m[1].trim())) all.add(m[1].trim());
      }
    }
  }
  // Страницы, которые уже знаем, остаются: вики меняет категории. «Bel Air» и «Same Old Love» она перенесла
  // в «Unreleased songs» из-за демо Charli, хотя сами песни вышли у других артистов
  if (exists(raw(WIKI.out))) for (const t of readJson(raw(WIKI.out)).tracks) {
    const title = decodeURIComponent(t.source.split("/wiki/")[1]).replace(/_/g, " ");
    known.add(title); all.add(title);
  }
  unreleased = [...all]; // имя переменной общее: это просто список страниц
} else {
  unreleased = await category("Unreleased songs");
  // песни, которые мы знаем как вышедшие (см. выше про «Bel Air»), сюда не берём
  const out = raw(WIKI.out.replace("unreleased", "released"));
  const released = new Set(exists(out) ? readJson(out).tracks.map((t) => decodeURIComponent(t.source.split("/wiki/")[1]).replace(/_/g, " ")) : []);
  unreleased = unreleased.filter((t) => !released.has(t));
  if (WIKI.leakedCategory) leaked = new Set(await category(WIKI.leakedCategory));
}
console.log(`Неизданных страниц: ${unreleased.length}`);

// «July 25th, 2019», «12 March 2020» → 2019-07-25, 2020-03-12; только год или месяц → пусто
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function fullDate(text = "") {
  const m = text.match(/([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+((?:19|20)\d\d)/) || text.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+((?:19|20)\d\d)/);
  if (!m) return "";
  const [day, month] = /\d/.test(m[1]) ? [m[1], m[2]] : [m[2], m[1]];
  const n = MONTHS.indexOf(month.slice(0, 3).toLowerCase()) + 1;
  return n ? `${m[3]}-${String(n).padStart(2, "0")}-${day.padStart(2, "0")}` : "";
}

const tracks = [];
for (let i = 0; i < unreleased.length; i += 50) {
  const batch = unreleased.slice(i, i + 50);
  const d = await api({ action: "query", prop: "revisions", rvprop: "content", rvslots: "main", titles: batch.join("|") });
  for (const page of Object.values(d.query.pages)) {
    const text = page.revisions?.[0]?.slots?.main?.["*"];
    if (!text) continue;
    if (/^\s*\{\{\s*Album\b/i.test(text)) continue; // страница альбома («Clearing»), а не песни
    const box = infobox(text);
    if (WIKI.released && !known.has(page.title) && !box.artist && !box.writers && !box.producers) continue; // нет карточки с ролями
    // исполнитель: поле artist, а если его нет — хозяин вики (на Charli XCX Wiki это Charli)
    const credits = WIKI.leakedCategory ? [] : box.artist ? artists(box.artist) : [{ name: WIKI.owner, role: "performer" }];
    for (const [field, role] of Object.entries(FIELDS)) {
      for (const name of names(box[field])) credits.push({ name, role });
    }
    const year = ((WIKI.released ? box.released || box.recorded : box.recorded || box.year) || "").match(/(19|20)\d\d/)?.[0] || "";
    tracks.push({
      title: page.title.replace(/\s*\([^)]*\bsong\)$/i, ""), // «Trophy (Charli XCX Song)» → «Trophy»
      status: WIKI.released ? "released" : leaked ? (leaked.has(page.title) ? "leaked" : "unleaked") : statusFromText(text),
      era: names(box.era)[0] || "",
      year,
      ...(WIKI.released ? { date: fullDate(box.released) } : {}),
      source: `https://${WIKI.host}/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`,
      credits,
    });
  }
  console.log(`  разобрано ${Math.min(i + 50, unreleased.length)} / ${unreleased.length}`);
}

writeJson(raw(WIKI.out), { source: `${WIKI.name} (https://${WIKI.host}), CC BY-SA 3.0`, owner: WIKI.owner, tracks });
const withCredits = tracks.filter((t) => t.credits.length).length;
console.log(`Готово: ${tracks.length} треков, у ${withCredits} указаны авторы или продюсеры`);
