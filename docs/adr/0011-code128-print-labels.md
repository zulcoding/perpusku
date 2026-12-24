# ADR-0011: Code 128 print labels and member cards

- **Status:** Accepted
- **Date:** 2026-12-24
- **Deciders:** Rizky, B-bot

## Context

Circulation resolves a member code and a copy code (`<recordId>:<copyNumber>`)
from camera scan (BarcodeDetector), USB scanner, or typing (ADR-0006, PR #29).
Staff had no way to print those codes: no copy labels for books and no member
cards (issue #4). The UI forbids external assets/fonts, and adding a QR
dependency for one print page was not justified yet.

## Decision

- Encode labels as **Code 128 subset B** (printable ASCII) with a small
  dependency-free encoder (`src/code128.js`) rendering inline SVG with
  10-module quiet zones. The camera scanner already accepts `code_128`.
- Staff-only print pages: `GET /cetak/label` (one label per book copy:
  library, title, author, classification, barcode, human-readable code) and
  `GET /cetak/kartu-anggota` (member name + code barcode). Both capped at 600
  items per sheet with an explicit truncation note.
- Print CSS hides staff chrome and keeps each label unbroken across pages.
- Copy codes stay staff-only: print pages require login, and public detail
  URLs keep using the keyed public identifier from PR #29.

## Alternatives considered

### QR codes via an npm dependency

QR scans more forgivingly at angles, but needs a maintained encoder dependency
or ~400 lines of Reed-Solomon code to verify. Code 128 covers both payloads,
is what SLiMS-style labels and cheap USB scanners expect, and the existing
camera path already decodes it. Revisit QR if phone scanning of the long copy
code proves unreliable in the field.

### Shorter copy codes

A short accession number would print denser labels, but changing the copy-code
format touches circulation, storage, and existing scans. Deferred; the label
prints the full code under the bars as fallback for typing.

## Consequences

### Positive

- Staff can label every copy and issue member cards from the browser print
  dialog; no dependency, no external assets, works on Hostinger/Oracle alike.
- Encoder is deterministic and unit-tested (checksum, pattern table shape,
  quiet zones, unsupported-character rejection).

### Negative and risks

- The UUID copy code makes a wide, dense barcode; small label stock may scan
  poorly. Mitigated by full-width SVG and human-readable code; field test on
  Rizky's phone/printer is the acceptance check.
- 600-label cap means very large collections print in filtered batches later;
  no filter UI yet.

## Verification and follow-up

- `test/label-cetak.test.js`: encoder vectors, route auth, label/card content,
  cap note, public pages expose no print links or copy codes.
- Follow-up: phone scan test of a printed label; QR or short accession codes
  only if that fails.

## References

- Issue #4, ADR-0006 (copy-specific scan circulation), PR #29 (camera scan,
  keyed public detail ids), `src/code128.js`, `src/print-ui.js`.
