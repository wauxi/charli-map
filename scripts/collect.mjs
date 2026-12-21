// Сборщик (crawler): обходит сайт по ссылкам, как поисковый робот,
// достаёт JSON-LD из каждой страницы и складывает всё в один файл docs/data.jsonld.
// Именно этот файл потом загружается в SPARQL-страницу.
// Запуск: node scripts/collect.mjs   (входит в npm run site; читает и пишет в папку docs/)
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { OUT } from "../config.mjs";

const SITE = fileURLToPath(OUT);

const seen = new Set();
const queue = ["index.html"];
const nodes = [];
let context = null, blocks = 0;

while (queue.length) {
  const page = queue.shift();
  if (seen.has(page)) continue;
  seen.add(page);
  const file = join(SITE, page);
  if (!existsSync(file)) { console.log("  битая ссылка:", page); continue; }
  const html = readFileSync(file, "utf8");

  // 1. Все блоки <script type="application/ld+json">
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    const doc = JSON.parse(m[1]);
    blocks++;
    const { "@context": ctx, "@graph": graph, ...rest } = doc;
    // у всех страниц один и тот же @context — проверяем, что это так
    if (!context) context = ctx;
    else if (JSON.stringify(ctx) !== JSON.stringify(context)) throw new Error(`другой @context на ${page}`);
    nodes.push(...(graph || [rest]));
  }

  // 2. Ссылки на другие страницы этого сайта (только .html, без внешних)
  for (const m of html.matchAll(/href="([^"#?]+\.html)"/g)) {
    if (/^[a-z]+:/i.test(m[1])) continue;
    queue.push(normalize(join(dirname(page), m[1])));
  }
}

writeFileSync(join(SITE, "data.jsonld"), JSON.stringify({ "@context": context, "@graph": nodes }));
console.log(`Сборщик: обошёл ${seen.size} страниц, нашёл ${blocks} блоков JSON-LD, ${nodes.length} узлов → docs/data.jsonld`);
