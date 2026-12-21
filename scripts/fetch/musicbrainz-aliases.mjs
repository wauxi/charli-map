// Другие имена артистов из MusicBrainz (aliases): паспортное имя, старый псевдоним, другое написание.
// build-data.mjs склеивает по ним записи из вики и Discogs с артистом MusicBrainz:
// «Aaron Aguilar» (вики) и «Aaron Joseph» (Discogs) → Aaron Joseph Aguilar.
// Запуск: node scripts/fetch/musicbrainz-aliases.mjs   → data/raw/musicbrainz-aliases.json (нужен data/graph-data.json)
import { UA, file, raw, readJson, writeJson, exists } from "../../config.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const data = readJson(file("data/graph-data.json"));
// уже скачанное не качаем заново
const out = exists(raw("musicbrainz-aliases.json")) ? readJson(raw("musicbrainz-aliases.json")).aliases : {};
const todo = data.people.filter((p) => !p.id.includes(":") && !(p.id in out));
console.log(`Артистов MusicBrainz: ${todo.length} без псевдонимов (≈${Math.ceil(todo.length / 60)} мин)`);

for (const [i, p] of todo.entries()) {
  for (let attempt = 0; attempt < 4; attempt++) {
    // таймаут: без него один зависший запрос останавливает всю загрузку
    const res = await fetch(`https://musicbrainz.org/ws/2/artist/${p.id}?inc=aliases&fmt=json`,
      { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (res?.ok) {
      const a = await res.json();
      // «Search hint» — подсказки для поиска (опечатки и т. п.), это не имена: пропускаем
      out[p.id] = [...new Set((a.aliases || []).filter((x) => x.type !== "Search hint").map((x) => x.name))];
      break;
    }
    await sleep(2000 * (attempt + 1));
  }
  await sleep(1100); // правило MusicBrainz: не чаще раза в секунду
  if (i % 50 === 49) { writeJson(raw("musicbrainz-aliases.json"), { source: "MusicBrainz (CC0)", aliases: out }); console.log(`  ${i + 1}/${todo.length}`); }
}
writeJson(raw("musicbrainz-aliases.json"), { source: "MusicBrainz (CC0)", aliases: out });
console.log(`Готово: ${Object.values(out).filter((x) => x.length).length} артистов с другими именами`);
