# Charli XCX collaboration map

Website: https://wauxi.github.io/charli-map/

Student project for *Data Semantics for Arts* (University of Genoa).
Who worked with Charli XCX, A. G. Cook and SOPHIE — on released and on unreleased tracks —
published as a static website with JSON-LD markup, a vocabulary (T-Box) and SPARQL queries.

## Folders

| folder | what is inside |
|---|---|
| `config.mjs` | the site address (`BASE`), folders and shared names — change `BASE` here if the site moves; `vocab.ttl` and the queries are rewritten to it when the site is built |
| `scripts/fetch/` | step 1: download data from MusicBrainz, Discogs, the two fan wikis and Wikidata |
| `data/raw/` | what step 1 downloaded (one file per source); not in the repository, recreated by `npm run fetch` |
| `data/manual.json` | what was decided by hand: missing credits, leak statuses, duplicates, removed remixes, dates, each with a source or a note |
| `scripts/build-data.mjs` | step 2: merge all sources into `data/graph-data.json` (same person / same song, sources of every credit) |
| `scripts/site/` | step 3: generate the website into `docs/` (one module per kind of page) |
| `templates/`, `assets/` | the graph page, its script and the stylesheets |
| `ontology/vocab.ttl` | our vocabulary `mc:` (classes and properties added to schema.org) |
| `queries/` | SPARQL queries for the competency questions, inference rules and their description |
| `docs/` | the generated website (GitHub Pages can publish this folder as is) |

## Commands

```bash
npm run build      # merge data + generate the site + collect all JSON-LD into docs/data.jsonld
npm run site       # only the site (when the data did not change)
npm run serve      # open http://localhost:8765
npm run tools      # once: install Oxigraph and the SHACL engine into .tools/
npm run queries    # run the SPARQL queries → queries/results.md
npm run validate   # check the JSON-LD and the SHACL shapes → queries/validation.md
npm run all        # build + queries + validate
npm run fetch      # download everything again (slow: MusicBrainz allows 1 request per second)
node scripts/fetch/musicbrainz-aliases.mjs   # other names of MusicBrainz artists (used to merge people)
npm run fetch:wikidata   # after a build: Wikidata links and other names of people
```

`npm run fetch` needs a Discogs token in `~/.discogs-token` (never put it in the project folder).

## Pages

- `track/…`, `person/…`, `album/…`, `era/…` — one page per entity, each with JSON-LD; a track page shows which source confirms each credit
- `graph.html` — interactive graph (`graph.html?focus=<id>` opens it on one node)
- `sparql.html` — the competency questions run in the browser
- `vocab.html` — readable version of `vocab.ttl`, every term has its own anchor (`vocab#ProducerCredit`)
- `data.html` — sources, how often they agree, merged names, known limitations
