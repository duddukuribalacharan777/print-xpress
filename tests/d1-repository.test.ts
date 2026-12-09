import assert from 'node:assert/strict';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test from 'node:test';
import {
  D1PrintXpressRepository,
  type D1DatabaseBinding,
  type D1PreparedStatementBinding,
  type D1ResultBinding,
} from '../d1-repository.ts';
import type {
  StoredAgentDevice,
  StoredAgentPairingCode,
  StoredShopAccount,
} from '../database-schema.ts';
import type { EntityChange, PairingCompletion, TrialRegistration } from '../repository.ts';
import type { PrintJob, SubscriptionTransaction } from '../src/types/print.ts';

const TEST_SCHEMA = `
CREATE TABLE platform_settings (
  singleton_key TEXT PRIMARY KEY CHECK (singleton_key = 'singleton'),
  data_json TEXT NOT NULL CHECK (json_valid(data_json))
);
CREATE TABLE shops (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL CHECK (json_valid(data_json))
);
CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  station_id TEXT,
  status TEXT NOT NULL,
  agent_state TEXT,
  claimed_by_device_id TEXT,
  claimed_at TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL CHECK (json_valid(data_json))
);
CREATE TABLE used_trial_emails (
  email TEXT PRIMARY KEY,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE transactions (
  transaction_id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  shop_email TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL CHECK (json_valid(data_json))
);
CREATE TABLE processed_transaction_ids (
  transaction_id TEXT PRIMARY KEY,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE pending_orders (
  order_id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  consumed INTEGER NOT NULL CHECK (consumed IN (0, 1)),
  created_at TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL CHECK (json_valid(data_json))
);
CREATE TABLE agent_pairing_codes (
  code TEXT PRIMARY KEY,
  shop_id TEXT REFERENCES shops(id) ON DELETE CASCADE,
  shop_email TEXT,
  expires_at TEXT NOT NULL,
  consumed INTEGER NOT NULL CHECK (consumed IN (0, 1)),
  position INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL CHECK (json_valid(data_json))
);
CREATE TABLE agent_devices (
  device_id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  shop_email TEXT NOT NULL,
  revoked INTEGER CHECK (revoked IN (0, 1) OR revoked IS NULL),
  position INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL CHECK (json_valid(data_json))
);
`;

function inputValues(values: unknown[]): SQLInputValue[] {
  return values.map((value) => {
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'bigint' ||
      value instanceof Uint8Array
    ) {
      return value;
    }
    throw new Error('Unsupported value passed to local D1 test database.');
  });
}

function result<T>(
  results: T[] = [],
  changes = 0
): D1ResultBinding<T> {
  return { success: true, results, meta: { changes } };
}

class LocalPreparedStatement implements D1PreparedStatementBinding {
  constructor(
    private readonly database: DatabaseSync,
    private readonly query: string,
    private readonly values: unknown[] = []
  ) {}

  bind(...values: unknown[]): D1PreparedStatementBinding {
    return new LocalPreparedStatement(this.database, this.query, values);
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    const response = await this.all<T>();
    return response.results[0] ?? null;
  }

  async all<T = Record<string, unknown>>(): Promise<D1ResultBinding<T>> {
    const statement = this.database.prepare(this.query);
    const rows = statement.all(...inputValues(this.values)) as unknown as T[];
    return result(rows);
  }

  async run<T = Record<string, unknown>>(): Promise<D1ResultBinding<T>> {
    const response = this.database
      .prepare(this.query)
      .run(...inputValues(this.values));
    return result([], Number(response.changes));
  }

  executeForBatch(): D1ResultBinding {
    if (/^\s*SELECT\b/i.test(this.query)) {
      const statement = this.database.prepare(this.query);
      const rows = statement.all(...inputValues(this.values)) as unknown as Record<
        string,
        unknown
      >[];
      return result(rows);
    }
    if (/\bRETURNING\b/i.test(this.query)) {
      const statement = this.database.prepare(this.query);
      const rows = statement.all(...inputValues(this.values)) as unknown as Record<
        string,
        unknown
      >[];
      return result(rows, rows.length);
    }
    const response = this.database
      .prepare(this.query)
      .run(...inputValues(this.values));
    return result([], Number(response.changes));
  }
}

class LocalD1Database implements D1DatabaseBinding {
  private batchQueue: Promise<void> = Promise.resolve();

  constructor(private readonly database: DatabaseSync) {}

  prepare(query: string): D1PreparedStatementBinding {
    return new LocalPreparedStatement(this.database, query);
  }

  batch<T = Record<string, unknown>>(
    statements: D1PreparedStatementBinding[]
  ): Promise<D1ResultBinding<T>[]> {
    const operation = this.batchQueue.then(() => {
      this.database.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((statement) => {
          if (!(statement instanceof LocalPreparedStatement)) {
            throw new Error('Local D1 batch received an unknown statement.');
          }
          return statement.executeForBatch();
        });
        this.database.exec('COMMIT');
        return results as D1ResultBinding<T>[];
      } catch (error) {
        this.database.exec('ROLLBACK');
        throw error;
      }
    });
    this.batchQueue = operation.then(
      () => undefined,
      () => undefined
    );
    return operation;
  }
}

function makeShop(id: string, email: string): StoredShopAccount {
  return {
    id,
    email,
    passwordHash: 'pbkdf2-test-hash',
    shopSettings: { shopName: id, stationCode: `STATION-${id}` } as never,
    pricingConfig: {} as never,
    printers: [],
    subscription: {} as never,
    createdAt: '2025-01-01T00:00:00.000Z',
  };
}

function makeJob(id: string, status: PrintJob['status'] = 'queued'): PrintJob {
  return {
    id,
    status,
    fileName: `${id}.pdf`,
    fileSize: 0,
    fileType: 'pdf',
    pageCount: 1,
    samplePages: [],
    createdAt: '2025-01-01T00:00:00.000Z',
    options: {} as PrintJob['options'],
    pricing: {} as PrintJob['pricing'],
    payment: { method: 'upi', status: 'paid', verifiedByServer: true },
    customer: {} as PrintJob['customer'],
    agentState: 'READY',
  };
}

function makeTransaction(transactionId: string): SubscriptionTransaction {
  return {
    transactionId,
    orderId: `ORDER-${transactionId}`,
    shopEmail: `${transactionId}@printxpress.test`,
    shopName: 'Test shop',
    planType: 'monthly',
    planName: 'Monthly Plan',
    amountInr: 100,
    currency: 'INR',
    paymentMethod: 'upi',
    paymentStatus: 'verified',
    signatureVerified: true,
    paidAt: '2025-01-01T00:00:00.000Z',
    validFrom: '2025-01-01T00:00:00.000Z',
    validUntil: '2025-02-01T00:00:00.000Z',
  };
}

function makeOrder(orderId: string): {
  orderId: string;
  email: string;
  planType: 'monthly';
  amountInr: number;
  currency: 'INR';
  signatureToken: string;
  createdAt: string;
  consumed: boolean;
} {
  return {
    orderId,
    email: 'order@printxpress.test',
    planType: 'monthly',
    amountInr: 100,
    currency: 'INR',
    signatureToken: 'test-signature-token',
    createdAt: '2025-01-01T00:00:00.000Z',
    consumed: false,
  };
}

function makeDevice(deviceId: string, shopId: string, shopEmail: string): StoredAgentDevice {
  return {
    deviceId,
    shopId,
    shopEmail,
    stationCode: 'STATION-TEST',
    deviceName: 'Test device',
    osVersion: 'Windows test',
    agentVersion: '3.8.2',
    defaultPrinter: 'Test printer',
    discoveredPrinters: [],
    status: 'online',
    pollIntervalSeconds: 3,
    pendingJobsCount: 0,
    completedJobsCount: 0,
    failedJobsCount: 0,
    lastSeenAt: '2025-01-01T00:00:00.000Z',
    pairedAt: '2025-01-01T00:00:00.000Z',
    accessTokenHash: 'old-access-hash',
    refreshTokenHash: 'old-refresh-hash',
    accessTokenExpiresAt: '2099-01-01T00:00:00.000Z',
    previousAccessTokenHashes: [],
  };
}

function makePairingCode(
  code: string,
  shopId?: string,
  shopEmail?: string,
  consumed = false
): StoredAgentPairingCode {
  return {
    code,
    shopId,
    shopEmail,
    createdAt: '2025-01-01T00:00:00.000Z',
    expiresAt: '2099-01-01T00:00:00.000Z',
    consumed,
    ...(consumed
      ? {
          pendingDelivery: {
            deviceId: 'DEVICE-PAIR',
            shopId: shopId || 'SHOP-TEST',
            shopName: 'Test shop',
            shopEmail: shopEmail || 'pair@printxpress.test',
            stationCode: 'STATION-TEST',
            accessToken: 'clear-access-token-once',
            refreshToken: 'clear-refresh-token-once',
            accessTokenExpiresAt: '2099-01-01T00:00:00.000Z',
            maskedKey: 'pxa_test...',
            pollIntervalSeconds: 3,
          },
        }
      : {}),
  };
}

async function withRepository(
  callback: (repository: D1PrintXpressRepository, database: DatabaseSync) => Promise<void>
): Promise<void> {
  const database = new DatabaseSync(':memory:');
  database.exec('PRAGMA foreign_keys = ON');
  database.exec(TEST_SCHEMA);
  try {
    const repository = new D1PrintXpressRepository(new LocalD1Database(database));
    await callback(repository, database);
  } finally {
    database.close();
  }
}

test('D1 initializes and preserves every collection order and JSON nullable values', async () => {
  await withRepository(async (repository, database) => {
    const initial = await repository.initialize();
    assert.deepEqual(initial.shops, []);
    assert.equal(initial.platformSettings.adminEmail.length > 0, true);
    await assert.rejects(repository.initialize(), /already been initialized/);

    const shopA = { ...makeShop('SHOP-A', 'a@printxpress.test'), nullableExtension: null };
    const shopB = makeShop('SHOP-B', 'b@printxpress.test');
    const jobA = { ...makeJob('JOB-A'), nullableExtension: null };
    const jobB = makeJob('JOB-B');
    const orderA = makeOrder('ORDER-A');
    const orderB = makeOrder('ORDER-B');
    const codeA = makePairingCode('PAIR-A', shopA.id, shopA.email);
    const codeB = makePairingCode('PAIR-B', shopB.id, shopB.email);
    const deviceA = makeDevice('DEVICE-A', shopA.id, shopA.email);
    const deviceB = makeDevice('DEVICE-B', shopB.id, shopB.email);
    const changes: EntityChange[] = [
      { collection: 'shops', key: shopA.id, value: shopA, position: 1 },
      { collection: 'shops', key: shopB.id, value: shopB, position: 0 },
      { collection: 'jobs', key: jobA.id, value: jobA, position: 1 },
      { collection: 'jobs', key: jobB.id, value: jobB, position: 0 },
      { collection: 'usedTrialEmails', key: 'trial-a@test', value: 'trial-a@test', position: 1 },
      { collection: 'usedTrialEmails', key: 'trial-b@test', value: 'trial-b@test', position: 0 },
      {
        collection: 'transactions',
        key: 'TX-A',
        value: makeTransaction('TX-A'),
        position: 1,
      },
      {
        collection: 'transactions',
        key: 'TX-B',
        value: makeTransaction('TX-B'),
        position: 0,
      },
      {
        collection: 'processedTransactionIds',
        key: 'PAYMENT-A',
        value: 'PAYMENT-A',
        position: 1,
      },
      {
        collection: 'processedTransactionIds',
        key: 'PAYMENT-B',
        value: 'PAYMENT-B',
        position: 0,
      },
      {
        collection: 'pendingOrders',
        key: orderA.orderId,
        value: orderA,
        position: 1,
      },
      {
        collection: 'pendingOrders',
        key: orderB.orderId,
        value: orderB,
        position: 0,
      },
      {
        collection: 'agentPairingCodes',
        key: codeA.code,
        value: codeA,
        position: 1,
      },
      {
        collection: 'agentPairingCodes',
        key: codeB.code,
        value: codeB,
        position: 0,
      },
      {
        collection: 'agentDevices',
        key: deviceA.deviceId,
        value: deviceA,
        position: 1,
      },
      {
        collection: 'agentDevices',
        key: deviceB.deviceId,
        value: deviceB,
        position: 0,
      },
    ];
    await repository.commitEntityChanges(changes);

    const reloaded = await new D1PrintXpressRepository(
      new LocalD1Database(database)
    ).initialize();
    assert.deepEqual(reloaded.shops.map((item) => item.id), ['SHOP-B', 'SHOP-A']);
    assert.deepEqual(reloaded.jobs.map((item) => item.id), ['JOB-B', 'JOB-A']);
    assert.deepEqual(reloaded.usedTrialEmails, ['trial-b@test', 'trial-a@test']);
    assert.deepEqual(
      reloaded.transactions.map((item) => item.transactionId),
      ['TX-B', 'TX-A']
    );
    assert.deepEqual(reloaded.processedTransactionIds, ['PAYMENT-B', 'PAYMENT-A']);
    assert.deepEqual(
      reloaded.pendingOrders.map((item) => item.orderId),
      ['ORDER-B', 'ORDER-A']
    );
    assert.deepEqual(
      reloaded.agentPairingCodes.map((item) => item.code),
      ['PAIR-B', 'PAIR-A']
    );
    assert.deepEqual(
      reloaded.agentDevices.map((item) => item.deviceId),
      ['DEVICE-B', 'DEVICE-A']
    );

    assert.deepEqual((await repository.listShops()).map((item) => item.id), ['SHOP-B', 'SHOP-A']);
    assert.deepEqual((await repository.listJobs()).map((item) => item.id), ['JOB-B', 'JOB-A']);
    assert.deepEqual(await repository.listUsedTrialEmails(), ['trial-b@test', 'trial-a@test']);
    assert.deepEqual(
      (await repository.listTransactions()).map((item) => item.transactionId),
      ['TX-B', 'TX-A']
    );
    assert.deepEqual(await repository.hasProcessedTransactionId('PAYMENT-A'), true);
    assert.deepEqual(
      (await repository.listPairingCodes()).map((item) => item.code),
      ['PAIR-B', 'PAIR-A']
    );
    assert.deepEqual(
      (await repository.listAgentDevices()).map((item) => item.deviceId),
      ['DEVICE-B', 'DEVICE-A']
    );
    assert.equal(
      JSON.stringify(await repository.getJobById('JOB-A')).includes('"nullableExtension":null'),
      true
    );
    assert.equal(
      JSON.stringify(await repository.getShopById('SHOP-A')).includes('"nullableExtension":null'),
      true
    );
    assert.equal(
      JSON.stringify(database.prepare('SELECT station_id FROM jobs WHERE id = ?').get('JOB-A')),
      '{"station_id":null}'
    );
    assert.equal((await repository.getShopByEmail('B@PRINTXPRESS.TEST'))?.id, 'SHOP-B');
    assert.equal((await repository.getPendingOrder('ORDER-A'))?.signatureToken, 'test-signature-token');

    await repository.deleteJob('JOB-A');
    assert.equal(await repository.getJobById('JOB-A'), null);
  });
});

test('D1 settings, entity writes, and password upgrades use compare-and-set', async () => {
  await withRepository(async (repository, database) => {
    await repository.initialize();
    const initialSettings = await repository.getPlatformSettings();
    await repository.updatePlatformSettings({
      ...initialSettings,
      adminEmail: 'changed@printxpress.test',
      testClockOffsetMs: 42,
    });
    assert.equal((await repository.getPlatformSettings()).adminEmail, 'changed@printxpress.test');

    const shop = makeShop('SHOP-CAS', 'cas@printxpress.test');
    await repository.upsertShop(shop);
    const job = makeJob('JOB-CAS');
    await repository.upsertJob(job);
    await repository.addTransaction(makeTransaction('TX-CAS'));
    await repository.addUsedTrialEmail('Trial@PrintXpress.Test');
    assert.equal(await repository.hasUsedTrialEmail('trial@printxpress.test'), true);
    assert.deepEqual(await repository.listUsedTrialEmails(), ['trial@printxpress.test']);
    await repository.commitEntityChanges([
      {
        collection: 'usedTrialEmails',
        key: 'MixedCase@PrintXpress.Test',
        value: 'MixedCase@PrintXpress.Test',
      },
    ]);
    assert.equal(await repository.hasUsedTrialEmail('mixedcase@printxpress.test'), true);

    const order = makeOrder('ORDER-CAS');
    await repository.upsertPendingOrder(order);
    assert.equal(await repository.consumePendingOrder(order.orderId), true);
    assert.equal(await repository.consumePendingOrder(order.orderId), false);
    assert.equal((await repository.getPendingOrder(order.orderId))?.consumed, true);

    assert.equal(await repository.addProcessedTransactionId('PAYMENT-CAS'), true);
    assert.equal(await repository.addProcessedTransactionId('PAYMENT-CAS'), false);
    assert.equal(await repository.hasProcessedTransactionId('PAYMENT-CAS'), true);

    const pairing = makePairingCode('PAIR-CAS', shop.id, shop.email);
    await repository.upsertPairingCode(pairing);
    assert.equal((await repository.getPairingCode(pairing.code))?.code, pairing.code);
    const device = makeDevice('DEVICE-CAS', shop.id, shop.email);
    await repository.upsertAgentDevice(device);
    assert.equal((await repository.getAgentDevice(device.deviceId))?.deviceId, device.deviceId);

    const legacyAdmin = { ...(await repository.getPlatformSettings()), adminPassword: 'legacy-admin' };
    database
      .prepare(
        `UPDATE platform_settings
         SET data_json = ? WHERE singleton_key = 'singleton'`
      )
      .run(JSON.stringify(legacyAdmin));
    const adminExpected = { hash: null, legacyPassword: 'legacy-admin' };
    const adminResults = await Promise.all([
      repository.setAdminPasswordHash(adminExpected, 'admin-hash-1', {
        adminEmail: 'updated@printxpress.test',
      }),
      repository.setAdminPasswordHash(adminExpected, 'admin-hash-2'),
    ]);
    assert.equal(adminResults.filter(Boolean).length, 1);
    const currentAdmin = await repository.getPlatformSettings();
    assert.match(currentAdmin.adminPasswordHash || '', /^admin-hash-/);
    assert.equal('adminPassword' in currentAdmin, false);

    const legacyShop = {
      ...shop,
      passwordHash: undefined,
      password: 'legacy-shop-password',
    };
    database
      .prepare(
        `UPDATE shops SET data_json = ? WHERE id = ?`
      )
      .run(JSON.stringify(legacyShop), shop.id);
    const shopExpected = { hash: null, legacyPassword: 'legacy-shop-password' };
    const shopResults = await Promise.all([
      repository.setShopPasswordHash(shop.id, shopExpected, 'shop-hash-1'),
      repository.setShopPasswordHash(shop.id, shopExpected, 'shop-hash-2'),
    ]);
    assert.equal(shopResults.filter(Boolean).length, 1);
    const currentShop = await repository.getShopById(shop.id);
    assert.match(currentShop?.passwordHash || '', /^shop-hash-/);
    assert.equal(currentShop && 'password' in currentShop, false);

    await assert.rejects(
      repository.upsertShop({
        ...makeShop('SHOP-PLAINTEXT', 'plaintext@printxpress.test'),
        passwordHash: undefined,
        password: 'plaintext',
      }),
      /password hash/
    );
  });
});

test('D1 trial reservation, job claims, Agent pairing, delivery, and rotation are atomic', async () => {
  await withRepository(async (repository) => {
    await repository.initialize();

    const trialInput: TrialRegistration = {
      email: 'trial@printxpress.test',
      shop: makeShop('SHOP-TRIAL', 'trial@printxpress.test'),
      transaction: makeTransaction('TX-TRIAL'),
    };
    const trialResults = await Promise.all([
      repository.registerTrialShop(trialInput),
      repository.registerTrialShop(trialInput),
    ]);
    assert.equal(trialResults.filter(Boolean).length, 1);
    assert.deepEqual(await repository.listUsedTrialEmails(), ['trial@printxpress.test']);
    assert.equal((await repository.listTransactions()).length, 1);

    const job = makeJob('JOB-CLAIM');
    await repository.upsertJob(job);
    const claim = (deviceId: string) =>
      repository.claimAgentJob({
        jobId: job.id,
        deviceId,
        claimedAt: '2026-01-01T00:00:00.000Z',
        fileSha256: `${deviceId}-sha`,
      });
    const claims = await Promise.all([claim('DEVICE-CLAIM-A'), claim('DEVICE-CLAIM-B')]);
    assert.equal(claims.filter((item) => item.claimed).length, 1, JSON.stringify(claims));
    assert.equal(
      claims.filter((item) => !item.claimed && item.reason === 'conflict').length,
      1
    );
    const missing = await repository.claimAgentJob({
      jobId: 'JOB-MISSING',
      deviceId: 'DEVICE-MISSING',
      claimedAt: '2026-01-01T00:00:00.000Z',
      fileSha256: 'missing',
    });
    assert.deepEqual(missing, { claimed: false, reason: 'not_found' });

    const cancelledJob = makeJob('JOB-CANCELLED', 'cancelled');
    await repository.upsertJob(cancelledJob);
    const ineligible = await repository.claimAgentJob({
      jobId: cancelledJob.id,
      deviceId: 'DEVICE-INELIGIBLE',
      claimedAt: '2026-01-01T00:00:00.000Z',
      fileSha256: 'ineligible',
    });
    assert.deepEqual(ineligible, {
      claimed: false,
      reason: 'ineligible',
      agentState: 'READY',
      status: 'cancelled',
    });

    const shop = trialInput.shop;
    const existingDevice = makeDevice('DEVICE-OLD', shop.id, shop.email);
    await repository.upsertAgentDevice(existingDevice);
    const reservableCode = makePairingCode('654321', shop.id, shop.email);
    const reservations = await Promise.all([
      repository.createPairingCodeIfAvailable(
        reservableCode,
        '2026-01-01T00:00:00.000Z'
      ),
      repository.createPairingCodeIfAvailable(
        reservableCode,
        '2026-01-01T00:00:00.000Z'
      ),
    ]);
    assert.equal(reservations.filter(Boolean).length, 1);
    assert.equal(
      await repository.createPairingCodeIfAvailable(
        reservableCode,
        '2026-01-01T00:00:00.000Z'
      ),
      false
    );
    const refreshedCode = {
      ...reservableCode,
      expiresAt: '2099-01-02T00:00:00.000Z',
    };
    assert.equal(
      await repository.refreshPairingCodeIfPending(
        refreshedCode,
        '2026-01-01T00:00:00.000Z'
      ),
      true
    );
    const pairingCode = makePairingCode('123456', shop.id, shop.email);
    await repository.upsertPairingCode(pairingCode);
    const device = makeDevice('DEVICE-NEW', shop.id, shop.email);
    const pairingInput: PairingCompletion = {
      code: pairingCode.code,
      now: '2026-01-01T00:00:00.000Z',
      pairingCode: {
        ...pairingCode,
        consumed: true,
        consumedByDeviceId: device.deviceId,
        pendingDelivery: makePairingCode('DELIVERY', shop.id, shop.email, true).pendingDelivery,
      },
      device,
      updatedShop: {
        ...shop,
        shopSettings: { ...shop.shopSettings, shopName: 'Paired shop' },
      },
      revokedDeviceIds: [existingDevice.deviceId],
    };
    const pairingResults = await Promise.all([
      repository.completeAgentPairing(pairingInput),
      repository.completeAgentPairing(pairingInput),
    ]);
    assert.equal(pairingResults.filter(Boolean).length, 1);
    assert.equal((await repository.getPairingCode(pairingCode.code))?.consumed, true);
    assert.equal(
      await repository.refreshPairingCodeIfPending(
        { ...pairingCode, expiresAt: '2099-01-02T00:00:00.000Z' },
        '2026-01-01T00:00:00.000Z'
      ),
      false
    );
    assert.equal((await repository.getAgentDevice(existingDevice.deviceId))?.status, 'offline');
    assert.equal((await repository.listAgentDevices())[0]?.deviceId, device.deviceId);

    const deliveryResults = await Promise.all([
      repository.consumePairingCredentialDelivery(pairingCode.code),
      repository.consumePairingCredentialDelivery(pairingCode.code),
    ]);
    assert.equal(deliveryResults.filter(Boolean).length, 1);
    assert.equal(deliveryResults.find(Boolean)?.accessToken, 'clear-access-token-once');

    const rotate = (hash: string) =>
      repository.rotateAgentCredentials({
        deviceId: device.deviceId,
        expectedAccessTokenHash: device.accessTokenHash,
        expectedRefreshTokenHash: device.refreshTokenHash,
        accessTokenHash: hash,
        refreshTokenHash: `${hash}-refresh`,
        accessTokenExpiresAt: '2099-02-01T00:00:00.000Z',
        maskedKey: 'pxa_rotated...',
        previousAccessTokenHashes: [device.accessTokenHash],
        rotatedAt: '2026-01-01T00:00:00.000Z',
      });
    const rotationResults = await Promise.all([rotate('rotated-a'), rotate('rotated-b')]);
    assert.equal(rotationResults.filter(Boolean).length, 1);
  });
});

test('D1 shop deletion and operational reset remove related entities atomically', async () => {
  await withRepository(async (repository) => {
    await repository.initialize();
    const shop = makeShop('SHOP-DELETE', 'delete@printxpress.test');
    await repository.upsertShop(shop);
    await repository.upsertAgentDevice(makeDevice('DEVICE-DELETE', shop.id, shop.email));
    await repository.upsertPairingCode(makePairingCode('PAIR-DELETE', shop.id, shop.email));
    await repository.upsertJob(makeJob('JOB-DELETE'));
    await repository.addTransaction(makeTransaction('TX-DELETE'));
    await repository.addUsedTrialEmail(shop.email);
    await repository.upsertPendingOrder(makeOrder('ORDER-DELETE'));
    await repository.addProcessedTransactionId('PAYMENT-DELETE');

    await repository.deleteShopAndRelatedData(shop.id);
    assert.equal(await repository.getShopById(shop.id), null);
    assert.deepEqual(await repository.listAgentDevices(), []);
    assert.deepEqual(await repository.listPairingCodes(), []);

    await repository.updatePlatformSettings({
      ...(await repository.getPlatformSettings()),
      testClockOffsetMs: 500,
    });
    await repository.resetOperationalData();
    assert.deepEqual(await repository.listShops(), []);
    assert.deepEqual(await repository.listJobs(), []);
    assert.deepEqual(await repository.listTransactions(), []);
    assert.deepEqual(await repository.listUsedTrialEmails(), []);
    assert.deepEqual(await repository.listAgentDevices(), []);
    assert.deepEqual(await repository.listPairingCodes(), []);
    assert.equal(await repository.getPendingOrder('ORDER-DELETE'), null);
    assert.equal(await repository.hasProcessedTransactionId('PAYMENT-DELETE'), false);
    assert.equal((await repository.getPlatformSettings()).testClockOffsetMs, 0);
  });
});
