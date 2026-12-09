import {
  createEmptyDatabase,
  type DatabaseSchema,
  type PendingPaymentOrder,
  type PlatformSettings,
  type StoredAgentDevice,
  type StoredAgentPairingCode,
  type StoredShopAccount,
} from './database-schema.ts';
import type {
  EntityChange,
  JobClaim,
  JobClaimResult,
  PairingCompletion,
  PrintXpressRepository,
  RepositoryCollection,
  RepositoryEntity,
  TokenRotation,
  TrialRegistration,
} from './repository.ts';
import type { ExpectedPasswordCredential } from './password-security.ts';
import type { PrintJob, SubscriptionTransaction } from './src/types/print.ts';

export interface D1ResultBinding<T = Record<string, unknown>> {
  success: boolean;
  results: T[];
  meta: {
    changes: number;
  };
  error?: string;
}

export interface D1PreparedStatementBinding {
  bind(...values: unknown[]): D1PreparedStatementBinding;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1ResultBinding<T>>;
  run<T = Record<string, unknown>>(): Promise<D1ResultBinding<T>>;
}

export interface D1DatabaseBinding {
  prepare(query: string): D1PreparedStatementBinding;
  batch<T = Record<string, unknown>>(
    statements: D1PreparedStatementBinding[]
  ): Promise<D1ResultBinding<T>[]>;
}

type JsonRecord = Record<string, unknown>;

const PLATFORM_SETTING_KEYS = [
  'planPaymentUpiId',
  'planPaymentQrDataUrl',
  'planPaymentQrFileName',
  'planPaymentQrObjectKey',
  'planPaymentQrContentType',
  'planPaymentQrSha256',
  'planPaymentQrSizeBytes',
  'pendingR2CleanupKeys',
  'adminEmail',
  'testClockOffsetMs',
] as const;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new Error(`D1 repository entity is missing required string field "${field}".`);
  }
  return value;
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function toJson(value: unknown): string {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) {
    throw new Error('D1 repository cannot serialize an undefined entity.');
  }
  return serialized;
}

function toJsonBinding(value: unknown): string {
  return toJson(value);
}

function parseJson<T>(value: unknown, table: string): T {
  if (typeof value !== 'string') {
    throw new Error(`D1 table "${table}" returned a non-string data_json value.`);
  }
  try {
    return JSON.parse(value) as T;
  } catch (error) {
    throw new Error(`D1 table "${table}" contains invalid JSON.`, { cause: error });
  }
}

function collectionKey(collection: RepositoryCollection, value: RepositoryEntity): string {
  if (typeof value === 'string') return value;
  switch (collection) {
    case 'shops':
      return (value as StoredShopAccount).id;
    case 'jobs':
      return (value as PrintJob).id;
    case 'transactions':
      return (value as SubscriptionTransaction).transactionId;
    case 'pendingOrders':
      return (value as PendingPaymentOrder).orderId;
    case 'agentPairingCodes':
      return (value as StoredAgentPairingCode).code;
    case 'agentDevices':
      return (value as StoredAgentDevice).deviceId;
    case 'usedTrialEmails':
    case 'processedTransactionIds':
      return String(value);
  }
}

function entityRecord(value: RepositoryEntity | PlatformSettings | undefined): JsonRecord {
  if (!isRecord(value)) {
    throw new Error('D1 repository entity changes require an object value.');
  }
  return value;
}

function encodePosition(position: number | undefined, table: string): string {
  return position === undefined
    ? `(SELECT COALESCE(MAX(position) + 1, 0) FROM ${table})`
    : '?';
}

function positionBindings(position: number | undefined): unknown[] {
  return position === undefined ? [] : [position];
}

function changed(result: D1ResultBinding): boolean {
  return result.meta.changes > 0;
}

export class D1PrintXpressRepository implements PrintXpressRepository {
  private initialized = false;

  constructor(private readonly database: D1DatabaseBinding) {}

  async initialize(): Promise<DatabaseSchema> {
    if (this.initialized) {
      throw new Error('PrintXpress D1 repository has already been initialized.');
    }

    const defaults = createEmptyDatabase();
    await this.run(
      `INSERT OR IGNORE INTO platform_settings (singleton_key, data_json)
       VALUES ('singleton', ?)`,
      toJson(defaults.platformSettings)
    );
    this.initialized = true;
    try {
      return await this.readDatabase();
    } catch (error) {
      this.initialized = false;
      throw error;
    }
  }

  async commitEntityChanges(changes: EntityChange[]): Promise<void> {
    this.requireInitialized();
    if (changes.length === 0) return;

    const currentSettings = changes.some(
      (change) =>
        change.collection === 'platformSettings' &&
        change.value !== undefined &&
        entityRecord(change.value).adminPassword !== undefined
    )
      ? await this.getPlatformSettings()
      : null;
    const statements: D1PreparedStatementBinding[] = [];

    for (const change of changes) {
      if (change.collection === 'platformSettings') {
        if (change.value === undefined) continue;
        const settings = change.value as PlatformSettings;
        if (
          settings.adminPassword !== undefined &&
          settings.adminPassword !== currentSettings?.adminPassword
        ) {
          throw new Error('New platform settings must not contain a plaintext admin password.');
        }
        statements.push(
          this.database
            .prepare(
              `INSERT INTO platform_settings (singleton_key, data_json)
               VALUES ('singleton', ?)
               ON CONFLICT(singleton_key) DO UPDATE SET data_json = excluded.data_json`
            )
            .bind(toJson(settings))
        );
        continue;
      }

      if (change.value === undefined) {
        statements.push(this.deleteStatement(change.collection, change.key));
        continue;
      }

      if (
        change.collection === 'usedTrialEmails' ||
        change.collection === 'processedTransactionIds'
      ) {
        if (typeof change.value !== 'string' || change.value !== change.key) {
          throw new Error(`D1 entity key mismatch for ${change.collection}.`);
        }
        statements.push(
          this.upsertStringStatement(
            change.collection === 'usedTrialEmails'
              ? 'used_trial_emails'
              : 'processed_transaction_ids',
            change.collection === 'usedTrialEmails' ? 'email' : 'transaction_id',
            change.value,
            change.position
          )
        );
        continue;
      }

      const value = entityRecord(change.value);
      if (collectionKey(change.collection, change.value as RepositoryEntity) !== change.key) {
        throw new Error(
          `D1 entity key mismatch for ${change.collection}: change key does not match entity key.`
        );
      }

      if (change.collection === 'shops') {
        const shop = change.value as StoredShopAccount;
        const existing = await this.getShopById(change.key);
        if (
          (!existing && (!shop.passwordHash || shop.password !== undefined)) ||
          (existing &&
            shop.password !== undefined &&
            shop.password !== existing.password)
        ) {
          throw new Error('New shop records must contain a password hash and no plaintext password.');
        }
      }

      statements.push(this.upsertStatement(change, value));
    }

    if (statements.length > 0) await this.batch(statements);
  }

  async getPlatformSettings(): Promise<PlatformSettings> {
    this.requireInitialized();
    const row = await this.database
      .prepare(
        `SELECT data_json FROM platform_settings
         WHERE singleton_key = 'singleton'`
      )
      .first<{ data_json: string }>();
    if (!row) throw new Error('D1 platform settings singleton is missing.');
    return parseJson<PlatformSettings>(row.data_json, 'platform_settings');
  }

  async updatePlatformSettings(settings: PlatformSettings): Promise<void> {
    await this.commitEntityChanges([
      { collection: 'platformSettings', key: 'singleton', value: settings },
    ]);
  }

  async setAdminPasswordHash(
    expected: ExpectedPasswordCredential,
    passwordHash: string,
    settings: Partial<Omit<PlatformSettings, 'adminPassword' | 'adminPasswordHash'>> = {}
  ): Promise<boolean> {
    this.requireInitialized();
    const entries = Object.entries(settings).filter(
      ([key, value]) =>
        PLATFORM_SETTING_KEYS.includes(key as (typeof PLATFORM_SETTING_KEYS)[number]) &&
        value !== undefined
    );
    const setExpressions = [
      "'$.adminPasswordHash', json(?)",
      ...entries.flatMap(([key]) => [`'$.${key}', json(?)`]),
    ];
    const values: unknown[] = [
      toJsonBinding(passwordHash),
      ...entries.map(([, value]) => toJsonBinding(value)),
      expected.hash,
      expected.legacyPassword,
    ];
    const result = await this.run(
      `UPDATE platform_settings
       SET data_json = json_remove(
         json_set(data_json, ${setExpressions.join(', ')}),
         '$.adminPassword'
       )
       WHERE singleton_key = 'singleton'
         AND json_extract(data_json, '$.adminPasswordHash') IS ?
         AND json_extract(data_json, '$.adminPassword') IS ?`,
      ...values
    );
    return changed(result);
  }

  async listShops(): Promise<StoredShopAccount[]> {
    return this.listJsonCollection('shops', 'id');
  }

  async getShopById(id: string): Promise<StoredShopAccount | null> {
    return this.getJsonEntity('shops', 'id', id);
  }

  async getShopByEmail(email: string): Promise<StoredShopAccount | null> {
    this.requireInitialized();
    const row = await this.database
      .prepare(
        `SELECT data_json FROM shops
         WHERE lower(email) = lower(?)
         ORDER BY position, rowid
         LIMIT 1`
      )
      .bind(email)
      .first<{ data_json: string }>();
    return row ? parseJson<StoredShopAccount>(row.data_json, 'shops') : null;
  }

  async upsertShop(shop: StoredShopAccount): Promise<void> {
    if (!shop.passwordHash || shop.password !== undefined) {
      throw new Error('New shop records must contain a password hash and no plaintext password.');
    }
    await this.commitEntityChanges([{ collection: 'shops', key: shop.id, value: shop }]);
  }

  async setShopPasswordHash(
    id: string,
    expected: ExpectedPasswordCredential,
    passwordHash: string
  ): Promise<boolean> {
    this.requireInitialized();
    const result = await this.run(
      `UPDATE shops
       SET data_json = json_remove(
         json_set(data_json, '$.passwordHash', json(?)),
         '$.password'
       )
       WHERE id = ?
         AND json_extract(data_json, '$.passwordHash') IS ?
         AND json_extract(data_json, '$.password') IS ?`,
      toJsonBinding(passwordHash),
      id,
      expected.hash,
      expected.legacyPassword
    );
    return changed(result);
  }

  async registerTrialShop(input: TrialRegistration): Promise<boolean> {
    this.requireInitialized();
    if (!input.shop.passwordHash || input.shop.password !== undefined) {
      throw new Error('New shop records must contain a password hash and no plaintext password.');
    }
    const email = input.email.trim().toLowerCase();
    if (await this.hasUsedTrialEmail(email)) return false;
    const existingShop = await this.getShopByEmail(email);
    if (existingShop && existingShop.id !== input.shop.id) {
      throw new Error(
        'Cannot register a trial for an email already associated with a different shop id.'
      );
    }

    const statements: D1PreparedStatementBinding[] = [
      this.database
        .prepare(
          `INSERT INTO used_trial_emails (email, position)
           SELECT ?, (SELECT COALESCE(MAX(position) + 1, 0) FROM used_trial_emails)
           WHERE NOT EXISTS (
             SELECT 1 FROM used_trial_emails WHERE lower(email) = lower(?)
           )
           ON CONFLICT(email) DO NOTHING`
        )
        .bind(email, email),
      this.database
        .prepare(
          `INSERT INTO shops (id, email, position, data_json)
           SELECT ?, ?, COALESCE(
             (SELECT position FROM shops WHERE lower(email) = lower(?)),
             (SELECT COALESCE(MIN(position), 0) - 1 FROM shops)
           ), ?
           WHERE changes() = 1
           ON CONFLICT(id) DO UPDATE SET
             email = excluded.email,
             data_json = excluded.data_json`
        )
        .bind(input.shop.id, input.shop.email, email, toJson(input.shop)),
    ];

    if (input.transaction) {
      statements.push(this.insertTrialTransactionStatement(input.transaction));
    }

    const results = await this.batch(statements);
    return changed(results[0]);
  }

  async deleteShopAndRelatedData(id: string): Promise<void> {
    this.requireInitialized();
    await this.batch([
      this.database
        .prepare(
          `DELETE FROM agent_pairing_codes
           WHERE lower(shop_email) = (
             SELECT lower(email) FROM shops WHERE id = ?
           )`
        )
        .bind(id),
      this.database
        .prepare(
          `DELETE FROM agent_devices
           WHERE lower(shop_email) = (
             SELECT lower(email) FROM shops WHERE id = ?
           )`
        )
        .bind(id),
      this.database.prepare('DELETE FROM shops WHERE id = ?').bind(id),
    ]);
  }

  async listJobs(): Promise<PrintJob[]> {
    return this.listJsonCollection('jobs', 'id');
  }

  async getJobById(id: string): Promise<PrintJob | null> {
    return this.getJsonEntity('jobs', 'id', id);
  }

  async upsertJob(job: PrintJob): Promise<void> {
    await this.commitEntityChanges([{ collection: 'jobs', key: job.id, value: job }]);
  }

  async deleteJob(id: string): Promise<void> {
    this.requireInitialized();
    const [job, settings] = await Promise.all([
      this.getJobById(id),
      this.getPlatformSettings(),
    ]);
    if (!job) return;
    const cleanupKeys = new Set(settings.pendingR2CleanupKeys || []);
    if (job.fileStorageKey) cleanupKeys.add(job.fileStorageKey);
    for (const key of job.fileStorageCleanupKeys || []) cleanupKeys.add(key);
    const updatedSettings = {
      ...settings,
      pendingR2CleanupKeys: [...cleanupKeys],
    };
    await this.batch([
      this.database
        .prepare(
          `UPDATE platform_settings SET data_json = ?
           WHERE singleton_key = 'singleton'`
        )
        .bind(toJson(updatedSettings)),
      this.database.prepare('DELETE FROM jobs WHERE id = ?').bind(id),
    ]);
  }

  async listPendingR2CleanupKeys(): Promise<string[]> {
    const settings = await this.getPlatformSettings();
    return Array.isArray(settings.pendingR2CleanupKeys)
      ? [...settings.pendingR2CleanupKeys]
      : [];
  }

  async queuePendingR2CleanupKey(key: string): Promise<void> {
    this.requireInitialized();
    await this.run(
      `UPDATE platform_settings
       SET data_json = json_set(
         data_json,
         '$.pendingR2CleanupKeys',
         json(
           CASE
             WHEN EXISTS (
               SELECT 1
               FROM json_each(
                 COALESCE(
                   json_extract(platform_settings.data_json, '$.pendingR2CleanupKeys'),
                   '[]'
                 )
               )
               WHERE value = ?
             )
             THEN COALESCE(
               json_extract(platform_settings.data_json, '$.pendingR2CleanupKeys'),
               '[]'
             )
             ELSE json_insert(
               COALESCE(
                 json_extract(platform_settings.data_json, '$.pendingR2CleanupKeys'),
                 '[]'
               ),
               '$[#]',
               ?
             )
           END
         )
       )
       WHERE singleton_key = 'singleton'`,
      key,
      key
    );
  }

  async removePendingR2CleanupKey(key: string): Promise<void> {
    this.requireInitialized();
    await this.run(
      `UPDATE platform_settings
       SET data_json = json_set(
         data_json,
         '$.pendingR2CleanupKeys',
         json(COALESCE(
           (
             SELECT json_group_array(value)
             FROM json_each(
               COALESCE(
                 json_extract(platform_settings.data_json, '$.pendingR2CleanupKeys'),
                 '[]'
               )
             )
             WHERE value <> ?
           ),
           '[]'
         ))
       )
       WHERE singleton_key = 'singleton'`,
      key
    );
  }

  async claimAgentJob(input: JobClaim): Promise<JobClaimResult> {
    this.requireInitialized();
    const update = await this.database
      .prepare(
        `UPDATE jobs
         SET claimed_by_device_id = ?,
             claimed_at = ?,
             agent_state = 'DOWNLOADING',
             data_json = json_set(
               data_json,
               '$.claimedByDeviceId', json(?),
               '$.claimedAt', json(?),
               '$.agentState', json(?),
               '$.fileSha256', json(?),
               '$.agentUpdatedAt', json(?)
             )
         WHERE id = ?
           AND status NOT IN ('cancelled', 'completed')
           AND (
             COALESCE(json_extract(data_json, '$.heldForSpecialPaper'), 0) = 0
             OR json_extract(data_json, '$.releasedByAdmin') = 1
           )
           AND (
             (
               json_extract(data_json, '$.payment.status') = 'paid'
               AND (
                 json_extract(data_json, '$.payment.verifiedByServer') = 1
                 OR json_extract(data_json, '$.payment.webhookSignatureVerified') = 1
                 OR json_extract(data_json, '$.releasedByAdmin') = 1
                 OR NULLIF(json_extract(data_json, '$.payment.paidAt'), '') IS NOT NULL
               )
             )
             OR json_extract(data_json, '$.releasedByAdmin') = 1
           )
           AND COALESCE(NULLIF(agent_state, ''), 'READY') = 'READY'
           AND NOT (
             COALESCE(claimed_by_device_id, '') <> ''
             AND claimed_by_device_id <> ?
             AND COALESCE(agent_state, '') <> ''
             AND agent_state <> 'READY'
           )
           AND NOT (
             COALESCE(claimed_by_device_id, '') <> ''
             AND claimed_by_device_id <> ?
             AND COALESCE(claimed_at, '') <> ''
           )
         RETURNING data_json`
      )
      .bind(
        input.deviceId,
        input.claimedAt,
        toJsonBinding(input.deviceId),
        toJsonBinding(input.claimedAt),
        toJsonBinding('DOWNLOADING'),
        toJsonBinding(input.fileSha256),
        toJsonBinding(input.claimedAt),
        input.jobId,
        input.deviceId,
        input.deviceId
      )
      .all<{ data_json: string }>();
    if (update.results.length > 0) {
      const row = update.results[0];
      if (!row) throw new Error('D1 job claim succeeded without returning the updated job.');
      return { claimed: true, job: parseJson<PrintJob>(row.data_json, 'jobs') };
    }

    const job = await this.getJobById(input.jobId);
    if (!job) return { claimed: false, reason: 'not_found' };
    if (
      job.claimedByDeviceId &&
      job.claimedByDeviceId !== input.deviceId &&
      job.agentState &&
      job.agentState !== 'READY'
    ) {
      return {
        claimed: false,
        reason: 'conflict',
        conflictType: 'claimed',
        claimedByDeviceId: job.claimedByDeviceId,
      };
    }
    if (
      job.claimedByDeviceId &&
      job.claimedByDeviceId !== input.deviceId &&
      job.claimedAt
    ) {
      return {
        claimed: false,
        reason: 'conflict',
        conflictType: 'locked',
        claimedByDeviceId: job.claimedByDeviceId,
      };
    }
    return {
      claimed: false,
      reason: 'ineligible',
      agentState: job.agentState,
      status: job.status,
    };
  }

  async listTransactions(): Promise<SubscriptionTransaction[]> {
    return this.listJsonCollection('transactions', 'transaction_id');
  }

  async addTransaction(transaction: SubscriptionTransaction): Promise<void> {
    await this.commitEntityChanges([
      { collection: 'transactions', key: transaction.transactionId, value: transaction },
    ]);
  }

  async listUsedTrialEmails(): Promise<string[]> {
    this.requireInitialized();
    const result = await this.database
      .prepare('SELECT email FROM used_trial_emails ORDER BY position, rowid')
      .all<{ email: string }>();
    return result.results.map((row) => row.email);
  }

  async hasUsedTrialEmail(email: string): Promise<boolean> {
    this.requireInitialized();
    const row = await this.database
      .prepare(
        'SELECT 1 AS found FROM used_trial_emails WHERE lower(email) = lower(?) LIMIT 1'
      )
      .bind(email)
      .first<{ found: number }>();
    return row !== null;
  }

  async addUsedTrialEmail(email: string): Promise<void> {
    this.requireInitialized();
    await this.run(
      `INSERT INTO used_trial_emails (email, position)
       SELECT lower(?), (SELECT COALESCE(MAX(position) + 1, 0) FROM used_trial_emails)
       WHERE NOT EXISTS (
         SELECT 1 FROM used_trial_emails WHERE lower(email) = lower(?)
       )
       ON CONFLICT(email) DO NOTHING`,
      email,
      email
    );
  }

  async getPendingOrder(orderId: string): Promise<PendingPaymentOrder | null> {
    return this.getJsonEntity('pending_orders', 'order_id', orderId);
  }

  async upsertPendingOrder(order: PendingPaymentOrder): Promise<void> {
    await this.commitEntityChanges([
      { collection: 'pendingOrders', key: order.orderId, value: order },
    ]);
  }

  async consumePendingOrder(orderId: string): Promise<boolean> {
    this.requireInitialized();
    const result = await this.run(
      `UPDATE pending_orders
       SET consumed = 1,
           data_json = json_set(data_json, '$.consumed', json('true'))
       WHERE order_id = ? AND consumed = 0`,
      orderId
    );
    return changed(result);
  }

  async hasProcessedTransactionId(id: string): Promise<boolean> {
    this.requireInitialized();
    const row = await this.database
      .prepare(
        `SELECT 1 AS found FROM processed_transaction_ids
         WHERE transaction_id = ? LIMIT 1`
      )
      .bind(id)
      .first<{ found: number }>();
    return row !== null;
  }

  async addProcessedTransactionId(id: string): Promise<boolean> {
    this.requireInitialized();
    const result = await this.run(
      `INSERT INTO processed_transaction_ids (transaction_id, position)
       VALUES (?, (SELECT COALESCE(MAX(position) + 1, 0) FROM processed_transaction_ids))
       ON CONFLICT(transaction_id) DO NOTHING`,
      id
    );
    return changed(result);
  }

  async listPairingCodes(): Promise<StoredAgentPairingCode[]> {
    return this.listJsonCollection('agent_pairing_codes', 'code');
  }

  async getPairingCode(code: string): Promise<StoredAgentPairingCode | null> {
    return this.getJsonEntity('agent_pairing_codes', 'code', code);
  }

  async upsertPairingCode(code: StoredAgentPairingCode): Promise<void> {
    await this.commitEntityChanges([
      { collection: 'agentPairingCodes', key: code.code, value: code },
    ]);
  }

  async refreshPairingCodeIfPending(
    code: StoredAgentPairingCode,
    now: string
  ): Promise<boolean> {
    this.requireInitialized();
    if (code.consumed) return false;
    const result = await this.run(
      `UPDATE agent_pairing_codes
       SET shop_id = ?,
           shop_email = ?,
           expires_at = ?,
           data_json = ?
       WHERE code = ?
         AND consumed = 0
         AND julianday(expires_at) > julianday(?)`,
      optionalString(code.shopId),
      optionalString(code.shopEmail),
      requiredString(code.expiresAt, 'expiresAt'),
      toJson(code),
      requiredString(code.code, 'code'),
      now
    );
    return changed(result);
  }

  async createPairingCodeIfAvailable(
    code: StoredAgentPairingCode,
    now: string
  ): Promise<boolean> {
    this.requireInitialized();
    if (code.consumed) return false;
    const result = await this.run(
      `INSERT INTO agent_pairing_codes (
         code, shop_id, shop_email, expires_at, consumed, position, data_json
       )
       VALUES (
         ?, ?, ?, ?, 0,
         (SELECT COALESCE(MIN(position), 0) - 1 FROM agent_pairing_codes),
         ?
       )
       ON CONFLICT(code) DO UPDATE SET
         shop_id = excluded.shop_id,
         shop_email = excluded.shop_email,
         expires_at = excluded.expires_at,
         consumed = 0,
         position = (SELECT COALESCE(MIN(position), 0) - 1 FROM agent_pairing_codes),
         data_json = excluded.data_json
       WHERE agent_pairing_codes.consumed = 1
          OR julianday(agent_pairing_codes.expires_at) <= julianday(?)`,
      requiredString(code.code, 'code'),
      optionalString(code.shopId),
      optionalString(code.shopEmail),
      requiredString(code.expiresAt, 'expiresAt'),
      toJson(code),
      now
    );
    return changed(result);
  }

  async completeAgentPairing(input: PairingCompletion): Promise<boolean> {
    this.requireInitialized();
    if (
      input.pairingCode.code !== input.code ||
      !input.pairingCode.consumed ||
      input.device.shopId !== input.updatedShop.id
    ) {
      return false;
    }

    const statements: D1PreparedStatementBinding[] = [
      this.database
        .prepare(
          `UPDATE agent_pairing_codes
           SET shop_id = ?,
               shop_email = ?,
               expires_at = ?,
               consumed = 1,
               data_json = ?
           WHERE code = ?
             AND consumed = 0
             AND julianday(expires_at) >= julianday(?)
             AND EXISTS (SELECT 1 FROM shops WHERE id = ?)`
        )
        .bind(
          optionalString(input.pairingCode.shopId),
          optionalString(input.pairingCode.shopEmail),
          requiredString(input.pairingCode.expiresAt, 'expiresAt'),
          toJson(input.pairingCode),
          input.code,
          input.now,
          input.updatedShop.id
        ),
      this.database
        .prepare(
          `UPDATE shops
           SET email = ?, data_json = ?
           WHERE id = ? AND changes() = 1`
        )
        .bind(input.updatedShop.email, toJson(input.updatedShop), input.updatedShop.id),
      this.insertPairedDeviceStatement(input.device),
    ];

    const revokedDeviceIds = [...new Set(input.revokedDeviceIds)].filter(
      (deviceId) => deviceId !== input.device.deviceId
    );
    if (revokedDeviceIds.length > 0) {
      const placeholders = revokedDeviceIds.map(() => '?').join(', ');
      statements.push(
        this.database
          .prepare(
            `UPDATE agent_devices
             SET revoked = 1,
                 data_json = json_set(
                   data_json,
                   '$.revoked', json('true'),
                   '$.status', json('"offline"')
                 )
             WHERE device_id IN (${placeholders})
               AND changes() = 1`
          )
          .bind(...revokedDeviceIds)
      );
    }

    const results = await this.batch(statements);
    return changed(results[0]);
  }

  async consumePairingCredentialDelivery(
    code: string
  ): Promise<StoredAgentPairingCode['pendingDelivery'] | null> {
    this.requireInitialized();
    const results = await this.batch<{ delivery: unknown }>([
      this.database
        .prepare(
          `SELECT json_extract(data_json, '$.pendingDelivery') AS delivery
           FROM agent_pairing_codes
           WHERE code = ?
             AND consumed = 1
             AND json_type(data_json, '$.pendingDelivery') = 'object'`
        )
        .bind(code),
      this.database
        .prepare(
          `UPDATE agent_pairing_codes
           SET data_json = json_remove(data_json, '$.pendingDelivery')
           WHERE code = ?
             AND consumed = 1
             AND json_type(data_json, '$.pendingDelivery') = 'object'`
        )
        .bind(code),
    ]);
    if (!changed(results[1])) return null;
    const delivery = results[0].results[0]?.delivery;
    if (typeof delivery === 'string') {
      return parseJson<NonNullable<StoredAgentPairingCode['pendingDelivery']>>(
        delivery,
        'agent_pairing_codes.pendingDelivery'
      );
    }
    return isRecord(delivery)
      ? (delivery as StoredAgentPairingCode['pendingDelivery'])
      : null;
  }

  async listAgentDevices(): Promise<StoredAgentDevice[]> {
    return this.listJsonCollection('agent_devices', 'device_id');
  }

  async getAgentDevice(deviceId: string): Promise<StoredAgentDevice | null> {
    return this.getJsonEntity('agent_devices', 'device_id', deviceId);
  }

  async upsertAgentDevice(device: StoredAgentDevice): Promise<void> {
    await this.commitEntityChanges([
      { collection: 'agentDevices', key: device.deviceId, value: device },
    ]);
  }

  async rotateAgentCredentials(input: TokenRotation): Promise<boolean> {
    this.requireInitialized();
    const result = await this.run(
      `UPDATE agent_devices
       SET data_json = json_set(
             data_json,
             '$.accessTokenHash', json(?),
             '$.refreshTokenHash', json(?),
             '$.accessTokenExpiresAt', json(?),
             '$.maskedKey', json(?),
             '$.previousAccessTokenHashes', json(?),
             '$.lastSeenAt', json(?)
           )
       WHERE device_id = ?
         AND json_extract(data_json, '$.accessTokenHash') = ?
         AND json_extract(data_json, '$.refreshTokenHash') = ?`,
      toJsonBinding(input.accessTokenHash),
      toJsonBinding(input.refreshTokenHash),
      toJsonBinding(input.accessTokenExpiresAt),
      toJsonBinding(input.maskedKey),
      toJsonBinding(input.previousAccessTokenHashes),
      toJsonBinding(input.rotatedAt),
      input.deviceId,
      input.expectedAccessTokenHash,
      input.expectedRefreshTokenHash
    );
    return changed(result);
  }

  async resetOperationalData(): Promise<void> {
    this.requireInitialized();
    const [jobs, settings] = await Promise.all([
      this.listJobs(),
      this.getPlatformSettings(),
    ]);
    const cleanupKeys = new Set(settings.pendingR2CleanupKeys || []);
    for (const job of jobs) {
      if (job.fileStorageKey) cleanupKeys.add(job.fileStorageKey);
      for (const key of job.fileStorageCleanupKeys || []) cleanupKeys.add(key);
    }
    await this.batch([
      this.database.prepare('DELETE FROM agent_pairing_codes'),
      this.database.prepare('DELETE FROM agent_devices'),
      this.database.prepare('DELETE FROM jobs'),
      this.database.prepare('DELETE FROM pending_orders'),
      this.database.prepare('DELETE FROM processed_transaction_ids'),
      this.database.prepare('DELETE FROM transactions'),
      this.database.prepare('DELETE FROM used_trial_emails'),
      this.database.prepare('DELETE FROM shops'),
      this.database
        .prepare(
          `UPDATE platform_settings
           SET data_json = json_set(
             data_json,
             '$.testClockOffsetMs', json('0'),
             '$.pendingR2CleanupKeys', json(?)
           )
           WHERE singleton_key = 'singleton'`
        )
        .bind(toJson([...cleanupKeys])),
    ]);
  }

  private async readDatabase(): Promise<DatabaseSchema> {
    const empty = createEmptyDatabase();
    const [
      platformSettingsRow,
      shops,
      jobs,
      usedTrialEmails,
      transactions,
      processedTransactionIds,
      pendingOrders,
      agentPairingCodes,
      agentDevices,
    ] = await Promise.all([
      this.database
        .prepare(
          `SELECT data_json FROM platform_settings
           WHERE singleton_key = 'singleton'`
        )
        .first<{ data_json: string }>(),
      this.listJsonCollection<StoredShopAccount>('shops', 'id'),
      this.listJsonCollection<PrintJob>('jobs', 'id'),
      this.listStrings('used_trial_emails', 'email'),
      this.listJsonCollection<SubscriptionTransaction>('transactions', 'transaction_id'),
      this.listStrings('processed_transaction_ids', 'transaction_id'),
      this.listJsonCollection<PendingPaymentOrder>('pending_orders', 'order_id'),
      this.listJsonCollection<StoredAgentPairingCode>('agent_pairing_codes', 'code'),
      this.listJsonCollection<StoredAgentDevice>('agent_devices', 'device_id'),
    ]);
    if (!platformSettingsRow) {
      throw new Error('D1 platform settings singleton is missing after initialization.');
    }
    return {
      platformSettings: parseJson<PlatformSettings>(
        platformSettingsRow.data_json,
        'platform_settings'
      ),
      shops,
      jobs,
      usedTrialEmails,
      transactions,
      processedTransactionIds,
      pendingOrders,
      agentPairingCodes,
      agentDevices,
    };
  }

  private async listJsonCollection<T>(
    table: string,
    keyColumn: string
  ): Promise<T[]> {
    this.requireInitialized();
    const result = await this.database
      .prepare(
        `SELECT data_json FROM ${table}
         ORDER BY position, rowid`
      )
      .all<{ data_json: string }>();
    return result.results.map((row) => parseJson<T>(row.data_json, table));
  }

  private async listStrings(table: string, valueColumn: string): Promise<string[]> {
    this.requireInitialized();
    const result = await this.database
      .prepare(`SELECT ${valueColumn} AS value FROM ${table} ORDER BY position, rowid`)
      .all<{ value: string }>();
    return result.results.map((row) => row.value);
  }

  private async getJsonEntity<T>(
    table: string,
    keyColumn: string,
    key: string
  ): Promise<T | null> {
    this.requireInitialized();
    const row = await this.database
      .prepare(
        `SELECT data_json FROM ${table}
         WHERE ${keyColumn} = ?`
      )
      .bind(key)
      .first<{ data_json: string }>();
    return row ? parseJson<T>(row.data_json, table) : null;
  }

  private deleteStatement(
    collection: RepositoryCollection,
    key: string
  ): D1PreparedStatementBinding {
    const tableAndKey: Record<RepositoryCollection, [string, string]> = {
      shops: ['shops', 'id'],
      jobs: ['jobs', 'id'],
      usedTrialEmails: ['used_trial_emails', 'email'],
      transactions: ['transactions', 'transaction_id'],
      processedTransactionIds: ['processed_transaction_ids', 'transaction_id'],
      pendingOrders: ['pending_orders', 'order_id'],
      agentPairingCodes: ['agent_pairing_codes', 'code'],
      agentDevices: ['agent_devices', 'device_id'],
    };
    const [table, keyColumn] = tableAndKey[collection];
    return this.database
      .prepare(`DELETE FROM ${table} WHERE ${keyColumn} = ?`)
      .bind(key);
  }

  private upsertStatement(
    change: EntityChange,
    value: JsonRecord
  ): D1PreparedStatementBinding {
    if (change.collection === 'platformSettings') {
      throw new Error('Platform settings do not have a collection position.');
    }
    const positionExpression = encodePosition(change.position, this.tableFor(change.collection));
    const positionValues = positionBindings(change.position);
    const positionUpdate =
      change.position === undefined ? '' : ', position = excluded.position';
    const dataJson = toJson(value);

    switch (change.collection) {
      case 'shops': {
        const insertAllowed = Boolean(value.passwordHash) && value.password === undefined;
        return this.database
          .prepare(
            `INSERT INTO shops (id, email, position, data_json)
             SELECT ?, ?, ${positionExpression}, ?
             WHERE ? = 1 OR EXISTS (SELECT 1 FROM shops WHERE id = ?)
             ON CONFLICT(id) DO UPDATE SET
               email = excluded.email,
               data_json = excluded.data_json${positionUpdate}
             WHERE json_type(excluded.data_json, '$.password') IS NULL
                OR json_extract(shops.data_json, '$.password')
                   IS json_extract(excluded.data_json, '$.password')`
          )
          .bind(
            requiredString(value.id, 'id'),
            requiredString(value.email, 'email'),
            ...positionValues,
            dataJson,
            insertAllowed ? 1 : 0,
            requiredString(value.id, 'id')
          );
      }
      case 'jobs':
        return this.database
          .prepare(
            `INSERT INTO jobs (
               id, station_id, status, agent_state, claimed_by_device_id,
               claimed_at, position, data_json
             )
             VALUES (?, ?, ?, ?, ?, ?, ${positionExpression}, ?)
             ON CONFLICT(id) DO UPDATE SET
               station_id = excluded.station_id,
               status = excluded.status,
               agent_state = excluded.agent_state,
               claimed_by_device_id = excluded.claimed_by_device_id,
               claimed_at = excluded.claimed_at,
               data_json = excluded.data_json${positionUpdate}`
          )
          .bind(
            requiredString(value.id, 'id'),
            optionalString(value.stationId),
            requiredString(value.status, 'status'),
            optionalString(value.agentState),
            optionalString(value.claimedByDeviceId),
            optionalString(value.claimedAt),
            ...positionValues,
            dataJson
          );
      case 'transactions':
        return this.database
          .prepare(
            `INSERT INTO transactions (
               transaction_id, order_id, shop_email, position, data_json
             )
             VALUES (?, ?, ?, ${positionExpression}, ?)
             ON CONFLICT(transaction_id) DO UPDATE SET
               order_id = excluded.order_id,
               shop_email = excluded.shop_email,
               data_json = excluded.data_json${positionUpdate}`
          )
          .bind(
            requiredString(value.transactionId, 'transactionId'),
            requiredString(value.orderId, 'orderId'),
            requiredString(value.shopEmail, 'shopEmail'),
            ...positionValues,
            dataJson
          );
      case 'pendingOrders':
        return this.database
          .prepare(
            `INSERT INTO pending_orders (
               order_id, email, consumed, created_at, position, data_json
             )
             VALUES (?, ?, ?, ?, ${positionExpression}, ?)
             ON CONFLICT(order_id) DO UPDATE SET
               email = excluded.email,
               consumed = excluded.consumed,
               created_at = excluded.created_at,
               data_json = excluded.data_json${positionUpdate}`
          )
          .bind(
            requiredString(value.orderId, 'orderId'),
            requiredString(value.email, 'email'),
            value.consumed ? 1 : 0,
            requiredString(value.createdAt, 'createdAt'),
            ...positionValues,
            dataJson
          );
      case 'agentPairingCodes':
        return this.database
          .prepare(
            `INSERT INTO agent_pairing_codes (
               code, shop_id, shop_email, expires_at, consumed, position, data_json
             )
             VALUES (?, ?, ?, ?, ?, ${positionExpression}, ?)
             ON CONFLICT(code) DO UPDATE SET
               shop_id = excluded.shop_id,
               shop_email = excluded.shop_email,
               expires_at = excluded.expires_at,
               consumed = excluded.consumed,
               data_json = excluded.data_json${positionUpdate}`
          )
          .bind(
            requiredString(value.code, 'code'),
            optionalString(value.shopId),
            optionalString(value.shopEmail),
            requiredString(value.expiresAt, 'expiresAt'),
            value.consumed ? 1 : 0,
            ...positionValues,
            dataJson
          );
      case 'agentDevices':
        return this.database
          .prepare(
            `INSERT INTO agent_devices (
               device_id, shop_id, shop_email, revoked, position, data_json
             )
             VALUES (?, ?, ?, ?, ${positionExpression}, ?)
             ON CONFLICT(device_id) DO UPDATE SET
               shop_id = excluded.shop_id,
               shop_email = excluded.shop_email,
               revoked = excluded.revoked,
               data_json = excluded.data_json${positionUpdate}`
          )
          .bind(
            requiredString(value.deviceId, 'deviceId'),
            requiredString(value.shopId, 'shopId'),
            requiredString(value.shopEmail, 'shopEmail'),
            typeof value.revoked === 'boolean' ? (value.revoked ? 1 : 0) : null,
            ...positionValues,
            dataJson
          );
      case 'usedTrialEmails':
      case 'processedTransactionIds':
        throw new Error('String collections must use the dedicated D1 string upsert.');
    }
  }

  private upsertStringStatement(
    table: 'used_trial_emails' | 'processed_transaction_ids',
    keyColumn: 'email' | 'transaction_id',
    value: string,
    position: number | undefined
  ): D1PreparedStatementBinding {
    const positionExpression = encodePosition(position, table);
    const conflictAction =
      position === undefined
        ? 'DO NOTHING'
        : 'DO UPDATE SET position = excluded.position';
    return this.database
      .prepare(
        `INSERT INTO ${table} (${keyColumn}, position)
         VALUES (?, ${positionExpression})
         ON CONFLICT(${keyColumn}) ${conflictAction}`
      )
      .bind(value, ...positionBindings(position));
  }

  private insertTrialTransactionStatement(
    transaction: SubscriptionTransaction
  ): D1PreparedStatementBinding {
    const json = toJson(transaction);
    return this.database
      .prepare(
        `INSERT INTO transactions (
           transaction_id, order_id, shop_email, position, data_json
         )
         SELECT ?, ?, ?,
           COALESCE(
             (SELECT position FROM transactions WHERE transaction_id = ?),
             (SELECT COALESCE(MIN(position), 0) - 1 FROM transactions)
           ),
           ?
         WHERE changes() = 1
         ON CONFLICT(transaction_id) DO UPDATE SET
           order_id = excluded.order_id,
           shop_email = excluded.shop_email,
           data_json = excluded.data_json`
      )
      .bind(
        transaction.transactionId,
        transaction.orderId,
        transaction.shopEmail,
        transaction.transactionId,
        json
      );
  }

  private insertPairedDeviceStatement(
    device: StoredAgentDevice
  ): D1PreparedStatementBinding {
    const dataJson = toJson(device);
    return this.database
      .prepare(
        `INSERT INTO agent_devices (
           device_id, shop_id, shop_email, revoked, position, data_json
         )
         SELECT ?, ?, ?, ?, (
           SELECT COALESCE(MIN(position), 0) - 1 FROM agent_devices
         ), ?
         WHERE changes() = 1`
      )
      .bind(
        requiredString(device.deviceId, 'deviceId'),
        requiredString(device.shopId, 'shopId'),
        requiredString(device.shopEmail, 'shopEmail'),
        typeof device.revoked === 'boolean' ? (device.revoked ? 1 : 0) : null,
        dataJson
      );
  }

  private tableFor(collection: RepositoryCollection): string {
    const tables: Record<RepositoryCollection, string> = {
      shops: 'shops',
      jobs: 'jobs',
      usedTrialEmails: 'used_trial_emails',
      transactions: 'transactions',
      processedTransactionIds: 'processed_transaction_ids',
      pendingOrders: 'pending_orders',
      agentPairingCodes: 'agent_pairing_codes',
      agentDevices: 'agent_devices',
    };
    return tables[collection];
  }

  private async run(
    query: string,
    ...values: unknown[]
  ): Promise<D1ResultBinding> {
    const result = await this.database.prepare(query).bind(...values).run();
    if (!result.success) throw new Error(result.error || 'D1 statement failed.');
    return result;
  }

  private async batch<T = Record<string, unknown>>(
    statements: D1PreparedStatementBinding[]
  ): Promise<D1ResultBinding<T>[]> {
    const results = await this.database.batch<T>(statements);
    const failedResult = results.find((result) => !result.success);
    if (failedResult) {
      throw new Error(failedResult.error || 'D1 batch failed.');
    }
    return results;
  }

  private requireInitialized(): void {
    if (!this.initialized) {
      throw new Error('Initialize the PrintXpress D1 repository before using it.');
    }
  }
}
