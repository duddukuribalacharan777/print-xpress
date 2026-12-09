import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import test from 'node:test';
import type { Express } from 'express';
import { JsonFilePrintXpressRepository } from '../json-file-repository.ts';
import { verifyPassword } from '../password-security.ts';

const bootstrapPassword = 'bootstrap-secret-with-at-least-thirty-two-bytes';

async function loadProductionApp() {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousAgentSecret = process.env.AGENT_SIGNED_URL_SECRET;
  process.env.NODE_ENV = 'production';
  process.env.AGENT_SIGNED_URL_SECRET = 'password-migration-test-agent-secret-value-32-bytes';
  try {
    return await import('../app.ts');
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousAgentSecret === undefined) delete process.env.AGENT_SIGNED_URL_SECRET;
    else process.env.AGENT_SIGNED_URL_SECRET = previousAgentSecret;
  }
}

function repositoryOptions(
  dataDir: string,
  application: Awaited<ReturnType<typeof loadProductionApp>>
) {
  return {
    dataDir,
    isVirtualNonHardwarePrinter: application.isVirtualNonHardwarePrinter,
    createInitialSubscriptionForShop: application.createInitialSubscriptionForShop,
  };
}

async function listen(app: Express): Promise<{
  server: Server;
  baseUrl: string;
}> {
  const server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}

async function close(server: Server): Promise<void> {
  if (!server.listening) return;
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  );
}

test('bootstrap, registration, login, password changes, and API responses never leak credentials', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'px-password-flows-'));
  const application = await loadProductionApp();
  const repository = new JsonFilePrintXpressRepository(repositoryOptions(dataDir, application));
  const app = await application.createApp(repository, {
    adminBootstrapPassword: bootstrapPassword,
  });
  const { server, baseUrl } = await listen(app);
  const shopEmail = 'password-flow@printxpress.test';
  const shopPassword = 'initial-shop-password';
  const responseBodies: string[] = [];
  const loggedOutput: string[] = [];
  const originalConsole = {
    log: console.log,
    warn: console.warn,
    error: console.error,
  };
  const captureLog = (...args: Parameters<typeof console.log>) => {
    loggedOutput.push(
      args.map((value) => (typeof value === 'string' ? value : JSON.stringify(value))).join(' ')
    );
  };
  console.log = captureLog;
  console.warn = captureLog;
  console.error = captureLog;

  try {
    const bootstrapLogin = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: (await repository.getPlatformSettings()).adminEmail, password: bootstrapPassword }),
    });
    assert.equal(bootstrapLogin.status, 200);
    responseBodies.push(await bootstrapLogin.text());

    const registration = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: shopEmail,
        password: shopPassword,
        shopSettings: { shopName: 'Password Test Shop', planName: 'Free Trial' },
      }),
    });
    assert.equal(registration.status, 201);
    responseBodies.push(await registration.text());

    const shopLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: shopEmail, password: shopPassword }),
    });
    assert.equal(shopLogin.status, 200);
    responseBodies.push(await shopLogin.text());

    const shopChange = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: shopEmail,
        currentPassword: shopPassword,
        newPassword: 'changed-shop-password',
      }),
    });
    assert.equal(shopChange.status, 200);
    responseBodies.push(await shopChange.text());

    const changedShopLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: shopEmail, password: 'changed-shop-password' }),
    });
    assert.equal(changedShopLogin.status, 200);
    responseBodies.push(await changedShopLogin.text());

    const adminSettings = await repository.getPlatformSettings();
    const adminChange = await fetch(`${baseUrl}/api/platform/change-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        currentPassword: bootstrapPassword,
        newPassword: 'changed-admin-password',
      }),
    });
    assert.equal(adminChange.status, 200);
    responseBodies.push(await adminChange.text());

    const changedAdminLogin = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: adminSettings.adminEmail,
        password: 'changed-admin-password',
      }),
    });
    assert.equal(changedAdminLogin.status, 200);
    responseBodies.push(await changedAdminLogin.text());

    const settingsPasswordUpdate = await fetch(`${baseUrl}/api/platform/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        currentPassword: 'changed-admin-password',
        adminPassword: 'settings-admin-password',
      }),
    });
    assert.equal(settingsPasswordUpdate.status, 200);
    responseBodies.push(await settingsPasswordUpdate.text());

    const settingsAdminLogin = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: adminSettings.adminEmail,
        password: 'settings-admin-password',
      }),
    });
    assert.equal(settingsAdminLogin.status, 200);
    responseBodies.push(await settingsAdminLogin.text());

    const databaseText = await readFile(path.join(dataDir, 'printxpress-db.json'), 'utf8');
    const database = JSON.parse(databaseText) as {
      platformSettings: Record<string, unknown> & { adminPasswordHash?: string };
      shops: Array<Record<string, unknown> & { passwordHash?: string }>;
    };
    const storedShop = database.shops.find((shop) => shop.email === shopEmail);
    assert(storedShop?.passwordHash);
    assert.equal('password' in storedShop, false);
    assert(database.platformSettings.adminPasswordHash);
    assert.equal('adminPassword' in database.platformSettings, false);
    const storedShopHash = storedShop.passwordHash;
    const storedAdminHash = database.platformSettings.adminPasswordHash;
    assert.equal(typeof storedShopHash, 'string');
    assert.equal(typeof storedAdminHash, 'string');
    const malformedCredentialRequest = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: `{"password":"${storedShopHash}"`,
    });
    assert.equal(malformedCredentialRequest.status, 500);
    responseBodies.push(await malformedCredentialRequest.text());
    for (const secret of [
      bootstrapPassword,
      shopPassword,
      'changed-shop-password',
      'changed-admin-password',
      'settings-admin-password',
    ]) {
      assert.equal(databaseText.includes(secret), false);
      for (const responseBody of responseBodies) {
        assert.equal(responseBody.includes(secret), false);
      }
      assert.equal(loggedOutput.some((entry) => entry.includes(secret)), false);
    }
    for (const hash of [storedShopHash, storedAdminHash]) {
      for (const responseBody of responseBodies) {
        assert.equal(responseBody.includes(hash), false);
      }
      assert.equal(loggedOutput.some((entry) => entry.includes(hash)), false);
    }

    assert.equal(
      (
        await verifyPassword(
          'settings-admin-password',
          storedAdminHash
        )
      ).valid,
      true
    );
  } finally {
    console.log = originalConsole.log;
    console.warn = originalConsole.warn;
    console.error = originalConsole.error;
    await close(server);
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('legacy admin and shop passwords upgrade to hashes atomically after successful login', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'px-password-legacy-'));
  const application = await loadProductionApp();
  const adminEmail = 'legacy-admin@printxpress.test';
  const shopEmail = 'legacy-shop@printxpress.test';
  const legacyAdminPassword = 'legacy-admin-password';
  const legacyShopPassword = 'legacy-shop-password';
  const now = new Date();
  const database = {
    platformSettings: {
      planPaymentUpiId: 'printxpress@upi',
      adminEmail,
      adminPassword: legacyAdminPassword,
    },
    shops: [
      {
        id: 'SHOP-LEGACY-PASSWORD',
        email: shopEmail,
        password: legacyShopPassword,
        shopSettings: {
          shopName: 'Legacy Shop',
          stationCode: 'LEGACY-01',
          shopSlug: 'legacy-shop',
          planName: '7-Day Free Trial',
        },
        pricingConfig: {},
        printers: [],
        subscription: application.createInitialSubscriptionForShop(
          'SHOP-LEGACY-PASSWORD',
          shopEmail,
          '7-Day Free Trial',
          now
        ),
        createdAt: now.toISOString(),
      },
    ],
    jobs: [],
    usedTrialEmails: [],
    transactions: [],
    processedTransactionIds: [],
    pendingOrders: [],
    agentPairingCodes: [],
    agentDevices: [],
  };
  await writeFile(path.join(dataDir, 'printxpress-db.json'), JSON.stringify(database), 'utf8');

  const repository = new JsonFilePrintXpressRepository(repositoryOptions(dataDir, application));
  const app = await application.createApp(repository);
  const { server, baseUrl } = await listen(app);
  try {
    const adminLogin = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password: legacyAdminPassword }),
    });
    assert.equal(adminLogin.status, 200);

    const shopLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: shopEmail, password: legacyShopPassword }),
    });
    assert.equal(shopLogin.status, 200);

    const storedText = await readFile(path.join(dataDir, 'printxpress-db.json'), 'utf8');
    const stored = JSON.parse(storedText) as {
      platformSettings: Record<string, unknown> & { adminPasswordHash?: string };
      shops: Array<Record<string, unknown> & { passwordHash?: string }>;
    };
    const storedShop = stored.shops.find((shop) => shop.email === shopEmail);
    assert(stored.platformSettings.adminPasswordHash);
    assert.equal('adminPassword' in stored.platformSettings, false);
    assert(storedShop?.passwordHash);
    assert.equal('password' in storedShop, false);
    assert.equal(storedText.includes(legacyAdminPassword), false);
    assert.equal(storedText.includes(legacyShopPassword), false);
    assert.equal((await verifyPassword(legacyAdminPassword, stored.platformSettings.adminPasswordHash)).valid, true);
    assert.equal((await verifyPassword(legacyShopPassword, storedShop.passwordHash)).valid, true);
  } finally {
    await close(server);
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('a new JSON database requires an environment-supplied bootstrap secret', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'px-password-bootstrap-'));
  const weakDataDir = await mkdtemp(path.join(os.tmpdir(), 'px-password-bootstrap-weak-'));
  try {
    const application = await loadProductionApp();
    const repository = new JsonFilePrintXpressRepository(repositoryOptions(dataDir, application));
    await assert.rejects(
      application.createApp(repository),
      /PRINTXPRESS_ADMIN_BOOTSTRAP_PASSWORD/
    );
    const weakRepository = new JsonFilePrintXpressRepository(
      repositoryOptions(weakDataDir, application)
    );
    await assert.rejects(
      application.createApp(weakRepository, { adminBootstrapPassword: 'too-short' }),
      /at least 32 bytes/
    );
    const storedText = await readFile(path.join(dataDir, 'printxpress-db.json'), 'utf8');
    assert.equal(storedText.includes('adminPassword'), false);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
    await rm(weakDataDir, { recursive: true, force: true });
  }
});
