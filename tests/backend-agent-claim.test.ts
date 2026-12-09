import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const agentOneToken = `pxa_${randomBytes(24).toString('hex')}`;
const agentTwoToken = `pxa_${randomBytes(24).toString('hex')}`;
const agentOneId = 'WIN-AGENT-CLAIM-ONE';
const agentTwoId = 'WIN-AGENT-CLAIM-TWO';
const shopId = 'SHOP-CLAIM-TEST';
const shopEmail = 'agent-claim-test@printxpress.test';
const stationCode = 'CLAIM-TEST-01';
const testB2Environment = {
  B2_S3_ENDPOINT: 'https://s3.test.invalid',
  B2_S3_REGION: 'test-region-1',
  B2_BUCKET_NAME: 'printxpress-test-bucket',
  B2_APPLICATION_KEY_ID: 'test-key-id-not-a-credential',
  B2_APPLICATION_KEY: 'test-application-key-not-a-credential',
};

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

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function makeJob(id: string, agentState = 'READY', claimedByDeviceId?: string) {
  return {
    id,
    pickupCode: id,
    queueToken: id,
    stationId: stationCode,
    fileName: `${id}.pdf`,
    fileSize: 128,
    fileType: 'pdf',
    pageCount: 1,
    samplePages: [],
    createdAt: new Date().toISOString(),
    status: 'queued',
    options: {
      colorMode: 'bw',
      paperSize: 'a4',
      orientation: 'portrait',
      sides: 'simplex',
      copies: 1,
      pageRange: 'All',
      effectivePages: 1,
      paperWeight: '75gsm',
    },
    pricing: { perPageRate: 2, pagesCost: 2, paperSurcharge: 0, subtotal: 2, total: 2 },
    payment: { method: 'upi', status: 'paid', verifiedByServer: true },
    customer: { name: 'Claim Test', phone: '' },
    agentState,
    ...(claimedByDeviceId
      ? {
          claimedByDeviceId,
          claimedAt: new Date().toISOString(),
        }
      : {}),
  };
}

function makeDevice(deviceId: string, token: string) {
  const now = new Date().toISOString();
  return {
    deviceId,
    shopId,
    shopEmail,
    stationCode,
    computerName: deviceId,
    deviceName: deviceId,
    status: 'online',
    stationRunning: true,
    revoked: false,
    lastHeartbeatAt: now,
    lastSeenAt: now,
    pairedAt: now,
    mainPrinter: 'Test Printer',
    colorPrinter: 'Test Printer',
    defaultPrinter: 'Test Printer',
    discoveredPrinters: ['Test Printer'],
    accessTokenHash: hashToken(token),
    refreshTokenHash: hashToken(`pxr_${randomBytes(24).toString('hex')}`),
    previousAccessTokenHashes: [],
    accessTokenExpiresAt: '2099-01-01T00:00:00.000Z',
    maskedKey: 'pxa_test...',
  };
}

async function waitForServer(
  child: ChildProcess,
  baseUrl: string,
  output: () => string
): Promise<void> {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Test server exited during startup.\n${output()}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/state`);
      if (response.ok) return;
    } catch {
      await delay(125);
    }
  }
  throw new Error(`Timed out waiting for test server.\n${output()}`);
}

test('Windows Agent claim endpoint grants one claim per READY job', async () => {
  const dataDir = await mkdtemp(path.join(process.env.TEMP || process.cwd(), 'px-claim-test-'));
  const port = await getFreePort();
  const db = {
    platformSettings: {
      planPaymentUpiId: 'printxpress@upi',
      adminEmail: 'claim-test@printxpress.test',
      adminPassword: 'test-password',
      testClockOffsetMs: 0,
    },
    shops: [
      {
        id: shopId,
        email: shopEmail,
        password: 'test-password',
        shopSettings: { shopName: 'Claim Test Shop', stationCode, shopSlug: 'claim-test' },
        pricingConfig: {},
        printers: [],
        subscription: {
          userId: shopId,
          email: shopEmail,
          currentPlan: 'monthly',
          planDisplayName: 'Monthly Plan',
          priceInr: 149,
          status: 'monthly_active',
          trialUsed: true,
          subscriptionStartAt: '2025-01-01T00:00:00.000Z',
          subscriptionEndAt: '2099-01-01T00:00:00.000Z',
          updatedAt: '2025-01-01T00:00:00.000Z',
        },
        createdAt: '2025-01-01T00:00:00.000Z',
      },
    ],
    jobs: [
      makeJob('CLAIM-READY'),
      ...[
        'DOWNLOADING',
        'PRINT_SUBMITTED',
        'PRINTING',
        'COMPLETED',
        'FAILED',
        'UNCERTAIN',
      ].map((state) =>
        makeJob(`CLAIM-${state}`, state, agentOneId)
      ),
      makeJob('CLAIM-RELEASE', 'UNCERTAIN', agentOneId),
      makeJob('CLAIM-CONCURRENT'),
    ],
    usedTrialEmails: [],
    transactions: [],
    processedTransactionIds: [],
    pendingOrders: [],
    agentPairingCodes: [],
    agentDevices: [makeDevice(agentOneId, agentOneToken), makeDevice(agentTwoId, agentTwoToken)],
  };

  await writeFile(path.join(dataDir, 'printxpress-db.json'), JSON.stringify(db), 'utf8');

  const child = spawn(
    process.execPath,
    ['--import', 'tsx', 'server.ts'],
    {
      cwd: projectRoot,
      env: {
        ...process.env,
        ...testB2Environment,
        NODE_ENV: 'production',
        PORT: String(port),
        PRINTXPRESS_DATA_DIR: dataDir,
        AGENT_SIGNED_URL_SECRET: 'test-agent-signed-url-secret-for-backend-tests',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );

  let serverOutput = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    serverOutput += chunk.toString();
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    serverOutput += chunk.toString();
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  const agentOneHeaders = { Authorization: `Bearer ${agentOneToken}` };
  const agentTwoHeaders = { Authorization: `Bearer ${agentTwoToken}` };
  const postClaim = (jobId: string, headers = agentOneHeaders) =>
    fetch(`${baseUrl}/api/agent/jobs/${jobId}/claim`, { method: 'POST', headers });
  const readStoredJob = async (jobId: string) => {
    const stored = JSON.parse(
      await readFile(path.join(dataDir, 'printxpress-db.json'), 'utf8')
    ) as { jobs: Array<{ id: string; agentState?: string }> };
    return stored.jobs.find((job) => job.id === jobId);
  };

  try {
    await waitForServer(child, baseUrl, () => serverOutput);

    const firstClaim = await postClaim('CLAIM-READY');
    assert.equal(firstClaim.status, 200);
    const firstClaimBody = (await firstClaim.json()) as Record<string, unknown>;
    assert.equal(firstClaimBody.ok, true);
    assert.equal(firstClaimBody.jobId, 'CLAIM-READY');
    assert.equal(firstClaimBody.claimedByDeviceId, agentOneId);
    assert.equal(typeof firstClaimBody.downloadUrl, 'string');
    assert.equal(typeof firstClaimBody.sha256, 'string');

    const repeatedClaim = await postClaim('CLAIM-READY');
    assert.equal(repeatedClaim.status, 409);

    for (const state of [
      'DOWNLOADING',
      'PRINT_SUBMITTED',
      'PRINTING',
      'COMPLETED',
      'FAILED',
      'UNCERTAIN',
    ]) {
      const response = await postClaim(`CLAIM-${state}`);
      assert.equal(response.status, 409, `${state} job should not be claimable again`);
    }

    const otherDeviceClaim = await postClaim('CLAIM-READY', agentTwoHeaders);
    assert.equal(otherDeviceClaim.status, 409);

    const releaseResponse = await fetch(`${baseUrl}/api/jobs/CLAIM-RELEASE/release`, {
      method: 'POST',
    });
    assert.equal(releaseResponse.status, 200);
    const releaseBody = (await releaseResponse.json()) as {
      job: { agentState?: string; claimedByDeviceId?: string };
    };
    assert.equal(releaseBody.job.agentState, 'READY');
    assert.equal(releaseBody.job.claimedByDeviceId, undefined);
    const releasedClaim = await postClaim('CLAIM-RELEASE');
    assert.equal(releasedClaim.status, 200);

    const concurrentResponses = await Promise.all(
      Array.from({ length: 8 }, () => postClaim('CLAIM-CONCURRENT'))
    );
    assert.equal(
      concurrentResponses.filter((response) => response.status === 200).length,
      1,
      'only one concurrent request may successfully claim a READY job'
    );
    assert.equal(
      concurrentResponses.filter((response) => response.status === 409).length,
      7
    );
    assert.equal((await readStoredJob('CLAIM-CONCURRENT'))?.agentState, 'DOWNLOADING');
  } finally {
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('Windows Agent pairing consumes one code and delivers credentials once under concurrency', async () => {
  const dataDir = await mkdtemp(path.join(process.env.TEMP || process.cwd(), 'px-pair-test-'));
  const port = await getFreePort();
  const shopId = 'SHOP-PAIR-TEST';
  const shopEmail = 'agent-pair-test@printxpress.test';
  const code = '482691';
  const database = {
    platformSettings: {
      planPaymentUpiId: 'printxpress@upi',
      adminEmail: 'pair-test@printxpress.test',
      adminPassword: 'test-password',
      testClockOffsetMs: 0,
    },
    shops: [
      {
        id: shopId,
        email: shopEmail,
        password: 'test-password',
        shopSettings: {
          shopName: 'Pair Test Shop',
          stationCode: 'PAIR-TEST-01',
          shopSlug: 'pair-test',
        },
        pricingConfig: {},
        printers: [],
        subscription: {
          userId: shopId,
          email: shopEmail,
          currentPlan: 'monthly',
          planDisplayName: 'Monthly Plan',
          priceInr: 149,
          status: 'monthly_active',
          trialUsed: true,
          subscriptionStartAt: '2025-01-01T00:00:00.000Z',
          subscriptionEndAt: '2099-01-01T00:00:00.000Z',
          updatedAt: '2025-01-01T00:00:00.000Z',
        },
        createdAt: '2025-01-01T00:00:00.000Z',
      },
    ],
    jobs: [],
    usedTrialEmails: [shopEmail],
    transactions: [],
    processedTransactionIds: [],
    pendingOrders: [],
    agentPairingCodes: [
      {
        code,
        shopId,
        shopEmail,
        computerName: 'PAIR-TEST-PC',
        deviceName: 'PAIR-TEST-PC',
        agentVersion: '3.8.2',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        consumed: false,
      },
    ],
    agentDevices: [],
  };
  await writeFile(
    path.join(dataDir, 'printxpress-db.json'),
    JSON.stringify(database),
    'utf8'
  );

  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: projectRoot,
    env: {
      ...process.env,
      ...testB2Environment,
      NODE_ENV: 'production',
      PORT: String(port),
      PRINTXPRESS_DATA_DIR: dataDir,
      AGENT_SIGNED_URL_SECRET: 'test-agent-signed-url-secret-for-backend-tests',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverOutput = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    serverOutput += chunk.toString();
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    serverOutput += chunk.toString();
  });

  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    await waitForServer(child, baseUrl, () => serverOutput);
    const pair = () =>
      fetch(`${baseUrl}/api/agent/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, email: shopEmail }),
      });
    const pairResponses = await Promise.all([pair(), pair()]);
    assert.equal(pairResponses.filter((response) => response.status === 201).length, 1);
    assert.equal(pairResponses.filter((response) => response.status === 409).length, 1);

    const deliveredResponse = await fetch(`${baseUrl}/api/agent/pairing-status/${code}`);
    assert.equal(deliveredResponse.status, 200);
    const delivery = (await deliveredResponse.json()) as {
      status: string;
      deviceId?: string;
      accessToken?: string;
      refreshToken?: string;
    };
    assert.equal(delivery.status, 'paired');
    assert.equal(typeof delivery.accessToken, 'string');
    assert.equal(typeof delivery.refreshToken, 'string');

    const secondDelivery = await fetch(`${baseUrl}/api/agent/pairing-status/${code}`);
    assert.deepEqual(await secondDelivery.json(), {
      ok: true,
      status: 'already_delivered',
      deviceId: delivery.deviceId,
    });
  } finally {
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('Node entry point starts the extracted app and preserves state and auth routes', async () => {
  const dataDir = await mkdtemp(path.join(process.env.TEMP || process.cwd(), 'px-app-test-'));
  const port = await getFreePort();
  const child = spawn(process.execPath, ['server.ts'], {
    cwd: projectRoot,
    env: {
      ...process.env,
      ...testB2Environment,
      NODE_ENV: 'production',
      PORT: String(port),
      PRINTXPRESS_DATA_DIR: dataDir,
      PRINTXPRESS_ADMIN_BOOTSTRAP_PASSWORD: 'test-bootstrap-password-with-at-least-32-bytes',
      AGENT_SIGNED_URL_SECRET: 'test-agent-signed-url-secret-for-backend-tests',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let serverOutput = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    serverOutput += chunk.toString();
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    serverOutput += chunk.toString();
  });

  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await waitForServer(child, baseUrl, () => serverOutput);
    assert.match(serverOutput, /PrintXpress full-stack server running/);

    const stateResponse = await fetch(`${baseUrl}/api/state`);
    assert.equal(stateResponse.status, 200);
    const state = (await stateResponse.json()) as {
      platformSettings: { serverTime: string };
      shop: null;
      jobs: unknown[];
    };
    assert.equal(state.shop, null);
    assert.deepEqual(state.jobs, []);
    assert.equal(typeof state.platformSettings.serverTime, 'string');

    const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: '', password: '' }),
    });
    assert.equal(loginResponse.status, 400);
    assert.deepEqual(await loginResponse.json(), {
      error: 'Please enter both your shop email and password.',
    });
  } finally {
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('production server rejects missing or weak signed URL secrets', () => {
  for (const secret of ['', 'short-secret']) {
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'server.ts'],
      {
        cwd: projectRoot,
        env: {
          ...process.env,
          ...testB2Environment,
          NODE_ENV: 'production',
          AGENT_SIGNED_URL_SECRET: secret,
        },
        encoding: 'utf8',
        timeout: 10_000,
      }
    );

    assert.notEqual(result.status, 0);
    assert.match(
      result.stderr,
      /AGENT_SIGNED_URL_SECRET must be (at least 32 bytes long|set to a strong random value)/
    );
  }
});

test('repository-backed routes preserve account, job, and Agent API contracts', async () => {
  const dataDir = await mkdtemp(path.join(process.env.TEMP || process.cwd(), 'px-routes-test-'));
  const port = await getFreePort();
  const token = `pxa_${randomBytes(24).toString('hex')}`;
  const printer = {
    id: 'PRN-ROUTE-TEST',
    name: 'Test Printer',
    status: 'connected',
    connectionType: 'USB (System Spooler)',
    supportsColor: true,
    supportsDuplex: true,
    paperSizes: ['a4'],
    isDefaultBw: true,
    isDefaultColor: true,
    jobsPrintedToday: 0,
    tonerLevelPercent: 95,
  };
  const shop = {
    id: shopId,
    email: shopEmail,
    password: 'legacy-shop-password',
    shopSettings: {
      shopName: 'Route Test Shop',
      ownerName: 'Route Test',
      counterName: 'Route Counter',
      shopSlug: 'route-test',
      address: 'Route Test Address',
      stationCode,
      contactPhone: '',
      upiId: 'route-test@upi',
      planName: 'Monthly Plan',
      totalPapersLoaded: 500,
      orderCoverSlips: false,
      skipSlipForSinglePage: true,
      holdSpecialPaperPrints: true,
    },
    pricingConfig: {
      baseBwRate: 2,
      baseColorRate: 10,
      sheetRates: { a4_bw_single: 2, a4_color_single: 10 },
    },
    printers: [printer],
    subscription: {
      userId: shopId,
      email: shopEmail,
      currentPlan: 'monthly',
      planDisplayName: 'Monthly Plan',
      priceInr: 149,
      status: 'monthly_active',
      trialUsed: true,
      subscriptionStartAt: '2025-01-01T00:00:00.000Z',
      subscriptionEndAt: '2099-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
    },
    createdAt: '2025-01-01T00:00:00.000Z',
  };
  const database = {
    platformSettings: {
      planPaymentUpiId: 'printxpress@upi',
      adminEmail: 'route-admin@printxpress.test',
      adminPassword: 'legacy-admin-password',
      testClockOffsetMs: 0,
    },
    shops: [shop],
    jobs: [],
    usedTrialEmails: [shopEmail],
    transactions: [],
    processedTransactionIds: [],
    pendingOrders: [],
    agentPairingCodes: [],
    agentDevices: [makeDevice(agentOneId, token)],
  };
  await writeFile(path.join(dataDir, 'printxpress-db.json'), JSON.stringify(database), 'utf8');

  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: projectRoot,
    env: {
      ...process.env,
      ...testB2Environment,
      NODE_ENV: 'production',
      PORT: String(port),
      PRINTXPRESS_DATA_DIR: dataDir,
      AGENT_SIGNED_URL_SECRET: 'test-agent-signed-url-secret-for-backend-tests',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverOutput = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    serverOutput += chunk.toString();
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    serverOutput += chunk.toString();
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  const request = (
    route: string,
    method = 'GET',
    body?: unknown,
    accessToken?: string
  ) =>
    fetch(`${baseUrl}${route}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  try {
    await waitForServer(child, baseUrl, () => serverOutput);

    const stateResponse = await request(`/api/state?email=${encodeURIComponent(shopEmail)}`);
    assert.equal(stateResponse.status, 200);
    const state = (await stateResponse.json()) as {
      shop: { id: string; transactions: unknown[] };
      jobs: unknown[];
    };
    assert.equal(state.shop.id, shopId);
    assert.deepEqual(state.jobs, []);
    assert.equal('password' in state.shop, false);

    const overviewResponse = await request('/api/platform/overview');
    assert.equal(overviewResponse.status, 200);
    const overview = (await overviewResponse.json()) as {
      shops: Array<{ id: string }>;
      transactions: unknown[];
      usedTrialEmails: string[];
    };
    assert.equal(overview.shops[0]?.id, shopId);
    assert.deepEqual(overview.transactions, []);
    assert.deepEqual(overview.usedTrialEmails, [shopEmail]);

    const platformLogin = await request('/api/platform/login', 'POST', {
      email: 'route-admin@printxpress.test',
      password: 'legacy-admin-password',
    });
    assert.equal(platformLogin.status, 200);
    assert.deepEqual(await platformLogin.json(), {
      ok: true,
      adminEmail: 'route-admin@printxpress.test',
    });

    const shopLogin = await request('/api/auth/login', 'POST', {
      email: shopEmail,
      password: 'legacy-shop-password',
    });
    assert.equal(shopLogin.status, 200);
    assert.equal(
      JSON.stringify(await shopLogin.json()).includes('legacy-shop-password'),
      false
    );

    const updateResponse = await request('/api/shop/update', 'PUT', {
      email: shopEmail,
      shopSettings: { address: 'Updated Route Address' },
      printers: [printer],
    });
    assert.equal(updateResponse.status, 200);
    const updatedShop = (await updateResponse.json()) as {
      shop: { shopSettings: { address: string } };
    };
    assert.equal(updatedShop.shop.shopSettings.address, 'Updated Route Address');

    const createJob = await request('/api/jobs', 'POST', {
      ...makeJob('ROUTE-JOB'),
      stationId: stationCode,
    });
    assert.equal(createJob.status, 201);
    assert.equal(((await createJob.json()) as { job: { id: string } }).job.id, 'ROUTE-JOB');

    const patchJob = await request('/api/jobs/ROUTE-JOB', 'PATCH', {
      status: 'printing',
    });
    assert.equal(patchJob.status, 200);
    assert.equal(
      ((await patchJob.json()) as { job: { status: string } }).job.status,
      'printing'
    );

    const releaseJob = await request('/api/jobs/ROUTE-JOB/release', 'POST', {});
    assert.equal(releaseJob.status, 200);
    assert.equal(((await releaseJob.json()) as { ok: boolean }).ok, true);

    const stationUpdate = await request(
      '/api/agent/station-state',
      'POST',
      { email: shopEmail, deviceId: agentOneId, mainPrinter: printer.name },
      token
    );
    assert.equal(stationUpdate.status, 200);
    assert.equal(((await stationUpdate.json()) as { ok: boolean }).ok, true);

    const printersResponse = await request(
      `/api/agent/printers?email=${encodeURIComponent(shopEmail)}`,
      'GET',
      undefined,
      token
    );
    assert.equal(printersResponse.status, 200);
    assert.equal(((await printersResponse.json()) as { ok: boolean }).ok, true);

    const rotation = await request(
      '/api/agent/token/rotate',
      'POST',
      { deviceId: agentOneId },
      token
    );
    assert.equal(rotation.status, 200);
    const firstRotation = (await rotation.json()) as {
      accessToken: string;
      refreshToken: string;
    };
    const aliasRotation = await request(
      '/api/agent/rotate-key',
      'POST',
      { deviceId: agentOneId },
      firstRotation.accessToken
    );
    assert.equal(aliasRotation.status, 200);
    const secondRotation = (await aliasRotation.json()) as { accessToken: string };

    const deleteJob = await request('/api/jobs/ROUTE-JOB', 'DELETE');
    assert.equal(deleteJob.status, 200);
    assert.deepEqual(await deleteJob.json(), { ok: true });

    const reset = await request('/api/admin/reset', 'DELETE');
    assert.equal(reset.status, 200);
    assert.deepEqual(await reset.json(), { ok: true });
    const emptyStateResponse = await request('/api/state');
    const emptyState = (await emptyStateResponse.json()) as {
      shop: null;
      jobs: unknown[];
    };
    assert.equal(emptyState.shop, null);
    assert.deepEqual(emptyState.jobs, []);
    assert.notEqual(secondRotation.accessToken, token);
  } finally {
    if (child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    await rm(dataDir, { recursive: true, force: true });
  }
});
