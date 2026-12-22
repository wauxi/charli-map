# Charli XCX collaboration map

An interactive map of who worked with Charli XCX, A. G. Cook and SOPHIE, on released and unreleased tracks.

**[Open the map](https://wauxi.github.io/charli-map/graph.html)** · [Website](https://wauxi.github.io/charli-map/)

![The collaboration graph: people and tracks connected by credits](screenshots/graph.png)

## What you can find out

- Who worked on a track, in what role, and which source says so
- How a person is connected to Charli, and through whom
- How the circle of collaborators changed over the years: the graph has a timeline
- What stayed unreleased, and which of those tracks leaked

For example, A. G. Cook shares 136 tracks with Charli in this data, and 86 people and groups worked with both Charli and SOPHIE.

## What is inside

789 tracks, 744 people and groups, and 4,933 credits collected from MusicBrainz, Discogs and two fan wikis. Every credit keeps its source. Conflicts, duplicates and missing facts were resolved by hand in [`data/manual.json`](data/manual.json), and the [Data & quality](https://wauxi.github.io/charli-map/data.html) page describes the known limitations.

Student project for *Data Semantics for Arts*, University of Genoa. The data is also published in a machine-readable form (JSON-LD) with its own vocabulary and SPARQL queries.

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
