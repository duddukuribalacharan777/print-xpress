const PASSWORD_HASH_ALGORITHM = 'pbkdf2-sha256';
const PASSWORD_HASH_VERSION = 'v1';
export const PASSWORD_HASH_ITERATIONS = 600_000;
const MIN_SUPPORTED_ITERATIONS = PASSWORD_HASH_ITERATIONS;
const MAX_SUPPORTED_ITERATIONS = 2_000_000;
const PASSWORD_SALT_BYTES = 16;
const PASSWORD_HASH_BYTES = 32;

export type PasswordCryptoOperationStage =
  | 'pbkdf2-import-key'
  | 'pbkdf2-derive-bits';

const passwordCryptoOperationStages = new WeakMap<object, PasswordCryptoOperationStage>();

export function getPasswordCryptoOperationStage(
  error: unknown
): PasswordCryptoOperationStage | undefined {
  if (
    (typeof error === 'object' && error !== null) ||
    typeof error === 'function'
  ) {
    return passwordCryptoOperationStages.get(error);
  }
  return undefined;
}

export interface PasswordVerification {
  valid: boolean;
  needsUpgrade: boolean;
}

export interface ExpectedPasswordCredential {
  hash: string | null;
  legacyPassword: string | null;
}

interface ParsedPasswordHash {
  iterations: number;
  salt: Uint8Array;
  derivedHash: Uint8Array;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(value: string): Uint8Array | null {
  if (!/^(?:[0-9a-f]{2})+$/i.test(value)) return null;
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function parsePasswordHash(encoded: string): ParsedPasswordHash | null {
  const parts = encoded.split('$');
  if (
    parts.length !== 5 ||
    parts[0] !== PASSWORD_HASH_ALGORITHM ||
    parts[1] !== PASSWORD_HASH_VERSION
  ) {
    return null;
  }

  const iterations = Number(parts[2]);
  if (
    !Number.isSafeInteger(iterations) ||
    iterations < MIN_SUPPORTED_ITERATIONS ||
    iterations > MAX_SUPPORTED_ITERATIONS
  ) {
    return null;
  }

  const salt = hexToBytes(parts[3]);
  const derivedHash = hexToBytes(parts[4]);
  if (
    !salt ||
    salt.byteLength < PASSWORD_SALT_BYTES ||
    !derivedHash ||
    derivedHash.byteLength !== PASSWORD_HASH_BYTES
  ) {
    return null;
  }
  return { iterations, salt, derivedHash };
}

async function derivePasswordHash(
  password: string,
  salt: Uint8Array,
  iterations: number
): Promise<Uint8Array> {
  const passwordBytes = new TextEncoder().encode(password);
  try {
    // Pass importKey standalone ArrayBuffers, matching the Workers Web Crypto input contract.
    const passwordBuffer = new ArrayBuffer(passwordBytes.byteLength);
    new Uint8Array(passwordBuffer).set(passwordBytes);
    const saltBuffer = new ArrayBuffer(salt.byteLength);
    new Uint8Array(saltBuffer).set(salt);
    const passwordKey = await runPasswordCryptoOperation(
      'pbkdf2-import-key',
      () =>
        globalThis.crypto.subtle.importKey(
          'raw',
          passwordBuffer,
          'PBKDF2',
          false,
          ['deriveBits']
        )
    );
    const derivedBits = await runPasswordCryptoOperation(
      'pbkdf2-derive-bits',
      () =>
        globalThis.crypto.subtle.deriveBits(
          {
            name: 'PBKDF2',
            hash: 'SHA-256',
            salt: saltBuffer,
            iterations,
          },
          passwordKey,
          PASSWORD_HASH_BYTES * 8
        )
    );
    return new Uint8Array(derivedBits);
  } catch (error) {
    throw error;
  }
}

async function runPasswordCryptoOperation<T>(
  stage: PasswordCryptoOperationStage,
  operation: () => Promise<T>
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (
      (typeof error === 'object' && error !== null) ||
      typeof error === 'function'
    ) {
      passwordCryptoOperationStages.set(error, stage);
    }
    throw error;
  }
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  let difference = left.byteLength ^ right.byteLength;
  const length = Math.max(left.byteLength, right.byteLength);
  for (let index = 0; index < length; index += 1) {
    difference |= (left[index] || 0) ^ (right[index] || 0);
  }
  return difference === 0;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(PASSWORD_SALT_BYTES));
  const derivedHash = await derivePasswordHash(password, salt, PASSWORD_HASH_ITERATIONS);
  return [
    PASSWORD_HASH_ALGORITHM,
    PASSWORD_HASH_VERSION,
    String(PASSWORD_HASH_ITERATIONS),
    bytesToHex(salt),
    bytesToHex(derivedHash),
  ].join('$');
}

export async function verifyPassword(
  password: string,
  passwordHash?: string,
  legacyPassword?: string
): Promise<PasswordVerification> {
  if (passwordHash !== undefined) {
    const parsed = parsePasswordHash(passwordHash);
    if (!parsed) return { valid: false, needsUpgrade: false };
    const candidateHash = await derivePasswordHash(
      password,
      parsed.salt,
      parsed.iterations
    );
    return {
      valid: constantTimeEqual(candidateHash, parsed.derivedHash),
      needsUpgrade: false,
    };
  }

  if (legacyPassword === undefined) return { valid: false, needsUpgrade: false };
  const valid = constantTimeEqual(
    new TextEncoder().encode(password),
    new TextEncoder().encode(legacyPassword)
  );
  return {
    valid,
    needsUpgrade: valid,
  };
}

export function expectedPasswordCredential(
  passwordHash?: string,
  legacyPassword?: string
): ExpectedPasswordCredential {
  return {
    hash: passwordHash ?? null,
    legacyPassword: legacyPassword ?? null,
  };
}
