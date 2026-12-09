import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp, createInitialSubscriptionForShop, isVirtualNonHardwarePrinter } from '../app.ts';
import { JsonFilePrintXpressRepository } from '../json-file-repository.ts';

const routes: Array<{ method: string; path: string }> = [
  { method: 'GET', path: '/api/state' },
  { method: 'POST', path: '/api/platform/login' },
  { method: 'POST', path: '/api/platform/change-password' },
  { method: 'GET', path: '/api/platform/overview' },
  { method: 'PUT', path: '/api/platform/settings' },
  { method: 'DELETE', path: '/api/platform/shops/route-smoke-shop' },
  { method: 'POST', path: '/api/subscription/check-eligibility' },
  { method: 'POST', path: '/api/subscription/test-clock' },
  { method: 'POST', path: '/api/auth/register' },
  { method: 'POST', path: '/api/auth/login' },
  { method: 'POST', path: '/api/auth/change-password' },
  { method: 'PUT', path: '/api/shop/update' },
  { method: 'POST', path: '/api/jobs' },
  { method: 'PATCH', path: '/api/jobs/route-smoke-job' },
  { method: 'POST', path: '/api/jobs/route-smoke-job/release' },
  { method: 'DELETE', path: '/api/jobs/route-smoke-job' },
  { method: 'POST', path: '/api/agent/pairing-code' },
  { method: 'POST', path: '/api/agent/pair' },
  { method: 'GET', path: '/api/agent/pairing-status/000000' },
  { method: 'POST', path: '/api/agent/rotate-key' },
  { method: 'POST', path: '/api/agent/token/rotate' },
  { method: 'POST', path: '/api/agent/heartbeat' },
  { method: 'GET', path: '/api/agent/printers' },
  { method: 'POST', path: '/api/agent/printers' },
  { method: 'POST', path: '/api/agent/station-state' },
  { method: 'POST', path: '/api/agent/refresh-printers' },
  { method: 'GET', path: '/api/agent/jobs/next' },
  { method: 'GET', path: '/api/agent/jobs/poll' },
  { method: 'POST', path: '/api/agent/jobs/route-smoke-job/claim' },
  { method: 'GET', path: '/api/agent/jobs/route-smoke-job/download' },
  { method: 'POST', path: '/api/agent/jobs/route-smoke-job/status' },
  { method: 'POST', path: '/api/agent/test-print' },
  { method: 'POST', path: '/api/agent/revoke' },
  { method: 'DELETE', path: '/api/agent/devices/route-smoke-device' },
  { method: 'GET', path: '/api/agent/download-installer' },
  { method: 'DELETE', path: '/api/admin/reset' },
];

test('all 36 API route declarations resolve through the JSON-backed app', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'px-api-route-coverage-'));
  const repository = new JsonFilePrintXpressRepository({
    dataDir,
    isVirtualNonHardwarePrinter,
    createInitialSubscriptionForShop,
  });
  const app = await createApp(repository, {
    adminBootstrapPassword: 'route-coverage-bootstrap-password-long-enough',
    agentSignedUrlSecret: 'route-coverage-agent-signed-url-secret',
    production: true,
    serveFrontend: false,
  });
  const server = createServer(app);

  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert(address && typeof address !== 'string');

    assert.equal(routes.length, 36);
    for (const route of routes) {
      const response = await fetch(`http://127.0.0.1:${address.port}${route.path}`, {
        method: route.method,
        headers: { 'Content-Type': 'application/json' },
        body: ['GET', 'DELETE'].includes(route.method) ? undefined : '{}',
      });
      const contentType = response.headers.get('content-type') || '';
      assert.ok(
        response.status !== 404 || contentType.includes('application/json'),
        `${route.method} ${route.path} fell through to Express's unhandled 404`
      );
    }
  } finally {
    if (server.listening) {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    }
    await rm(dataDir, { recursive: true, force: true });
  }
});
