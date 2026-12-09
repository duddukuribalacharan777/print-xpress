import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wrangler = path.join(projectRoot, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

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
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`Local Worker exited before readiness.\n${output()}`);
    }
    try {
      const response = await fetch(`${url}/api/state`, {
        signal: AbortSignal.timeout(2_000),
      });
      if (response.ok) return;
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
  for (let attempt = 0; attempt < 30; attempt += 1) {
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

test('Worker serves API requests from local D1 with B2 S3 configuration and no R2 binding', async () => {
  const persistenceDir = await mkdtemp(path.join(os.tmpdir(), 'px-worker-local-'));
  const port = await getFreePort();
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
      `UPDATE platform_settings SET data_json = json_set(data_json, '$.adminPasswordHash', 'local-test-hash') WHERE singleton_key = 'singleton'`,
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
        'AGENT_SIGNED_URL_SECRET:worker-local-test-signed-url-secret',
        '--var',
        'PRINTXPRESS_ADMIN_BOOTSTRAP_PASSWORD:worker-local-test-bootstrap-secret',
        '--var',
        'B2_S3_ENDPOINT:https://s3.test.invalid',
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
        'error',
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
    const response = await fetch(`${baseUrl}/api/state`);
    assert.equal(response.status, 200);
    assert.equal(typeof (await response.json()), 'object');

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
        'error',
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
