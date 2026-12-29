/** @typedef {'pemda' | 'school' | 'small'} LibraryProfile */
/** @typedef {{ installed?: boolean, profile?: LibraryProfile, libraryName?: string, appSecret?: string, circulationRevision?: string, sessionEpoch?: string, [key: string]: unknown }} StoreConfig */
/** @typedef {{ gen: number, sessionEpoch: string|undefined }} SessionFence */
/** @typedef {SessionFence | number} WriteFence */
/** @typedef {StoreConfig & { installed: true, profile: LibraryProfile, libraryName: string, appSecret: string }} InstalledConfig */
/** @typedef {{ title: string, author: string, kind: string, publisher?: string|null, year?: number|null, isbn?: string|null, classification?: string|null, copies?: number, documentUrl?: string|null, shelf?: string, copyStatus?: Record<string,string>, copyCodes?: string[] }} RecordFields */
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
 * Profile changes, restores and session rotations invalidate the generation.
 * Authenticated writes use the generation and epoch from the config that verified
 * the session. The store checks both atomically with the write; trusted callers
 * can pass just a generation. A stale fence rejects with STALE; a profile
 * mismatch rejects with PROFILE_LOCKED.
 * @typedef {object} SetupPort
 * @property {() => Promise<void>} ready Validate/open storage (runs migrations); startup must await this before listening and refuse on error.
 * @property {() => Promise<StoreConfig>} getConfig Empty before installation.
 * @property {() => Promise<{config: StoreConfig, gen: number}>} getConfigSnapshot Read config and its generation together.
 * @property {(config: InstalledConfig, username: string, passwordHash: string, demo: DemoRecord) => Promise<boolean>} install
 * @property {(username: string) => Promise<AdminCredentials|null>} findAdmin
 * @property {(fields: Partial<StoreConfig>, fence?: WriteFence, expectedProfile?: LibraryProfile) => Promise<void>} updateConfigFields
 * @property {(transition: (config: StoreConfig) => {fields?: Partial<StoreConfig>}, fence?: WriteFence, expectedProfile?: LibraryProfile) => Promise<any>} transitionConfig Atomic read-modify-write: transition runs against the current raw config under the store lock/transaction; returned fields merge in the same write. Cannot change profile/sessionEpoch.
 */

/**
 * @typedef {object} CatalogPort
 * @property {() => Promise<CatalogRecord[]>} listRecords No ordering guarantee across adapters.
 * @property {(fields: RecordFields, fence?: WriteFence) => Promise<CatalogRecord>} addRecord Omitted copies means one copy, whether left absent or stored as 1.
 * @property {(id: string, fields: RecordFields, fence?: WriteFence, expectedVersion?: string) => Promise<CatalogRecord|null>} updateRecord Browser edits supply the displayed book version. Both adapters check it against the current book and restore revision inside the write.
 * @property {(groups: (ImportRecordFields & {_row: number, copyCodes: string[]})[], fence?: WriteFence) => Promise<{inserted: number, skipped: number}>} importItems Atomic import of new titles, preserving labeled copies.
 * @property {(rows: (ImportRecordFields & {_row: number})[], fence?: WriteFence) => Promise<{inserted: number, skipped: {row: number, reason: string}[]}>} importRecords Each chunk commits separately under the same fence.
 */

/**
 * Mutations reject stale circulation revisions or write fences with STALE.
 * Checkout/checkin each validate and commit as one operation.
 * @typedef {object} CirculationPort
 * @property {() => Promise<CirculationSnapshot>} circulationSnapshot Consistent view; revision is null before install.
 * @property {(input: {code: string, name: string}, revision: string, fence?: WriteFence) => Promise<Member>} createMember
 * @property {(input: CheckoutInput, revision: string, fence?: WriteFence, receipt?: IdempotencyReceipt) => Promise<Loan|ReceiptOutcome>} checkout
 * @property {(id: string, revision: string, fence?: WriteFence, receipt?: IdempotencyReceipt) => Promise<Loan|ReceiptOutcome>} checkin
 * @typedef {object} IdempotencyReceipt Checked + recorded inside the same
 * transaction as the loan mutation; authorize(config) re-authenticates the
 * caller against locked config so mid-call revocation stops the write.
 * @property {string} id Actor-scoped key hash.
 * @property {string} digest Canonical payload digest; mismatch is 409.
 * @property {string} [kind] Receipt kind for eviction priority.
 * @property {string} at ISO timestamp.
 * @property {(loan: Loan) => object} resultFor Stored replay result.
 * @property {(config: object) => boolean} [authorize]
 * @typedef {object} ReceiptOutcome
 * @property {Loan|null} loan Null on duplicate replay.
 * @property {boolean} duplicate
 * @property {object} result Stored or fresh result projection.
 */

/**
 * Export is the store payload, not the HTTP wrapper. It omits internal fences.
 * Restore validates the payload and replaces data for the same profile, invalidating
 * both the generation and the circulation revision. Legacy payloads omit both arrays.
 * If expectedVersion is set, compare the current backupVersion while holding
 * the write lock and reject changes with STALE. signOut rotates all staff sessions.
 * @typedef {{expectedVersion?: string, signOut?: boolean}} RestoreOptions
 * @typedef {object} BackupPort
 * @property {() => Promise<StoreBackup>} exportAll
 * @property {(data: StoreBackup|LegacyBackup, fence?: WriteFence, options?: RestoreOptions) => Promise<void>} importAll
 */

/** @typedef {SetupPort & CatalogPort & CirculationPort & BackupPort} Store */

/** @type {readonly (keyof Store)[]} */
const requiredMethods = [
  'ready', 'getConfig', 'getConfigSnapshot', 'install', 'findAdmin', 'updateConfigFields', 'transitionConfig',
  'listRecords', 'addRecord', 'updateRecord', 'importRecords', 'importItems',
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
