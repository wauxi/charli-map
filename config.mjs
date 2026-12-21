// Общие настройки проекта — одно место для адресов и папок.
// Все скрипты берут пути отсюда, поэтому файлы можно переносить, поменяв только этот файл.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";

// Адрес сайта. Все URI в разметке абсолютные и начинаются с него.
// Когда сайт появится на GitHub Pages — поменять здесь и пересобрать (npm run site).
export const BASE = "https://wauxi.github.io/charli-map/";
export const VOCAB = `${BASE}vocab#`; // наш словарь, префикс mc:
// В ontology/vocab.ttl и queries/*.rq адрес записан как SOURCE_BASE (так их можно открыть в Protégé
// и запускать как есть). При сборке сайта он заменяется на BASE — поэтому менять адрес нужно только здесь.
export const SOURCE_BASE = "https://example.github.io/charli-map/";
export const withBase = (text) => text.replaceAll(SOURCE_BASE, BASE);

// Как представляемся сайтам-источникам (без личных данных)
export const UA = "dsa-graph-prototype/0.1 (educational project)";

// Ядро проекта: id в MusicBrainz
export const CORE = {
  "260b6184-8828-48eb-945c-bc4cb6fc34ca": "Charli xcx",
  "774b02d7-5056-4b0f-9d69-a82b6ae27cde": "SOPHIE",
  "b12ef43e-72ad-43d0-b216-a8cd32f78852": "A. G. Cook",
};
export const CHARLI = "260b6184-8828-48eb-945c-bc4cb6fc34ca";

// «Альбомы», которые на самом деле не альбомы
export const SINGLES = "Singles";
export const OTHERS = "With other artists";
export const UNRELEASED = "Unreleased";

// Папки
const ROOT = new URL("./", import.meta.url);
export const file = (p) => new URL(p, ROOT);          // путь от корня проекта
export const raw = (f) => file(`data/raw/${f}`);      // скачанные данные (fetch-скрипты)
export const OUT = file("docs/");                       // готовый сайт (папку docs умеет публиковать GitHub Pages)

export const exists = (u) => existsSync(u);
export const readJson = (u) => JSON.parse(readFileSync(u, "utf8"));
export function writeJson(u, obj) {
  mkdirSync(new URL("./", u), { recursive: true });
  writeFileSync(u, JSON.stringify(obj, null, 1));
}
