import assert from 'node:assert/strict';
import test from 'node:test';
import { sanitizeErrorDiagnostics } from '../error-diagnostics.ts';

test('sanitized diagnostics redact sensitive messages and stack locations', () => {
  const error = new Error(
    'Customer Jane Doe jane.doe@example.invalid password=hunter2 token=abc123 ' +
      'https://worker.example.test/path?secret=hidden'
  );
  error.name = 'NotSupportedError';
  error.stack = [
    `${error.name}: ${error.message}`,
    '    at requestHandler (https://worker.example.test/worker.ts?token=stack-secret:42:7)',
    '    at Object.<anonymous> (C:\\private\\customer-record.pdf:91:3)',
  ].join('\n');

  const diagnostics = sanitizeErrorDiagnostics(error);
  const serialized = JSON.stringify(diagnostics);

  assert.equal(diagnostics.name, 'NotSupportedError');
  assert.equal(diagnostics.message, '[redacted]');
  assert.deepEqual(diagnostics.stackFrames, [
    'requestHandler (worker.ts:42)',
    'Object.<anonymous> (<redacted-file>:91)',
  ]);
  for (const sensitiveValue of [
    'Jane Doe',
    'jane.doe@example.invalid',
    'hunter2',
    'abc123',
    'worker.example.test',
    'stack-secret',
    'customer-record.pdf',
  ]) {
    assert.equal(serialized.includes(sensitiveValue), false);
  }
});

test('sanitized diagnostics preserve an allowlisted generic runtime message', () => {
  const error = new Error('The operation is not supported');
  error.name = 'NotSupportedError';
  error.stack = `${error.name}: ${error.message}`;

  assert.deepEqual(sanitizeErrorDiagnostics(error), {
    name: 'NotSupportedError',
    message: 'the operation is not supported',
    stackFrames: [],
  });
});
