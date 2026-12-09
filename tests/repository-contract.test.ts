import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  JsonFilePrintXpressRepository,
  type JsonFileRepositoryOptions,
} from '../json-file-repository.ts';
import type {
  StoredAgentDevice,
  StoredAgentPairingCode,
  StoredShopAccount,
} from '../database-schema.ts';
import { createEmptyDatabase } from '../database-schema.ts';
import type { PrintJob, SubscriptionTransaction } from '../src/types/print.ts';

const optionsFor = (dataDir: string): JsonFileRepositoryOptions => ({
  dataDir,
  isVirtualNonHardwarePrinter: () => false,
  createInitialSubscriptionForShop: () => {
    throw new Error('Unexpected subscription normalization in repository test.');
  },
});

async function withRepository(
  callback: (repository: JsonFilePrintXpressRepository) => Promise<void>
): Promise<void> {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'px-repository-contract-'));
  try {
    const repository = new JsonFilePrintXpressRepository(optionsFor(dataDir));
    await repository.initialize();
    await callback(repository);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
}

function makeShop(email: string): StoredShopAccount {
  return {
    id: `SHOP-${email}`,
    email,
    passwordHash: 'test-password-hash',
    shopSettings: { shopName: 'Repository shop', stationCode: 'PX-TEST', shopSlug: 'px-test' } as never,
    pricingConfig: {} as never,
    printers: [],
    subscription: {
      planDisplayName: 'Monthly Plan',
      subscriptionEndAt: '2099-01-01T00:00:00.000Z',
      trialUsed: true,
    } as never,
    createdAt: '2025-01-01T00:00:00.000Z',
  };
}

function makeDevice(deviceId: string): StoredAgentDevice {
  return {
    deviceId,
    shopId: 'SHOP-contract@test',
    shopEmail: 'contract@test',
    status: 'online',
    accessTokenHash: 'old-access-hash',
    refreshTokenHash: 'old-refresh-hash',
    accessTokenExpiresAt: '2099-01-01T00:00:00.000Z',
    previousAccessTokenHashes: [],
  } as never;
}

function makeJob(id: string): PrintJob {
  return {
    id,
    status: 'queued',
    payment: { status: 'paid', verifiedByServer: true },
    agentState: 'READY',
  } as never;
}

function makePairingCode(): StoredAgentPairingCode {
  return {
    code: '123456',
    consumed: false,
    expiresAt: '2099-01-01T00:00:00.000Z',
    pendingDelivery: {
      deviceId: 'DEVICE-PAIR',
      shopId: 'SHOP-contract@test',
      shopName: 'Repository shop',
      shopEmail: 'contract@test',
      stationCode: 'PX-TEST',
      accessToken: 'clear-access-token-once',
      refreshToken: 'clear-refresh-token-once',
      accessTokenExpiresAt: '2099-01-01T00:00:00.000Z',
      maskedKey: 'pxa_123...',
      pollIntervalSeconds: 3,
    },
  } as never;
}

test('repository entity operations cover settings, shops, jobs, payments, trials, and devices', async () => {
  await withRepository(async (repository) => {
    const platformSettings = await repository.getPlatformSettings();
    await repository.updatePlatformSettings({
      ...platformSettings,
      adminEmail: 'updated@printxpress.test',
    });
    assert.equal((await repository.getPlatformSettings()).adminEmail, 'updated@printxpress.test');

    const shop = makeShop('entity@printxpress.test');
    await repository.upsertShop(shop);
    assert.equal((await repository.getShopById(shop.id))?.email, shop.email);
    assert.equal((await repository.getShopByEmail(shop.email))?.id, shop.id);
    assert.equal((await repository.listShops()).length, 1);

    const job = makeJob('JOB-ENTITY');
    await repository.upsertJob(job);
    assert.equal((await repository.getJobById(job.id))?.id, job.id);
    assert.equal((await repository.listJobs()).length, 1);

    const transaction = { transactionId: 'TX-ENTITY' } as SubscriptionTransaction;
    await repository.addTransaction(transaction);
    assert.equal((await repository.listTransactions())[0].transactionId, transaction.transactionId);

    await repository.addUsedTrialEmail('Trial@PrintXpress.Test');
    assert.equal(await repository.hasUsedTrialEmail('trial@printxpress.test'), true);
    assert.deepEqual(await repository.listUsedTrialEmails(), ['trial@printxpress.test']);

    const pendingOrder = {
      orderId: 'ORDER-ENTITY',
      email: shop.email,
      consumed: false,
    } as never;
    await repository.upsertPendingOrder(pendingOrder);
    assert.equal((await repository.getPendingOrder('ORDER-ENTITY'))?.orderId, 'ORDER-ENTITY');
    assert.equal(await repository.consumePendingOrder('ORDER-ENTITY'), true);
    assert.equal(await repository.consumePendingOrder('ORDER-ENTITY'), false);

    assert.equal(await repository.addProcessedTransactionId('PAYMENT-ENTITY'), true);
    assert.equal(await repository.addProcessedTransactionId('PAYMENT-ENTITY'), false);
    assert.equal(await repository.hasProcessedTransactionId('PAYMENT-ENTITY'), true);

    const device = makeDevice('DEVICE-ENTITY');
    await repository.upsertAgentDevice(device);
    assert.equal((await repository.getAgentDevice(device.deviceId))?.deviceId, device.deviceId);
    assert.equal((await repository.listAgentDevices()).length, 1);

    await repository.deleteJob(job.id);
    assert.equal(await repository.getJobById(job.id), null);
  });
});

test('trial registration is atomic and only one concurrent request can reserve an email', async () => {
  await withRepository(async (repository) => {
    const input = {
      email: 'atomic-trial@printxpress.test',
      shop: makeShop('atomic-trial@printxpress.test'),
      transaction: { transactionId: 'TX-TRIAL' } as SubscriptionTransaction,
    };
    const results = await Promise.all([
      repository.registerTrialShop(input),
      repository.registerTrialShop(input),
    ]);

    assert.equal(results.filter(Boolean).length, 1);
    assert.equal((await repository.listShops()).length, 1);
    assert.deepEqual(await repository.listUsedTrialEmails(), [input.email]);
    assert.equal((await repository.listTransactions()).length, 1);
  });
});

test('password hash upgrades use compare-and-set operations and never keep legacy values', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'px-password-repository-'));
  try {
    const shop = {
      ...makeShop('legacy-password@printxpress.test'),
      passwordHash: undefined,
      password: 'legacy-shop-password',
    };
    const database = createEmptyDatabase();
    database.platformSettings.adminPassword = 'legacy-admin-password';
    database.shops = [shop];
    await writeFile(path.join(dataDir, 'printxpress-db.json'), JSON.stringify(database), 'utf8');
    const repository = new JsonFilePrintXpressRepository(optionsFor(dataDir));
    await repository.initialize();

    const expectedShopCredential = { hash: null, legacyPassword: 'legacy-shop-password' };
    const shopUpgrades = await Promise.all([
      repository.setShopPasswordHash(shop.id, expectedShopCredential, 'shop-hash-one'),
      repository.setShopPasswordHash(shop.id, expectedShopCredential, 'shop-hash-two'),
    ]);
    assert.equal(shopUpgrades.filter(Boolean).length, 1);
    const storedShop = await repository.getShopById(shop.id);
    assert(storedShop?.passwordHash);
    assert.equal('password' in storedShop, false);

    const expectedAdminCredential = { hash: null, legacyPassword: 'legacy-admin-password' };
    const adminUpgrades = await Promise.all([
      repository.setAdminPasswordHash(expectedAdminCredential, 'admin-hash-one'),
      repository.setAdminPasswordHash(expectedAdminCredential, 'admin-hash-two'),
    ]);
    assert.equal(adminUpgrades.filter(Boolean).length, 1);
    const storedSettings = await repository.getPlatformSettings();
    assert(storedSettings.adminPasswordHash);
    assert.equal('adminPassword' in storedSettings, false);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('job claims and pairing completion are atomic under concurrent requests', async () => {
  await withRepository(async (repository) => {
    const job = makeJob('JOB-CLAIM-ATOMIC');
    await repository.upsertJob(job);
    const claim = (deviceId: string) =>
      repository.claimAgentJob({
        jobId: job.id,
        deviceId,
        claimedAt: '2026-01-01T00:00:00.000Z',
        fileSha256: `${deviceId}-sha`,
      });

    const claims = await Promise.all([claim('DEVICE-A'), claim('DEVICE-B')]);
    assert.equal(claims.filter((result) => result.claimed).length, 1);
    assert.equal(claims.filter((result) => !result.claimed && result.reason === 'conflict').length, 1);

    const shop = makeShop('contract@test');
    const pairingCode = makePairingCode();
    await repository.upsertShop(shop);
    const reservations = await Promise.all([
      repository.createPairingCodeIfAvailable(pairingCode, '2026-01-01T00:00:00.000Z'),
      repository.createPairingCodeIfAvailable(pairingCode, '2026-01-01T00:00:00.000Z'),
    ]);
    assert.equal(reservations.filter(Boolean).length, 1);
    const refreshedPairingCode = {
      ...pairingCode,
      expiresAt: '2099-01-02T00:00:00.000Z',
    };
    assert.equal(
      await repository.refreshPairingCodeIfPending(
        refreshedPairingCode,
        '2026-01-01T00:00:00.000Z'
      ),
      true
    );
    const pairing = () =>
      repository.completeAgentPairing({
        code: pairingCode.code,
        now: '2026-01-01T00:00:00.000Z',
        pairingCode: {
          ...refreshedPairingCode,
          consumed: true,
          consumedByDeviceId: 'DEVICE-PAIR',
        },
        device: makeDevice('DEVICE-PAIR'),
        updatedShop: shop,
        revokedDeviceIds: [],
      });
    const pairResults = await Promise.all([pairing(), pairing()]);
    assert.equal(pairResults.filter(Boolean).length, 1);
    assert.equal(
      await repository.refreshPairingCodeIfPending(
        refreshedPairingCode,
        '2026-01-01T00:00:00.000Z'
      ),
      false
    );
    assert.equal((await repository.listAgentDevices()).filter((device) => device.deviceId === 'DEVICE-PAIR').length, 1);
  });
});

test('pairing credential delivery, token rotation, deletion, and reset are atomic', async () => {
  await withRepository(async (repository) => {
    const shop = makeShop('contract@test');
    await repository.upsertShop(shop);
    const pairingCode = { ...makePairingCode(), consumed: true };
    await repository.upsertPairingCode(pairingCode);
    const deliveryResults = await Promise.all([
      repository.consumePairingCredentialDelivery(pairingCode.code),
      repository.consumePairingCredentialDelivery(pairingCode.code),
    ]);
    assert.equal(deliveryResults.filter(Boolean).length, 1);

    const device = makeDevice('DEVICE-ROTATE');
    await repository.upsertAgentDevice(device);
    const rotate = (hash: string) =>
      repository.rotateAgentCredentials({
        deviceId: device.deviceId,
        expectedAccessTokenHash: 'old-access-hash',
        expectedRefreshTokenHash: 'old-refresh-hash',
        accessTokenHash: hash,
        refreshTokenHash: `${hash}-refresh`,
        accessTokenExpiresAt: '2099-01-01T00:00:00.000Z',
        maskedKey: 'pxa_rotated...',
        previousAccessTokenHashes: ['old-access-hash'],
        rotatedAt: '2026-01-01T00:00:00.000Z',
      });
    const rotations = await Promise.all([rotate('new-hash-a'), rotate('new-hash-b')]);
    assert.equal(rotations.filter(Boolean).length, 1);

    await repository.upsertAgentDevice(makeDevice('DEVICE-DELETE'));
    await repository.upsertPairingCode({
      ...makePairingCode(),
      code: '654321',
      shopEmail: shop.email,
    });
    await repository.deleteShopAndRelatedData(shop.id);
    assert.equal(await repository.getShopById(shop.id), null);
    assert.equal((await repository.listAgentDevices()).some((item) => item.deviceId === 'DEVICE-DELETE'), false);
    assert.equal((await repository.listPairingCodes()).some((item) => item.code === '654321'), false);

    await repository.addUsedTrialEmail('reset@test');
    await repository.resetOperationalData();
    assert.deepEqual(await repository.listUsedTrialEmails(), []);
    assert.deepEqual(await repository.listShops(), []);
  });
});
