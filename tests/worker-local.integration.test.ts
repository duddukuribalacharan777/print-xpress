import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wrangler = path.join(projectRoot, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

interface WorkerStartupDiagnostics {
  environment: string;
  deploymentVersionId: string;
  b2Bindings: Record<string, boolean>;
}

function runLocalWrangler(args: string[]): string {
  const result = spawnSync(process.execPath, [wrangler, ...args], {
    cwd: projectRoot,
    encoding: 'utf8',
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `Local Wrangler command failed (${args.join(' ')}):\n${result.stdout}\n${result.stderr}`
    );
  }
  return `${result.stdout}\n${result.stderr}`;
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

async function waitForWorker(
  child: ChildProcess,
  url: string,
  output: () => string
): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Local Worker exited before readiness.\n${output()}`);
    }
    try {
      const response = await fetch(`${url}/api/state`, {
        signal: AbortSignal.timeout(2_000),
      });
      if (response.ok) return;
      await response.body?.cancel();
      await delay(250);
    } catch {
      await delay(250);
    }
  }
  throw new Error(`Timed out waiting for the local Worker.\n${output()}`);
}

async function waitForWorkerResponse(
  child: ChildProcess,
  url: string,
  output: () => string
): Promise<Response> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Local Worker exited before responding.\n${output()}`);
    }
    try {
      return await fetch(`${url}/api/state`, {
        signal: AbortSignal.timeout(2_000),
      });
    } catch {
      await delay(250);
    }
  }
  throw new Error(`Timed out waiting for a local Worker response.\n${output()}`);
}

function readWorkerStartupDiagnostics(output: string): WorkerStartupDiagnostics {
  const match = output.match(/PrintXpress Worker startup: (\{[^\r\n]*\})/);
  assert(match, `Worker startup diagnostics were not logged.\n${output}`);
  return JSON.parse(match[1]) as WorkerStartupDiagnostics;
}

test('Worker serves API requests from local D1 with B2 S3 configuration and no R2 binding', async () => {
  const persistenceDir = await mkdtemp(path.join(os.tmpdir(), 'px-worker-local-'));
  const port = await getFreePort();
  const qrBytes = Buffer.from('worker-local QR fixture');
  const qrSha256 = createHash('sha256').update(qrBytes).digest('hex');
  const s3Server = createServer((_request, response) => {
    response.writeHead(200, {
      'Content-Length': qrBytes.byteLength,
      'Content-Type': 'image/png',
      'x-amz-meta-sha256': qrSha256,
    });
    response.end(qrBytes);
  });
  s3Server.listen(0, '127.0.0.1');
  await once(s3Server, 'listening');
  const s3Address = s3Server.address();
  assert(s3Address && typeof s3Address !== 'string');
  let child: ChildProcess | undefined;
  let workerOutput = '';
  try {
    runLocalWrangler([
      'd1',
      'migrations',
      'apply',
      'DB',
      '--local',
      '--persist-to',
      persistenceDir,
      '--force',
    ]);
    runLocalWrangler([
      'd1',
      'execute',
      'DB',
      '--local',
      '--persist-to',
      persistenceDir,
      '--command',
      `INSERT INTO platform_settings (singleton_key, data_json) VALUES ('singleton', '{"adminEmail":"worker-local-admin@example.invalid"}')`,
    ]);
    child = spawn(
      process.execPath,
      [
        wrangler,
        'dev',
        '--local',
        '--ip',
        '127.0.0.1',
        '--port',
        String(port),
        '--persist-to',
        persistenceDir,
        '--var',
        'ENVIRONMENT:staging',
        '--var',
        'AGENT_SIGNED_URL_SECRET:worker-local-test-signed-url-secret',
        '--var',
        'PRINTXPRESS_ADMIN_BOOTSTRAP_PASSWORD:worker-local-test-bootstrap-secret',
        '--var',
        `B2_S3_ENDPOINT:http://127.0.0.1:${s3Address.port}`,
        '--var',
        'B2_S3_REGION:test-region-1',
        '--var',
        'B2_BUCKET_NAME:printxpress-test-bucket',
        '--var',
        'B2_APPLICATION_KEY_ID:test-key-id-not-a-credential',
        '--var',
        'B2_APPLICATION_KEY:test-application-key-not-a-credential',
        '--show-interactive-dev-session',
        'false',
        '--log-level',
        'info',
      ],
      {
        cwd: projectRoot,
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    child.stdout?.on('data', (chunk: Buffer) => {
      workerOutput += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      workerOutput += chunk.toString();
    });

    const baseUrl = `http://127.0.0.1:${port}`;
    await waitForWorker(child, baseUrl, () => workerOutput);
    const startupDiagnostics = readWorkerStartupDiagnostics(workerOutput);
    assert.equal(startupDiagnostics.environment, 'staging');
    assert.equal(startupDiagnostics.deploymentVersionId, 'unavailable');
    assert.deepEqual(startupDiagnostics.b2Bindings, {
      B2_S3_ENDPOINT: true,
      B2_S3_REGION: true,
      B2_BUCKET_NAME: true,
      B2_APPLICATION_KEY_ID: true,
      B2_APPLICATION_KEY: true,
    });
    const adminLogin = await fetch(`${baseUrl}/api/platform/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'worker-local-admin@example.invalid',
        password: 'worker-local-test-bootstrap-secret',
      }),
    });
    assert.equal(adminLogin.status, 200);
    await adminLogin.body?.cancel();
    assert.equal(workerOutput.includes('worker-local-test-bootstrap-secret'), false);

    const startupLog = workerOutput
      .split(/\r?\n/)
      .find((line) => line.includes('PrintXpress Worker startup:'));
    assert(startupLog);
    for (const configuredValue of [
      `http://127.0.0.1:${s3Address.port}`,
      'test-region-1',
      'printxpress-test-bucket',
      'test-key-id-not-a-credential',
      'test-application-key-not-a-credential',
    ]) {
      assert.equal(startupLog.includes(configuredValue), false);
    }

    runLocalWrangler([
      'd1',
      'execute',
      'DB',
      '--local',
      '--persist-to',
      persistenceDir,
      '--command',
      `UPDATE platform_settings SET data_json = json_set(data_json, '$.adminPasswordHash', 'local-test-hash', '$.planPaymentQrObjectKey', 'diagnostics/worker-test-qr.png', '$.planPaymentQrSha256', '${qrSha256}', '$.planPaymentQrContentType', 'image/png') WHERE singleton_key = 'singleton'`,
    ]);
    const qrKeyCheck = runLocalWrangler([
      'd1',
      'execute',
      'DB',
      '--local',
      '--persist-to',
      persistenceDir,
      '--command',
      `SELECT json_extract(data_json, '$.planPaymentQrObjectKey') AS qr_key FROM platform_settings WHERE singleton_key = 'singleton'`,
    ]);
    assert.match(qrKeyCheck, /diagnostics\/worker-test-qr\.png/);

    const response = await fetch(`${baseUrl}/api/state`);
    assert.equal(response.status, 200);
    const state = (await response.json()) as {
      platformSettings: { planPaymentQrDataUrl?: string };
    };
    assert.equal(
      state.platformSettings.planPaymentQrDataUrl,
      `data:image/png;base64,${qrBytes.toString('base64')}`
    );

    const overviewResponse = await fetch(`${baseUrl}/api/platform/overview`);
    assert.equal(overviewResponse.status, 200);
    const overview = (await overviewResponse.json()) as {
      platformSettings: { planPaymentQrDataUrl?: string };
    };
    assert.equal(
      overview.platformSettings.planPaymentQrDataUrl,
      `data:image/png;base64,${qrBytes.toString('base64')}`
    );

    const internalAsset = await fetch(
      `${baseUrl}/_internal/agent-dist/PrintXpressNative.exe`
    );
    assert.equal(internalAsset.status, 404);
    assert.doesNotMatch(workerOutput, /test-application-key-not-a-credential/);
  } finally {
    if (child && child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    await rm(persistenceDir, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 250,
    });
    s3Server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      s3Server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});

test('Worker returns a safe operator diagnostic when B2 configuration is missing', async () => {
  const persistenceDir = await mkdtemp(path.join(os.tmpdir(), 'px-worker-missing-b2-'));
  const port = await getFreePort();
  let child: ChildProcess | undefined;
  let workerOutput = '';
  try {
    child = spawn(
      process.execPath,
      [
        wrangler,
        'dev',
        '--local',
        '--ip',
        '127.0.0.1',
        '--port',
        String(port),
        '--persist-to',
        persistenceDir,
        '--var',
        'ENVIRONMENT:',
        '--var',
        'B2_S3_ENDPOINT:',
        '--var',
        'B2_S3_REGION:',
        '--var',
        'B2_BUCKET_NAME:',
        '--var',
        'B2_APPLICATION_KEY_ID:',
        '--var',
        'B2_APPLICATION_KEY:',
        '--show-interactive-dev-session',
        'false',
        '--log-level',
        'info',
      ],
      {
        cwd: projectRoot,
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    child.stdout?.on('data', (chunk: Buffer) => {
      workerOutput += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      workerOutput += chunk.toString();
    });

    const response = await waitForWorkerResponse(
      child,
      `http://127.0.0.1:${port}`,
      () => workerOutput
    );
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      error:
        'Backblaze B2 configuration is incomplete. Set required variable(s): ' +
        'B2_S3_ENDPOINT, B2_S3_REGION, B2_BUCKET_NAME, ' +
        'B2_APPLICATION_KEY_ID, B2_APPLICATION_KEY.',
    });
    const startupDiagnostics = readWorkerStartupDiagnostics(workerOutput);
    assert.equal(startupDiagnostics.environment, 'unavailable');
    assert.equal(startupDiagnostics.deploymentVersionId, 'unavailable');
    assert.deepEqual(startupDiagnostics.b2Bindings, {
      B2_S3_ENDPOINT: false,
      B2_S3_REGION: false,
      B2_BUCKET_NAME: false,
      B2_APPLICATION_KEY_ID: false,
      B2_APPLICATION_KEY: false,
    });
    assert.doesNotMatch(workerOutput, /applicationKey|secretAccessKey|credential values/i);
  } finally {
    if (child && child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    await rm(persistenceDir, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 250,
    });
  }
});
