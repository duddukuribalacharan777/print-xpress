import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { access, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import test from 'node:test';
import { JsonFilePrintXpressRepository } from '../json-file-repository.ts';

const repositoryOptions = (dataDir: string) => ({
  dataDir,
  isVirtualNonHardwarePrinter: () => false,
  createInitialSubscriptionForShop: () => {
    throw new Error('Unexpected subscription normalization in this test.');
  },
});

test('JSON repository initializes a separate empty database and preserves existing records', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'px-repository-init-'));
  try {
    const repository = new JsonFilePrintXpressRepository(repositoryOptions(dataDir));
    const initial = await repository.initialize();
    assert.deepEqual(initial.shops, []);
    assert.deepEqual(initial.jobs, []);
    assert.deepEqual(initial.agentDevices, []);

    const trialEmail = 'repository-test@printxpress.test';
    const existing = {
      ...initial,
      platformSettings: {
        ...initial.platformSettings,
        planPaymentQrDataUrl: 'data:image/png;base64,abc',
        planPaymentQrFileName: 'shop-qr.png',
      },
      shops: [
        {
          id: 'SHOP-REPOSITORY',
          email: trialEmail.toUpperCase(),
          password: 'test-password',
          shopSettings: { shopName: 'Repository Test', planName: 'Monthly Plan' },
          pricingConfig: {},
          printers: [],
          subscription: { planDisplayName: 'Monthly Plan', subscriptionEndAt: '2099-01-01' },
          createdAt: '2025-01-01T00:00:00.000Z',
        },
      ],
      jobs: [{ id: 'JOB-REPOSITORY', status: 'queued' }],
      usedTrialEmails: [trialEmail],
      transactions: [{ transactionId: 'TX-REPOSITORY' }],
      processedTransactionIds: ['PAYMENT-REPOSITORY'],
      pendingOrders: [{ orderId: 'ORDER-REPOSITORY' }],
      agentPairingCodes: [{ code: '123456' }],
      agentDevices: [{ deviceId: 'DEVICE-REPOSITORY' }],
    };
    await writeFile(
      path.join(dataDir, 'printxpress-db.json'),
      JSON.stringify(existing),
      'utf8'
    );

    const reopened = new JsonFilePrintXpressRepository(repositoryOptions(dataDir));
    const loaded = await reopened.initialize();
    assert.deepEqual(loaded.usedTrialEmails, [trialEmail]);
    assert.equal(loaded.shops[0].email, trialEmail);
    assert.equal(loaded.shops[0].shopSettings.shopName, 'Repository Test');
    assert.equal(loaded.jobs[0].id, 'JOB-REPOSITORY');
    assert.equal(loaded.transactions[0].transactionId, 'TX-REPOSITORY');
    assert.deepEqual(loaded.processedTransactionIds, ['PAYMENT-REPOSITORY']);
    assert.equal(loaded.pendingOrders[0].orderId, 'ORDER-REPOSITORY');
    assert.equal(loaded.agentPairingCodes[0].code, '123456');
    assert.equal(loaded.agentDevices[0].deviceId, 'DEVICE-REPOSITORY');
    assert.equal(loaded.platformSettings.planPaymentQrDataUrl, 'data:image/png;base64,abc');
    assert.equal(loaded.platformSettings.planPaymentQrFileName, 'shop-qr.png');
    assert.ok((await stat(path.join(dataDir, 'printxpress-db.json'))).size > 0);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('JSON repository serializes concurrent entity writes without dropping updates', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'px-repository-writes-'));
  try {
    const repository = new JsonFilePrintXpressRepository(repositoryOptions(dataDir));
    await repository.initialize();
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, index) =>
        repository.addUsedTrialEmail(`parallel-${index}@printxpress.test`)
      )
    );
    assert.equal(results.length, 30);
    const saved = JSON.parse(
      await readFile(path.join(dataDir, 'printxpress-db.json'), 'utf8')
    ) as { usedTrialEmails: string[] };
    assert.equal(saved.usedTrialEmails.length, 30);
    assert.equal(saved.usedTrialEmails[29], 'parallel-29@printxpress.test');
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('JSON repository rejects persistence and invalid-database failures without resetting data', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'px-repository-failures-'));
  const invalidDir = `${dataDir}-invalid`;
  try {
    const repository = new JsonFilePrintXpressRepository(repositoryOptions(dataDir));
    await repository.initialize();

    await rm(dataDir, { recursive: true, force: true });
    await writeFile(dataDir, 'not a directory', 'utf8');
    await assert.rejects(repository.addUsedTrialEmail('must-fail@printxpress.test'));
    assert.equal(await repository.hasUsedTrialEmail('must-fail@printxpress.test'), false);

    await mkdir(invalidDir);
    const invalidFile = path.join(invalidDir, 'printxpress-db.json');
    await writeFile(invalidFile, '{invalid', 'utf8');
    const invalidRepository = new JsonFilePrintXpressRepository(
      repositoryOptions(invalidDir)
    );
    await assert.rejects(invalidRepository.initialize(), /not valid JSON/);
    assert.equal(await readFile(invalidFile, 'utf8'), '{invalid');
    await rm(invalidDir, { recursive: true, force: true });
  } finally {
    await rm(dataDir, { recursive: true, force: true });
    await rm(invalidDir, { recursive: true, force: true });
  }
});

test('application import is side-effect-free and persistence errors return an HTTP 500', async () => {
  const dataDir = path.join(os.tmpdir(), `px-app-import-${Date.now()}`);
  const priorValues = {
    nodeEnv: process.env.NODE_ENV,
    secret: process.env.AGENT_SIGNED_URL_SECRET,
    dataDir: process.env.PRINTXPRESS_DATA_DIR,
  };
  process.env.NODE_ENV = 'production';
  process.env.AGENT_SIGNED_URL_SECRET = 'test-agent-signed-url-secret-for-backend-tests';
  process.env.PRINTXPRESS_DATA_DIR = dataDir;

  let server: Server | undefined;
  try {
    const { createApp } = await import('../app.ts');
    await assert.rejects(access(dataDir));

    class FailingRepository extends JsonFilePrintXpressRepository {
      override async initialize() {
        const database = await super.initialize();
        database.platformSettings.adminPassword = 'existing-test-admin-password';
        database.jobs.push({
          id: 'PERSIST-FAILURE',
          status: 'queued',
        } as never);
        return database;
      }

      override async commitEntityChanges(): Promise<void> {
        throw new Error('simulated disk failure');
      }

      override async deleteJob(): Promise<void> {
        throw new Error('simulated disk failure');
      }
    }

    const app = await createApp(new FailingRepository(repositoryOptions(dataDir)));

    server = createServer(app);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert(address && typeof address !== 'string');

    const response = await fetch(`http://127.0.0.1:${address.port}/api/jobs/PERSIST-FAILURE`, {
      method: 'DELETE',
    });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: 'Internal server error.' });
  } finally {
    if (server?.listening) {
      await new Promise<void>((resolve, reject) =>
        server?.close((error) => (error ? reject(error) : resolve()))
      );
    }
    if (priorValues.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = priorValues.nodeEnv;
    if (priorValues.secret === undefined) delete process.env.AGENT_SIGNED_URL_SECRET;
    else process.env.AGENT_SIGNED_URL_SECRET = priorValues.secret;
    if (priorValues.dataDir === undefined) delete process.env.PRINTXPRESS_DATA_DIR;
    else process.env.PRINTXPRESS_DATA_DIR = priorValues.dataDir;
  }
});
