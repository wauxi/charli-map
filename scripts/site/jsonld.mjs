// Разметка JSON-LD для каждой страницы: schema.org + наш словарь mc: + PROV-O (откуда факт).
import { BASE, VOCAB } from "../../config.mjs";
import { ROLES, STATUS, uri, people, tracks, creditsByTrack, isMb, mbTrackId, isGroup, inRealAlbum, albumsOf, collaborators, sourcesOf, data } from "./model.mjs";

// @type "@id" — значение это ссылка (узел графа), а не строка: так sameAs ведёт на карточку Wikidata
// как на Linked Data. Годы — xsd:gYear, а не просто текст.
const XSD = "http://www.w3.org/2001/XMLSchema#";
export const CONTEXT = {
  "@vocab": "https://schema.org/", mc: VOCAB, prov: "http://www.w3.org/ns/prov#",
  sameAs: { "@type": "@id" }, url: { "@type": "@id" }, citation: { "@type": "@id" },
  datePublished: { "@type": `${XSD}gYear` }, dateCreated: { "@type": `${XSD}gYear` },
};
const ref = (u) => ({ "@id": u });
const one = (arr) => (arr.length === 1 ? arr[0] : arr);

export function sameAsOf(p) {
  const same = [];
  if (isMb(p.id)) same.push(`https://musicbrainz.org/artist/${p.id}`);
  if (p.discogs) same.push(`https://www.discogs.com/artist/${p.discogs}`);
  if (p.wikidata) same.push(`https://www.wikidata.org/entity/${p.wikidata}`);
  return same;
}
export function personNode(id) {
  const p = people.get(id);
  const node = { "@id": uri.person(id), "@type": isGroup(p) ? "MusicGroup" : "Person", name: p.name, url: uri.person(id) };
  if (p.aliases?.length) node.alternateName = one(p.aliases); // другие имена (паспортное, старый псевдоним)
  const same = sameAsOf(p);
  if (same.length) node.sameAs = one(same);
  return node;
}

// Credit: участие как отдельный узел — роль (класс) + кто + откуда факт (prov:wasDerivedFrom)
// @id узла Credit — из роли и человека (#credit-producer-a-g-cook), а не из номера в списке:
// так он не меняется, когда у трека добавляется или исчезает другая роль
function creditNodes(t, cs) {
  return cs.map((c) => {
    const urls = [...new Set(sourcesOf(c).map((s) => s.url).filter(Boolean))];
    const node = {
      "@id": `${uri.track(t.id)}#credit-${c.role}-${uri.person(c.person).split("/").pop()}`,
      "@type": ROLES[c.role].cls, // роль без источника (ручная) просто не имеет prov:wasDerivedFrom
      "mc:creditedAgent": ref(uri.person(c.person)),
    };
    if (urls.length) node["prov:wasDerivedFrom"] = urls.map(ref);
    return node;
  });
}

export function trackJsonLd(t) {
  const cs = creditsByTrack.get(t.id) || [];
  const node = { "@id": uri.track(t.id), "@type": STATUS[t.status].types, name: t.title, url: uri.track(t.id) };
  for (const c of cs) {
    const prop = ROLES[c.role].prop;
    if (prop) (node[prop] ??= []).push(ref(uri.person(c.person)));
  }
  if (t.otherTitles) node.alternateName = one(t.otherTitles);
  const writers = cs.filter((c) => c.role === "writer");
  if (writers.length) {
    // Авторы пишут произведение (песню), а не запись — поэтому composer у MusicComposition
    // Та же песня с теми же авторами — один узел #composition на обе записи. Если у ремикса свои авторы
    // (Robyn и Yung Lean на «360»), это новое произведение на основе старого: иначе они стали бы авторами оригинала
    const orig = tracks.get(t.basedOn) || tracks.get(t.versionOf);
    const origWriters = new Set((creditsByTrack.get(orig?.id) || []).filter((c) => c.role === "writer").map((c) => c.person));
    const same = orig && origWriters.size === writers.length && writers.every((c) => origWriters.has(c.person));
    const song = same ? orig : t;
    node.recordingOf = { "@id": `${uri.track(song.id)}#composition`, "@type": "MusicComposition", name: song.title,
      composer: writers.map((c) => ref(uri.person(c.person))) };
    if (orig && !same && origWriters.size) node.recordingOf.isBasedOn = ref(`${uri.track(orig.id)}#composition`);
  }
  node["mc:hasCredit"] = creditNodes(t, cs);
  if (t.basedOn) node.isBasedOn = ref(uri.track(t.basedOn)); // ремикс → оригинал
  if (t.status === "released") {
    if (inRealAlbum(t)) node.inAlbum = one(albumsOf(t).map((n) => ref(uri.album(n))));
    if (t.year) node.datePublished = t.year;
    const same = [...(isMb(t.id) ? [`https://musicbrainz.org/recording/${t.id}`] : []),
      ...(t.alsoIds || []).map((id) => `https://musicbrainz.org/recording/${id}`), // вторая запись той же песни
      ...(t.wikidata ? [`https://www.wikidata.org/entity/${t.wikidata}`] : [])];
    if (same.length) node.sameAs = one(same);
    if (t.source) node.citation = t.source; // песня с вики: ссылка на её страницу
  } else {
    if (t.year) node.dateCreated = t.year;
    if (t.era) node["mc:era"] = ref(uri.era(t.era));
    const mid = mbTrackId(t);
    if (mid) node.sameAs = `https://musicbrainz.org/recording/${mid}`;
    node.citation = t.source; // wiki or source page documenting this unreleased track
  }
  const graph = [node, ...[...new Set(cs.map((c) => c.person))].map(personNode)];
  if (t.era) graph.push({ "@id": uri.era(t.era), "@type": "mc:Era", name: `${t.era} era`, url: uri.era(t.era) });
  for (const n of albumsOf(t)) graph.push({ "@id": uri.album(n), "@type": "MusicAlbum", name: n, url: uri.album(n) });
  return { "@context": CONTEXT, "@graph": graph };
}

export function personJsonLd(id) {
  const node = personNode(id);
  const p = people.get(id);
  if (p.members?.length) node.member = p.members.map((m) => ref(uri.person(m))); // участники со своей страницей
  const groups = data.people.filter((g) => g.members?.includes(id));
  if (groups.length) node.memberOf = groups.map((g) => ref(uri.person(g.id)));
  const co = collaborators(id);
  if (co.length) node["mc:collaboratedWith"] = co.map(([pid]) => ref(uri.person(pid)));
  return { "@context": CONTEXT, ...node };
}

export function albumJsonLd(a, ts) {
  const owner = data.people.find((p) => p.name === a.owner);
  return {
    "@context": CONTEXT, "@id": uri.album(a.name), "@type": "MusicAlbum", name: a.name, url: uri.album(a.name),
    ...(owner ? { byArtist: ref(uri.person(owner.id)) } : {}),
    ...(a.year ? { datePublished: a.year } : {}),
    numTracks: ts.length,
    track: ts.map((t) => ref(uri.track(t.id))),
  };
}

export function eraJsonLd(e, ts) {
  return { "@context": CONTEXT, "@id": uri.era(e), "@type": "mc:Era", name: `${e} era`, url: uri.era(e),
    // @reverse: «эти треки указывают на эру через mc:era» — та же связь, записанная с другой стороны
    "@reverse": { "mc:era": ts.map((t) => ref(uri.track(t.id))) } };
}

export function websiteJsonLd(description) {
  return {
    "@context": CONTEXT, "@id": BASE, "@type": "WebSite", name: "Charli XCX collaboration map", url: BASE, description,
    about: ["Charli xcx", "A. G. Cook", "SOPHIE"].map((n) => data.people.find((p) => p.name === n))
      .filter(Boolean).map((p) => ref(uri.person(p.id))),
  };
}

// Страницы-списки и служебные страницы: что это за страница и о чём она
export function listJsonLd(pageUri, name, items) {
  return { "@context": CONTEXT, "@id": pageUri, "@type": "CollectionPage", name, url: pageUri, isPartOf: ref(BASE),
    mainEntity: { "@id": `${pageUri}#list`, "@type": "ItemList", name, numberOfItems: items.length, itemListElement: items.map(ref) } };
}
export function webPageJsonLd(pageUri, name, description, about) {
  return { "@context": CONTEXT, "@id": pageUri, "@type": "WebPage", name, description, url: pageUri, isPartOf: ref(BASE),
    ...(about ? { about: ref(about) } : {}) };
}
