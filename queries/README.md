# SPARQL queries — description

Data: all JSON-LD markup of the site, collected by `scripts/collect.mjs` into `docs/data.jsonld`
(the crawler starts at `index.html` and follows links, like a search engine robot),
plus the vocabulary `ontology/vocab.ttl`. Unreleased tracks come from two wikis: Charli XCX Wiki and SOPHIE Wiki. Engine: Oxigraph (runs in the browser on `docs/sparql.html`; `sparql.html#cq3-charli-and-sophie.rq` opens a query directly).

Prefixes used in every query:

| prefix | IRI |
|---|---|
| `schema:` | `https://schema.org/` |
| `mc:` | our vocabulary, `<BASE>vocab#` |
| `prov:` | `http://www.w3.org/ns/prov#` |

## 0. `inference.ru` — inference rules (run once, before the queries)

SPARQL UPDATE rules that apply the part of RDFS and OWL our queries need (not a full reasoner):

1. `rdfs:subClassOf` (any depth, via the path `subClassOf+`) — a `mc:ProducerCredit` is also a `mc:Credit` and a `prov:Attribution`; a `mc:LeakedRecording` is also a `mc:UnreleasedRecording` and a `schema:MusicRecording`.
2. `rdfs:subPropertyOf` (any depth) — `mc:remixer`, `mc:featuredArtist` ⇒ `schema:contributor`; `mc:hasCredit` ⇒ `prov:qualifiedAttribution`; `mc:creditedAgent` ⇒ `prov:agent`.
3. `owl:SymmetricProperty` — `A mc:collaboratedWith B` ⇒ `B mc:collaboratedWith A`.

Domain, range, `owl:FunctionalProperty` and `owl:disjointWith` are not applied by these rules; they are to be
checked with a reasoner (HermiT) in Protégé, as a consistency check of the T-Box.

`demo-inference.rq` counts facts that exist only thanks to these rules: `mc:Credit`, `prov:Attribution`,
`prov:agent`, `prov:qualifiedAttribution` and `schema:contributor` are never written in the pages (the same query run before
`inference.ru` returns 0 for each). Facts that the pages already state (for example `mc:UnreleasedRecording`,
or `mc:collaboratedWith`, which every person page lists in full) are not counted: the rules add nothing new there.
The SPARQL page also shows the total before and after: “N from the pages + M inferred”.

## Competency questions

| file | question | how it is answered |
|---|---|---|
| `cq1-track-credits.rq` | Who worked on track X (including remixes) and in what role? | `?t schema:isBasedOn? ?orig` takes the track itself and its remixes; the role is the class of the `mc:Credit` node; `prov:wasDerivedFrom` gives the source of each credit. |
| `cq2-path-to-charli.rq` | Through whom is person X connected to Charli? | `mc:collaboratedWith` (shared track). In our data the maximum distance is 2 (checked with a breadth-first search in `scripts/site/model.mjs`), so two `UNION` branches are enough; intermediaries are sorted by how many tracks they share with Charli. |
| `cq3-charli-and-sophie.rq` | Who worked with both Charli and SOPHIE? | Two `mc:collaboratedWith` patterns on the same person. |
| `cq4-most-with-charli.rq` | Who worked most with Charli? | `COUNT(DISTINCT ?t)` of tracks where both are credited, `GROUP BY` person. |
| `cq5-only-unreleased.rq` | Which people are visible only through unreleased tracks? | Credited on a `mc:UnreleasedRecording`, `MINUS` everybody credited on any other recording. |

To change the example (track name, person name), edit the string literal in the query.

## Results

The current results (row counts, first rows, timing) are in [`results.md`](results.md). It is generated, not typed:

```bash
npm run queries
```

runs every query with Oxigraph 0.5.14 (the same engine as `sparql.html`) on `docs/data.jsonld` + `docs/vocab.ttl`
after `inference.ru`. Cross-check: the CQ5 count equals the number of people “visible only through unreleased
tracks” that `scripts/build-data.mjs` counts in the merged data (another program, but the same merged data).

Notes:

- CQ1 needs the vocabulary: the role is found through `rdfs:subClassOf mc:Credit`. It groups by the track IRI,
  because different recordings can have the same title (“Grins” is on a 2012 mixtape and on True Romance).
- CQ2–CQ5 give the same result with and without inference (the pages state the facts they use);
  the effect of inference is shown by `demo-inference.rq`.
- SPARQL cannot return a whole path of unknown length, so CQ2 fixes the length (at most 2 in our data:
  checked with a breadth-first search, every connected person is 1 or 2 steps from Charli).
- CQ5 counts all roles (also mixing and engineering); the graph page shows 5 main roles.
- The data was downloaded on 17.12.2026 and partly refreshed on 21.12.2026 (MusicBrainz, released songs of both wikis); `npm run build` rebuilds everything from `data/raw/` without network.
