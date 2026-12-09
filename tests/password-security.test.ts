import assert from 'node:assert/strict';
import test from 'node:test';
import {
  hashPassword,
  PASSWORD_HASH_ITERATIONS,
  verifyPassword,
} from '../password-security.ts';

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
