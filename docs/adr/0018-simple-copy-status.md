# ADR-0018: Simple per-copy status + shelf (target: simple perpus)

Rizky direction 2026-12-26: target is a simple library (desa/komunitas/
sekolah kecil), not full SLiMS parity. Instead of an item-management
module, a record carries `shelf` (free text, e.g. "Rak A1") and
`copyStatus` map copyNumber -> rusak|hilang|referensi. Absent = lendable.
Non-lendable copies stay in the catalog, are excluded from availability,
and checkoutCopy rejects them for browser and MCP alike. Staff edit via
/katalog/:publicId/edit; copies cannot shrink below an actively loaned
copy; status of an actively loaned copy cannot change. MariaDB migration
v2 adds shelf + copy_status JSON columns; FileStore rides the record.
