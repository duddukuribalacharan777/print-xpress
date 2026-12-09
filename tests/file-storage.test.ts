import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import test from 'node:test';
import { createApp } from '../app.ts';
import {
  createEmptyDatabase,
  DEFAULT_PRICING,
  DEFAULT_SHOP_SETTINGS,
  type StoredAgentDevice,
  type StoredShopAccount,
} from '../database-schema.ts';
import { JsonFilePrintXpressRepository } from '../json-file-repository.ts';
import type { PrintXpressFileStorage, StoredFile } from '../file-storage.ts';
import type { DatabaseSchema } from '../database-schema.ts';

class MemoryFileStorage implements PrintXpressFileStorage {
  readonly objects = new Map<string, StoredFile>();
  failPut = false;
  failDelete = false;

  async put(key: string, body: Uint8Array, metadata: { contentType: string; sha256: string }) {
    if (this.failPut) throw new Error('simulated object storage put failure');
    this.objects.set(key, {
      key,
      body: new Uint8Array(body),
      contentType: metadata.contentType,
      customMetadata: { sha256: metadata.sha256 },
    });
  }

  async get(key: string): Promise<StoredFile | null> {
    const object = this.objects.get(key);
    return object ? { ...object, body: new Uint8Array(object.body) } : null;
  }

  async delete(key: string): Promise<void> {
    if (this.failDelete) throw new Error('simulated object storage delete failure');
    this.objects.delete(key);
  }

  async list(prefix: string): Promise<string[]> {
    return [...this.objects.keys()].filter((key) => key.startsWith(prefix));
  }
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function makeShop(): StoredShopAccount {
  const email = 'r2-test@printxpress.test';
  return {
    id: 'SHOP-R2-TEST',
    email,
    passwordHash: 'test-password-hash',
    shopSettings: {
      ...DEFAULT_SHOP_SETTINGS,
      shopName: 'R2 Test Shop',
      shopSlug: 'r2-test',
      stationCode: 'R2-TEST-01',
      totalPapersLoaded: 100,
    },
    pricingConfig: DEFAULT_PRICING,
    printers: [],
    subscription: {
      userId: 'SHOP-R2-TEST',
      email,
      currentPlan: 'monthly',
      planDisplayName: 'Monthly Plan',
      priceInr: 149,
      status: 'monthly_active',
      trialUsed: true,
      trialStartAt: null,
      trialEndAt: null,
      subscriptionStartAt: '2025-01-01T00:00:00.000Z',
      subscriptionEndAt: '2099-01-01T00:00:00.000Z',
      lastPaymentId: null,
      lastPaymentAmountInr: 0,
      lastPaymentAt: null,
      updatedAt: '2025-01-01T00:00:00.000Z',
    },
    createdAt: '2025-01-01T00:00:00.000Z',
  };
}

function makeDevice(token: string): StoredAgentDevice {
  const now = new Date().toISOString();
  return {
    deviceId: 'WIN-AGENT-R2-TEST',
    shopId: 'SHOP-R2-TEST',
    shopEmail: 'r2-test@printxpress.test',
    stationCode: 'R2-TEST-01',
    deviceName: 'R2 Test Agent',
    osVersion: 'Windows test',
    agentVersion: '3.8.2',
    defaultPrinter: 'Test Printer',
    mainPrinter: 'Test Printer',
    colorPrinter: 'Test Printer',
    discoveredPrinters: ['Test Printer'],
    status: 'online',
    stationRunning: true,
    pollIntervalSeconds: 3,
    pendingJobsCount: 0,
    completedJobsCount: 0,
    failedJobsCount: 0,
    lastSeenAt: now,
    lastHeartbeatAt: now,
    pairedAt: now,
    revoked: false,
    accessTokenHash: hash(token),
    refreshTokenHash: hash('pxr-r2-test-refresh'),
    accessTokenExpiresAt: '2099-01-01T00:00:00.000Z',
    previousAccessTokenHashes: [],
  };
}

function makeJob(id: string, fileDataUrl: string) {
  return {
    id,
    pickupCode: id,
    queueToken: id,
    stationId: 'R2-TEST-01',
    fileName: `${id}.pdf`,
    fileSize: 64,
    fileType: 'pdf' as const,
    fileDataUrl,
    pageCount: 1,
    samplePages: [],
    createdAt: new Date().toISOString(),
    status: 'queued' as const,
    options: {
      colorMode: 'bw' as const,
      paperSize: 'a4' as const,
      orientation: 'portrait' as const,
      sides: 'simplex' as const,
      copies: 1,
      pageRange: 'All',
      effectivePages: 1,
      paperWeight: '75gsm' as const,
    },
    pricing: {
      perPageRate: 2,
      pagesCost: 2,
      paperSurcharge: 0,
      subtotal: 2,
      total: 2,
    },
    payment: { method: 'upi' as const, status: 'paid' as const, verifiedByServer: true },
    customer: { name: 'R2 Test', phone: '' },
    agentState: 'READY' as const,
  };
}

async function getFreePort(): Promise<number> {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  const port = address.port;
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  );
  return port;
}

async function startTestApp(
  database: DatabaseSchema,
  dataDir: string,
  storage?: MemoryFileStorage
) {
  await writeFile(path.join(dataDir, 'printxpress-db.json'), JSON.stringify(database), 'utf8');
  const repository = new JsonFilePrintXpressRepository({
    dataDir,
    isVirtualNonHardwarePrinter: () => false,
    createInitialSubscriptionForShop: () => {
      throw new Error('Unexpected subscription normalization in file storage test.');
    },
  });
  const app = await createApp(repository, {
    production: true,
    agentSignedUrlSecret: 'r2-storage-test-secret-with-at-least-32-bytes',
    adminBootstrapPassword: 'local-test-bootstrap-secret-with-at-least-32-bytes',
    serveFrontend: false,
    fileStorage: storage,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    repository,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      ),
  };
}

function initialDatabase(): DatabaseSchema {
  const database = createEmptyDatabase();
  database.platformSettings.adminPasswordHash = 'already-bootstrapped';
  database.shops = [makeShop()];
  database.agentDevices = [makeDevice('pxa-r2-test-agent-token')];
  return database;
}

test('object storage preserves API payloads, Agent signatures, and legacy JSON files', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'px-r2-files-'));
  const storage = new MemoryFileStorage();
  const pdf = Buffer.from('%PDF-1.4\nObject storage test file\n%%EOF\n', 'ascii');
  const pdfDataUrl = `data:application/pdf;base64,${pdf.toString('base64')}`;
  const legacyPdf = Buffer.from('%PDF-1.4\nLegacy JSON file\n%%EOF\n', 'ascii');
  const legacyDataUrl = `data:application/pdf;base64,${legacyPdf.toString('base64')}`;
  const database = initialDatabase();
  database.jobs = [makeJob('JOB-LEGACY-R2', legacyDataUrl)];
  const app = await startTestApp(database, dataDir, storage);
  const agentToken = 'pxa-r2-test-agent-token';

  try {
    const created = await fetch(`${app.baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeJob('JOB-R2-NEW', pdfDataUrl)),
    });
    assert.equal(created.status, 201);
    const createdBody = (await created.json()) as { job: Record<string, unknown> };
    assert.equal(createdBody.job.fileDataUrl, pdfDataUrl);
    assert.equal('fileStorageKey' in createdBody.job, false);

    const saved = await app.repository.getJobById('JOB-R2-NEW');
    assert.ok(saved?.fileStorageKey);
    assert.equal(saved.fileDataUrl, undefined);
    assert.equal(saved.fileSha256, hash(pdf.toString('binary')));
    assert.deepEqual(
      Buffer.from((await storage.get(saved.fileStorageKey))?.body || []),
      pdf
    );

    const state = await fetch(`${app.baseUrl}/api/state?station=R2-TEST-01`);
    assert.equal(state.status, 200);
    const stateBody = (await state.json()) as { jobs: Array<Record<string, unknown>> };
    assert.equal(
      stateBody.jobs.find((job) => job.id === 'JOB-R2-NEW')?.fileDataUrl,
      pdfDataUrl
    );
    assert.equal(
      stateBody.jobs.find((job) => job.id === 'JOB-LEGACY-R2')?.fileDataUrl,
      legacyDataUrl
    );

    const claimResponse = await fetch(
      `${app.baseUrl}/api/agent/jobs/JOB-R2-NEW/claim`,
      { method: 'POST', headers: { Authorization: `Bearer ${agentToken}` } }
    );
    assert.equal(claimResponse.status, 200);
    const claim = (await claimResponse.json()) as {
      downloadUrl: string;
      sha256: string;
    };
    assert.equal(claim.sha256, saved.fileSha256);
    const download = await fetch(new URL(claim.downloadUrl, app.baseUrl));
    assert.equal(download.status, 200);
    assert.equal(download.headers.get('X-Document-SHA256'), claim.sha256);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), pdf);

    const expires = Math.floor(Date.now() / 1000) + 60;
    const legacySig = createHmac('sha256', 'r2-storage-test-secret-with-at-least-32-bytes')
      .update(`JOB-LEGACY-R2|${agentToken}|${expires}`)
      .digest('hex');
    const legacyDownload = await fetch(
      `${app.baseUrl}/api/agent/jobs/JOB-LEGACY-R2/download?deviceId=${agentToken}&expires=${expires}&sig=${legacySig}`
    );
    assert.equal(legacyDownload.status, 200);
    assert.deepEqual(Buffer.from(await legacyDownload.arrayBuffer()), legacyPdf);

    const qrDataUrl = `data:image/png;base64,${Buffer.from('qr-image-data').toString('base64')}`;
    const qrResponse = await fetch(`${app.baseUrl}/api/platform/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        planPaymentQrDataUrl: qrDataUrl,
        planPaymentQrFileName: 'payment.png',
      }),
    });
    assert.equal(qrResponse.status, 200);
    const qrBody = (await qrResponse.json()) as {
      platformSettings: { planPaymentQrDataUrl: string };
    };
    assert.equal(qrBody.platformSettings.planPaymentQrDataUrl, qrDataUrl);
    const settings = await app.repository.getPlatformSettings();
    assert.ok(settings.planPaymentQrObjectKey);
    assert.equal(settings.planPaymentQrDataUrl, '');
    assert.equal((await storage.get(settings.planPaymentQrObjectKey))?.contentType, 'image/png');

    const removeQr = await fetch(`${app.baseUrl}/api/platform/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ removePlanPaymentQr: true }),
    });
    assert.equal(removeQr.status, 200);
    assert.equal((await app.repository.getPlatformSettings()).planPaymentQrObjectKey, undefined);
    assert.equal((await storage.list('payment-qr/')).length, 0);

    const deleteJob = await fetch(`${app.baseUrl}/api/jobs/JOB-R2-NEW`, {
      method: 'DELETE',
    });
    assert.equal(deleteJob.status, 200);
    assert.equal(await app.repository.getJobById('JOB-R2-NEW'), null);
    assert.equal((await storage.get(saved.fileStorageKey))?.body, undefined);
  } finally {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('object storage failures do not persist incomplete jobs and cleanup is retried', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'px-r2-failure-'));
  const storage = new MemoryFileStorage();
  const app = await startTestApp(initialDatabase(), dataDir, storage);
  const pdf = Buffer.from('%PDF-1.4\nfailure test\n%%EOF\n', 'ascii');
  const jobBody = (id: string) =>
    JSON.stringify(makeJob(id, `data:application/pdf;base64,${pdf.toString('base64')}`));

  try {
    storage.failPut = true;
    const failedUpload = await fetch(`${app.baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: jobBody('JOB-R2-PUT-FAIL'),
    });
    assert.equal(failedUpload.status, 500);
    assert.equal(await app.repository.getJobById('JOB-R2-PUT-FAIL'), null);
    storage.failPut = false;

    const originalCommit = app.repository.commitEntityChanges.bind(app.repository);
    app.repository.commitEntityChanges = async (changes) => {
      if (changes.some((change) => change.collection === 'jobs')) {
        throw new Error('simulated D1 persistence failure');
      }
      await originalCommit(changes);
    };
    storage.failDelete = true;
    const failedCommit = await fetch(`${app.baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: jobBody('JOB-R2-COMMIT-FAIL'),
    });
    assert.equal(failedCommit.status, 500);
    assert.equal(await app.repository.getJobById('JOB-R2-COMMIT-FAIL'), null);
    const pending = await app.repository.listPendingR2CleanupKeys();
    assert.equal(pending.length, 1);
    assert.ok(await storage.get(pending[0]));

    app.repository.commitEntityChanges = originalCommit;
    storage.failDelete = false;
    const reset = await fetch(`${app.baseUrl}/api/admin/reset`, { method: 'DELETE' });
    assert.equal(reset.status, 200);
    assert.deepEqual(await app.repository.listPendingR2CleanupKeys(), []);
    assert.equal((await storage.list('jobs/')).length, 0);
  } finally {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('the existing 25 MB JSON upload limit accepts large PDF payloads through object storage', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'px-r2-large-upload-'));
  const storage = new MemoryFileStorage();
  const app = await startTestApp(initialDatabase(), dataDir, storage);
  const pdf = Buffer.alloc(18 * 1024 * 1024, 0x41);
  pdf.write('%PDF', 0, 'ascii');
  const fileDataUrl = `data:application/pdf;base64,${pdf.toString('base64')}`;

  try {
    const response = await fetch(`${app.baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeJob('JOB-R2-LARGE', fileDataUrl)),
    });
    assert.equal(response.status, 201);
    const body = (await response.json()) as { job: { fileDataUrl: string } };
    assert.equal(body.job.fileDataUrl, fileDataUrl);
    const stored = await app.repository.getJobById('JOB-R2-LARGE');
    assert.ok(stored?.fileStorageKey);
    assert.equal(stored.fileDataUrl, undefined);
    assert.equal((await storage.get(stored.fileStorageKey))?.body.byteLength, pdf.byteLength);
  } finally {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
