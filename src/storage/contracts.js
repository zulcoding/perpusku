/** @typedef {'pemda' | 'school' | 'small'} LibraryProfile */
/** @typedef {{ installed?: boolean, profile?: LibraryProfile, libraryName?: string, appSecret?: string, circulationRevision?: string, [key: string]: unknown }} StoreConfig */
/** @typedef {StoreConfig & { installed: true, profile: LibraryProfile, libraryName: string, appSecret: string }} InstalledConfig */
/** @typedef {{ title: string, author: string, kind: string, publisher?: string|null, year?: number|null, isbn?: string|null, classification?: string|null, copies?: number }} RecordFields */
/** @typedef {RecordFields & { copies: number }} ImportRecordFields */
/** @typedef {{ title: string, author: string, kind: string }} DemoRecord */
/** @typedef {RecordFields & { id: string }} CatalogRecord */
/** @typedef {{ id: string, code: string, name: string, createdAt: string }} Member */
/** @typedef {{ id: string, memberId: string, recordId: string, copyNumber: number, loanedAt: string, dueAt: string, returnedAt: string|null }} Loan */
/** @typedef {{ loanId: string, memberId: string, recordId: string, copyNumber: number, copyVersion: number }} CheckoutInput */
/** @typedef {{ records: CatalogRecord[], members: Member[], loans: Loan[], revision: string|null }} CirculationSnapshot */
/** @typedef {{ username: string, passwordHash: string }} AdminCredentials */
/** @typedef {{ config: StoreConfig, admins: (AdminCredentials & { id: string })[], records: CatalogRecord[] }} LegacyBackup */
/** @typedef {LegacyBackup & { members: Member[], loans: Loan[] }} StoreBackup */

/**
 * First install creates the admin and demo record together; a repeat returns false.
 * Profile changes and restores invalidate the generation used by config writes.
 * A stale generation rejects with STALE; a profile mismatch with PROFILE_LOCKED.
 * @typedef {object} SetupPort
 * @property {() => Promise<StoreConfig>} getConfig Empty before installation.
 * @property {() => Promise<{config: StoreConfig, gen: number}>} getConfigSnapshot Read config and its generation together.
 * @property {(config: InstalledConfig, username: string, passwordHash: string, demo: DemoRecord) => Promise<boolean>} install
 * @property {(username: string) => Promise<AdminCredentials|null>} findAdmin
 * @property {(fields: Partial<StoreConfig>, gen?: number, expectedProfile?: LibraryProfile) => Promise<void>} updateConfigFields
 */

/**
 * Record writes currently use the instance fence, not necessarily the persisted
 * config generation (MySqlStore). The app reads it as `store.generation ?? 0`.
 * @typedef {object} CatalogPort
 * @property {number} [generation] Adapter-local generation, read-only to callers.
 * @property {() => Promise<CatalogRecord[]>} listRecords No ordering guarantee across adapters.
 * @property {(fields: RecordFields, gen?: number) => Promise<CatalogRecord>} addRecord Omitted copies means one copy, whether left absent or stored as 1.
 * @property {(rows: (ImportRecordFields & {_row: number})[], gen?: number) => Promise<{inserted: number, skipped: {row: number, reason: string}[]}>} importRecords
 */

/**
 * Mutations reject stale circulation revisions with STALE, independently of the
 * generation fence. Checkout/checkin each validate and commit as one operation.
 * @typedef {object} CirculationPort
 * @property {() => Promise<CirculationSnapshot>} circulationSnapshot Consistent view; revision is null before install.
 * @property {(input: {code: string, name: string}, revision: string) => Promise<Member>} createMember
 * @property {(input: CheckoutInput, revision: string) => Promise<Loan>} checkout
 * @property {(id: string, revision: string) => Promise<Loan>} checkin
 */

/**
 * Export is the store payload, not the HTTP wrapper. It omits internal fences.
 * Restore validates the payload and replaces data for the same profile, invalidating
 * both the generation and the circulation revision. Legacy payloads omit both arrays.
 * @typedef {object} BackupPort
 * @property {() => Promise<StoreBackup>} exportAll
 * @property {(data: StoreBackup|LegacyBackup, gen?: number) => Promise<void>} importAll
 */

/** @typedef {SetupPort & CatalogPort & CirculationPort & BackupPort} Store */

/** @type {readonly (Exclude<keyof Store, 'generation'>)[]} */
const requiredMethods = [
  'getConfig', 'getConfigSnapshot', 'install', 'findAdmin', 'updateConfigFields',
  'listRecords', 'addRecord', 'importRecords',
  'circulationSnapshot', 'createMember', 'checkout', 'checkin',
  'exportAll', 'importAll'
];

/**
 * Fail fast on a missing or non-callable port method without touching the backend.
 * This checks shape only; the shared storage tests verify behavior.
 * @template T
 * @param {T} store
 * @returns {T & Store}
 */
export function assertStoreContract(store) {
  if (!store || typeof store !== 'object') throw new TypeError('Invalid storage adapter: expected an object');
  const candidate = /** @type {Partial<Store>} */ (store);
  const missing = requiredMethods.filter(method => typeof candidate[method] !== 'function');
  if (missing.length) throw new TypeError(`Invalid storage adapter: missing callable methods: ${missing.join(', ')}`);
  return /** @type {T & Store} */ (store);
}
