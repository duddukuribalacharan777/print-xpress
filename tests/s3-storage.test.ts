import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import {
  createB2S3FileStorageFromEnvironment,
  S3CompatiblePrintXpressFileStorage,
  type B2S3Configuration,
} from '../file-storage.ts';

const testConfiguration: B2S3Configuration = {
  endpoint: 'https://s3.test.invalid',
  region: 'test-region-1',
  bucketName: 'printxpress-test-bucket',
  applicationKeyId: 'test-key-id-not-a-credential',
  applicationKey: 'test-application-key-not-a-credential',
  forcePathStyle: true,
};

async function listen(
  handler: (request: IncomingMessage, response: ServerResponse) => void
): Promise<{ server: Server; endpoint: string }> {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  return { server, endpoint: `http://127.0.0.1:${address.port}` };
}

async function close(server: Server): Promise<void> {
  if (!server.listening) return;
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  );
}

async function readRequestBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function respondXml(response: ServerResponse, xml: string, status = 200): void {
  response.writeHead(status, { 'Content-Type': 'application/xml' });
  response.end(xml);
}

test('S3 adapter uploads, downloads metadata, deletes, and paginates listing', async () => {
  const objects = new Map<string, { body: Buffer; contentType: string; sha256: string }>();
  const listRequests: URL[] = [];
  let requestWasSigned = false;
  let publicAclWasRequested = false;
  const { server, endpoint } = await listen(async (request, response) => {
    const url = new URL(request.url || '/', `http://${request.headers.host}`);
    const key = decodeURIComponent(
      url.pathname.slice(`/${testConfiguration.bucketName}/`.length)
    );
    requestWasSigned ||= String(request.headers.authorization || '').startsWith(
      'AWS4-HMAC-SHA256 '
    );
    publicAclWasRequested ||= request.headers['x-amz-acl'] === 'public-read';

    if (request.method === 'PUT') {
      objects.set(key, {
        body: await readRequestBody(request),
        contentType: String(request.headers['content-type'] || ''),
        sha256: String(request.headers['x-amz-meta-sha256'] || ''),
      });
      respondXml(response, '<PutObjectResult/>');
      return;
    }

    if (request.method === 'GET' && url.searchParams.get('list-type') === '2') {
      listRequests.push(url);
      if (!url.searchParams.has('continuation-token')) {
        respondXml(
          response,
          '<ListBucketResult><Prefix>jobs/</Prefix><IsTruncated>true</IsTruncated>' +
            '<NextContinuationToken>page-two</NextContinuationToken>' +
            '<Contents><Key>jobs/one.pdf</Key><Size>1</Size></Contents></ListBucketResult>'
        );
      } else {
        respondXml(
          response,
          '<ListBucketResult><Prefix>jobs/</Prefix><IsTruncated>false</IsTruncated>' +
            '<Contents><Key>jobs/two.pdf</Key><Size>1</Size></Contents></ListBucketResult>'
        );
      }
      return;
    }

    if (request.method === 'GET') {
      const object = objects.get(key);
      if (!object) {
        respondXml(response, '<Error><Code>NoSuchKey</Code></Error>', 404);
        return;
      }
      response.writeHead(200, {
        'Content-Type': object.contentType,
        'x-amz-meta-sha256': object.sha256,
        'Content-Length': object.body.length,
      });
      response.end(object.body);
      return;
    }

    if (request.method === 'DELETE') {
      objects.delete(key);
      response.writeHead(204);
      response.end();
      return;
    }

    response.writeHead(405);
    response.end();
  });
  const storage = new S3CompatiblePrintXpressFileStorage(
    { ...testConfiguration, endpoint },
  );
  const bytes = Buffer.from('%PDF-1.4\nS3 adapter test\n%%EOF\n', 'ascii');
  const sha256 = 'a'.repeat(64);

  try {
    await storage.put('jobs/test/file.pdf', bytes, {
      contentType: 'application/pdf',
      sha256,
    });
    assert.equal(requestWasSigned, true);
    assert.equal(publicAclWasRequested, false);
    const downloaded = await storage.get('jobs/test/file.pdf');
    assert(downloaded);
    assert.deepEqual(Buffer.from(downloaded.body), bytes);
    assert.equal(downloaded.contentType, 'application/pdf');
    assert.equal(downloaded.customMetadata.sha256, sha256);

    assert.equal(await storage.get('jobs/missing.pdf'), null);
    assert.deepEqual(await storage.list('jobs/'), ['jobs/one.pdf', 'jobs/two.pdf']);
    assert.equal(listRequests.length, 2);
    assert.equal(listRequests[0].searchParams.get('prefix'), 'jobs/');
    assert.equal(
      listRequests[1].searchParams.get('continuation-token'),
      'page-two'
    );

    await storage.delete('jobs/test/file.pdf');
    assert.equal(await storage.get('jobs/test/file.pdf'), null);
  } finally {
    await close(server);
  }
});

test('S3 adapter uploads a full 25 MiB PDF body', async () => {
  let receivedLength = 0;
  const { server, endpoint } = await listen(async (request, response) => {
    receivedLength = (await readRequestBody(request)).length;
    respondXml(response, '<PutObjectResult/>');
  });
  const storage = new S3CompatiblePrintXpressFileStorage({
    ...testConfiguration,
    endpoint,
  });

  try {
    const bytes = new Uint8Array(25 * 1024 * 1024);
    await storage.put('jobs/large/document.pdf', bytes, {
      contentType: 'application/pdf',
      sha256: 'b'.repeat(64),
    });
    assert.equal(receivedLength, 25 * 1024 * 1024);
  } finally {
    await close(server);
  }
});

test('S3 adapter sanitizes failed uploads and enforces a request timeout', async () => {
  const { server, endpoint } = await listen((_request, response) => {
    respondXml(response, '<Error><Code>InternalError</Code></Error>', 500);
  });
  const storage = new S3CompatiblePrintXpressFileStorage({
    ...testConfiguration,
    endpoint,
  });

  try {
    await assert.rejects(
      storage.put('jobs/failure.pdf', new Uint8Array([1]), {
        contentType: 'application/pdf',
        sha256: 'c'.repeat(64),
      }),
      (error: Error) => {
        assert.match(error.message, /S3-compatible storage upload operation failed/);
        assert.doesNotMatch(error.message, /test-key-id-not-a-credential/);
        assert.doesNotMatch(error.message, /test-application-key-not-a-credential/);
        return true;
      }
    );
  } finally {
    await close(server);
  }

  const slowServer = await listen((_request, response) => {
    setTimeout(() => {
      if (!response.destroyed) respondXml(response, '<PutObjectResult/>');
    }, 250);
  });
  const timedStorage = new S3CompatiblePrintXpressFileStorage(
    { ...testConfiguration, endpoint: slowServer.endpoint, requestTimeoutMs: 40 }
  );
  try {
    await assert.rejects(
      timedStorage.put('jobs/timeout.pdf', new Uint8Array([1]), {
        contentType: 'application/pdf',
        sha256: 'd'.repeat(64),
      }),
      /S3-compatible storage upload operation failed/
    );
  } finally {
    await close(slowServer.server);
  }
});

test('B2 configuration reports missing variable names without exposing values', () => {
  assert.equal(createB2S3FileStorageFromEnvironment({}), undefined);
  assert.throws(
    () =>
      createB2S3FileStorageFromEnvironment(
        { B2_APPLICATION_KEY: 'test-application-key-not-a-credential' },
        true
      ),
    (error: Error) => {
      assert.equal(
        error.message,
        'Backblaze B2 configuration is incomplete. Set required variable(s): ' +
          'B2_S3_ENDPOINT, B2_S3_REGION, B2_BUCKET_NAME, B2_APPLICATION_KEY_ID.'
      );
      assert.doesNotMatch(error.message, /test-application-key-not-a-credential/);
      return true;
    }
  );
});

test('B2 configuration errors do not expose values from incorrect configuration', () => {
  assert.throws(
    () =>
      new S3CompatiblePrintXpressFileStorage({
        ...testConfiguration,
        endpoint: 'https://test-id:test-key@s3.test.invalid',
      }),
    (error: Error) => {
      assert.equal(
        error.message,
        'B2_S3_ENDPOINT must be an absolute HTTP or HTTPS URL without credentials.'
      );
      assert.doesNotMatch(error.message, /test-id|test-key|s3\.test\.invalid/);
      return true;
    }
  );
});
