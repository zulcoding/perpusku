# ADR-0002: Library profiles are presets, not separate products

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Project maintainers

## Context

Municipal/public libraries, schools, and small village or community libraries use overlapping workflows but prefer different terminology, member types, collection emphasis, reporting, and lending defaults. Maintaining separate applications would multiply deployment, migration, testing, and support costs before those differences are proven to require separate domain models.

## Decision

Provide three stable profile identifiers:

- `pemda` — municipal, departmental, or public library
- `school` — school library
- `small` — village, neighborhood, or community library

Treat profiles as presets and presentation context inside one product, schema, installer, authentication system, and backup format. A profile may choose labels, descriptions, suggested categories, member types, report emphasis, and future lending defaults. It must not silently create an incompatible data model.

The installer chooses the initial profile. The top bar and ordinary settings display it as read-only. Ordinary settings saves accept an omitted or matching profile; an explicitly different value returns HTTP 409 and saves nothing.

Only the dedicated admin reset (`POST /pengaturan/reset-jenis`) may change an installed profile. It requires the signed-in admin’s current password, explicit confirmation, and a valid new profile different from the current one. Reset updates only the profile and preserves records, accounts, and all other configuration. Backups retain the profile identifier. Restore accepts only a backup matching the profile currently installed; a mismatch returns HTTP 409 without mutating configuration, accounts, or records.

FileStore serializes these operations in the local process; MySQL locks the current configuration in a transaction and shares the generation across workers. Settings apply field updates to the current configuration, not a request-time copy. Restore and reset advance the configuration generation atomically with the write, so an in-flight settings or reset request based on an older generation is rejected.

## Alternatives considered

### Separate applications or deployments per institution type

This offers maximum specialization, but duplicates most workflows and makes fixes, migrations, and support substantially more expensive.

### No profiles

A single generic interface is simpler internally, but forces every small library to configure concepts it may not understand and misses useful onboarding defaults.

### Separate schemas within one codebase

This allows deeper specialization but makes profile changes unsafe and complicates backup interoperability before there is evidence that such separation is required.

## Consequences

### Positive

- One codebase supports several common Indonesian library contexts.
- Installer choices can improve onboarding without locking users into another product.
- Backups and core tests remain uniform.
- Future profile-specific behavior has an explicit boundary: preset, not fork.

### Negative and risks

- Some profile choices are currently descriptive or demonstrative rather than fully persisted rules.
- A shared model may eventually be insufficient for regulatory reporting differences.
- Profile-specific UI must not imply that demo data is real operational data.

## Verification and follow-up

- Test settings rejection, authenticated reset (including credential and confirmation failures), and both matching and mismatched backup restores.
- Verify that reset retains records and accounts, and that a restore cannot be overwritten by an in-flight settings save.
- Add an ADR before introducing profile-specific schemas or incompatible exports.

## References

- `src/app.js`
- `src/store.js`
- `test/app.test.js`
- `test/mysql-config.test.js`
- `test/regression.test.js`
