# ADR-0003: Use SLiMS and INLISLite as domain references, not runtime dependencies

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Project maintainers

## Context

SLiMS and INLISLite are established Indonesian library systems and useful references for vocabulary, bibliographic fields, catalog workflows, classification, member services, reporting expectations, and import/export interoperability. PustakaKu is intentionally a smaller Hostinger-first application with its own user experience and portability constraints.

Directly embedding, forking, or cloning either system would import architecture, deployment, upgrade, licensing, and user-interface commitments that have not been selected for this project. Ignoring their domain conventions would also make migration and staff adoption unnecessarily difficult.

## Decision

Adopt SLiMS and INLISLite as domain and interoperability references. We may adopt familiar Indonesian terminology, common bibliographic concepts, classification conventions, and documented exchange fields when they fit PustakaKu's scope.

Reject using either product as a runtime dependency, database schema to copy wholesale, UI to clone, or source code to vendor. Do not claim file-format compatibility without fixtures and automated tests. Any future importer must identify its source format and transformation explicitly; generic CSV/JSON import remains a PustakaKu format unless documented otherwise.

## Alternatives considered

### Fork SLiMS

A fork would start with mature library functionality, but would replace the chosen lightweight Hono architecture and impose a much larger maintenance surface.

### Integrate directly with INLISLite internals

This could help specific institutions, but creates coupling to installation-specific APIs or schemas and is not necessary for the current standalone scope.

### Ignore both systems

This preserves complete design freedom, but discards valuable Indonesian library-domain experience and makes future migration harder.

## Consequences

### Positive

- PustakaKu can use familiar concepts without inheriting another product's architecture.
- Future migration work has clear reference systems.
- Compatibility claims remain evidence-based.

### Negative and risks

- Reference behavior must be researched rather than assumed.
- Users may expect complete SLiMS/INLISLite parity from familiar terminology.
- Dedicated migration tools will require mappings, fixtures, and separate decisions.

## Verification and follow-up

- Label the current CSV/JSON schema as PustakaKu's administrative import format.
- Add fixtures and documentation before advertising SLiMS or INLISLite compatibility.
- Record direct API integration, schema migration, or format parity in a new ADR.

## References

- `src/book-import.js`
- `README.md`
