# Inference with SPARQL UPDATE rules — the part of RDFS (subclasses, subproperties) and OWL
# (symmetric properties) that our queries need. Domain, range, functional and disjoint axioms are
# not applied here; they are checked with the reasoner in Protégé.
# Run once, after loading the data and the vocabulary.
PREFIX schema: <https://schema.org/>
PREFIX mc:     <https://example.github.io/charli-map/vocab#>
PREFIX prov:   <http://www.w3.org/ns/prov#>
PREFIX rdfs:   <http://www.w3.org/2000/01/rdf-schema#>
PREFIX owl:    <http://www.w3.org/2002/07/owl#>

# 1. Subclasses: if x is a ProducerCredit and ProducerCredit ⊑ Credit ⊑ prov:Attribution,
#    then x is a Credit and a prov:Attribution. The path subClassOf+ follows chains of any length.
INSERT { ?x a ?super } WHERE { ?x a ?c . ?c rdfs:subClassOf+ ?super . FILTER(isIRI(?super)) } ;

# 2. Subproperties: mc:featuredArtist ⊑ schema:contributor, mc:hasCredit ⊑ prov:qualifiedAttribution …
INSERT { ?s ?super ?o } WHERE { ?p rdfs:subPropertyOf+ ?super . ?s ?p ?o } ;

# 3. Symmetric property: A collaboratedWith B ⇒ B collaboratedWith A
INSERT { ?b ?p ?a } WHERE { ?p a owl:SymmetricProperty . ?a ?p ?b }
