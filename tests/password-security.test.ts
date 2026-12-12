import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import test from 'node:test';
import {
  getPasswordCryptoOperationStage,
  hashPassword,
  PASSWORD_HASH_ITERATIONS,
  verifyPassword,
} from '../password-security.ts';
import { sanitizeErrorDiagnostics } from '../error-diagnostics.ts';

test('password hashes use the configured PBKDF2 profile and independent salts', async () => {
  const firstHash = await hashPassword('Correct Horse Battery Staple');
  const secondHash = await hashPassword('Correct Horse Battery Staple');
  const parts = firstHash.split('$');

  assert.equal(parts[0], 'pbkdf2-sha256');
  assert.equal(parts[1], 'v1');
  assert.equal(Number(parts[2]), PASSWORD_HASH_ITERATIONS);
  assert.equal(PASSWORD_HASH_ITERATIONS, 600_000);
  assert.equal(parts[3].length, 32);
  assert.equal(parts[4].length, 64);
  assert.notEqual(parts[3], secondHash.split('$')[3]);
  assert.notEqual(firstHash, secondHash);
  assert.equal(firstHash.includes('Correct Horse Battery Staple'), false);

  assert.deepEqual(await verifyPassword('Correct Horse Battery Staple', firstHash), {
    valid: true,
    needsUpgrade: false,
  });
  assert.deepEqual(await verifyPassword('incorrect password', firstHash), {
    valid: false,
    needsUpgrade: false,
  });
  assert.deepEqual(await verifyPassword('password', 'pbkdf2-sha256$v1$1$00$00'), {
    valid: false,
    needsUpgrade: false,
  });
});

test('legacy plaintext verifies only during transition and is marked for upgrade', async () => {
  assert.deepEqual(await verifyPassword('legacy-password', undefined, 'legacy-password'), {
    valid: true,
    needsUpgrade: true,
  });
  assert.deepEqual(await verifyPassword('incorrect', undefined, 'legacy-password'), {
    valid: false,
    needsUpgrade: false,
  });
  assert.deepEqual(
    await verifyPassword('legacy-password', 'pbkdf2-sha256$malformed', 'legacy-password'),
    { valid: false, needsUpgrade: false }
  );
});

test('existing PBKDF2-HMAC-SHA-256 hashes remain verifiable', async () => {
  const password = 'existing-stored-password';
  const salt = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
  const derivedHash = pbkdf2Sync(
    password,
    salt,
    PASSWORD_HASH_ITERATIONS,
    32,
    'sha256'
  ).toString('hex');
  const storedHash = [
    'pbkdf2-sha256',
    'v1',
    String(PASSWORD_HASH_ITERATIONS),
    salt.toString('hex'),
    derivedHash,
  ].join('$');

  assert.deepEqual(await verifyPassword(password, storedHash), {
    valid: true,
    needsUpgrade: false,
  });
  assert.deepEqual(await verifyPassword('incorrect password', storedHash), {
    valid: false,
    needsUpgrade: false,
  });
});

test('malformed PBKDF2 hashes are rejected without deriving a password key', async () => {
  const malformedHashes = [
    'pbkdf2-sha256$v2$600000$00112233445566778899aabbccddeeff$' + 'a'.repeat(64),
    'pbkdf2-sha256$v1$599999$00112233445566778899aabbccddeeff$' + 'a'.repeat(64),
    'pbkdf2-sha256$v1$2000001$00112233445566778899aabbccddeeff$' + 'a'.repeat(64),
    'pbkdf2-sha256$v1$600000$not-hex$' + 'a'.repeat(64),
    'pbkdf2-sha256$v1$600000$00112233445566778899aabbccddeeff$abcd',
  ];

  for (const malformedHash of malformedHashes) {
    assert.deepEqual(await verifyPassword('any password', malformedHash), {
      valid: false,
      needsUpgrade: false,
    });
  }
});

test('PBKDF2 importKey failures retain the original error and identify the stage', async () => {
  const error = new Error('sensitive test detail');
  error.name = 'NotSupportedError';
  const originalStack = error.stack;
  const subtle = globalThis.crypto.subtle;
  const originalImportKey = subtle.importKey;
  Object.defineProperty(subtle, 'importKey', {
    configurable: true,
    writable: true,
    value: async () => {
      throw error;
    },
  });

  try {
    await assert.rejects(hashPassword('stage-test-password'), (caught: unknown) => {
      assert.strictEqual(caught, error);
      assert.equal(error.name, 'NotSupportedError');
      assert.equal(error.stack, originalStack);
      assert.equal(getPasswordCryptoOperationStage(caught), 'pbkdf2-import-key');
      const diagnostics = sanitizeErrorDiagnostics(caught);
      assert.equal(diagnostics.operationStage, 'pbkdf2-import-key');
      assert.equal(diagnostics.message, '[redacted]');
      assert.equal(JSON.stringify(diagnostics).includes('sensitive test detail'), false);
      return true;
    });
  } finally {
    Object.defineProperty(subtle, 'importKey', {
      configurable: true,
      writable: true,
      value: originalImportKey,
    });
  }
});

test('PBKDF2 deriveBits failures retain the original error and identify the stage', async () => {
  const error = new Error('sensitive test detail');
  error.name = 'NotSupportedError';
  const originalStack = error.stack;
  const subtle = globalThis.crypto.subtle;
  const originalDeriveBits = subtle.deriveBits;
  Object.defineProperty(subtle, 'deriveBits', {
    configurable: true,
    writable: true,
    value: async () => {
      throw error;
    },
  });

  try {
    await assert.rejects(hashPassword('stage-test-password'), (caught: unknown) => {
      assert.strictEqual(caught, error);
      assert.equal(error.name, 'NotSupportedError');
      assert.equal(error.stack, originalStack);
      assert.equal(getPasswordCryptoOperationStage(caught), 'pbkdf2-derive-bits');
      const diagnostics = sanitizeErrorDiagnostics(caught);
      assert.equal(diagnostics.operationStage, 'pbkdf2-derive-bits');
      assert.equal(diagnostics.message, '[redacted]');
      assert.equal(JSON.stringify(diagnostics).includes('sensitive test detail'), false);
      return true;
    });
  } finally {
    Object.defineProperty(subtle, 'deriveBits', {
      configurable: true,
      writable: true,
      value: originalDeriveBits,
    });
  }
});
