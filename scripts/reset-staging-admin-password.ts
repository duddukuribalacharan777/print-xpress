import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { hashPassword, verifyPassword } from '../password-security.ts';

type JsonRecord = Record<string, unknown>;

function databaseFileArgument(): string {
  const index = process.argv.indexOf('--database-file');
  const file = index >= 0 ? process.argv[index + 1] : undefined;
  if (!file || !path.isAbsolute(file) || path.basename(file) !== 'printxpress-db.reset.json') {
    throw new Error('Invalid temporary database path.');
  }

  const relativePath = path.relative(os.tmpdir(), path.resolve(file));
  if (
    !relativePath ||
    relativePath === '..' ||
    relativePath.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativePath)
  ) {
    throw new Error('The database copy must be inside the local temporary directory.');
  }
  return path.resolve(file);
}

async function readPasswordFromPipe(): Promise<string> {
  const inputChunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    inputChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const input = Buffer.concat(inputChunks).toString('utf8').replace(/\r?\n$/, '');
  const password = input;
  if (
    !password.trim() ||
    Array.from(password).length < 12 ||
    new TextEncoder().encode(password).byteLength > 1024
  ) {
    throw new Error('The new password does not meet the minimum length requirement.');
  }
  return password;
}

function withoutAdminPasswordHash(database: JsonRecord): string {
  const copy = structuredClone(database);
  const settings = copy.platformSettings as JsonRecord;
  delete settings.adminPasswordHash;
  return JSON.stringify(copy);
}

async function prepareReset(): Promise<void> {
  const databaseFile = databaseFileArgument();
  const newPassword = await readPasswordFromPipe();
  const originalText = await readFile(databaseFile, 'utf8');
  const database = JSON.parse(originalText) as JsonRecord;
  const platformSettings = database.platformSettings;
  if (
    !platformSettings ||
    typeof platformSettings !== 'object' ||
    Array.isArray(platformSettings) ||
    typeof (platformSettings as JsonRecord).adminEmail !== 'string'
  ) {
    throw new Error('The temporary database has no valid admin settings.');
  }

  const originalContentWithoutHash = withoutAdminPasswordHash(database);
  const passwordHash = await hashPassword(newPassword);
  if (!(await verifyPassword(newPassword, passwordHash)).valid) {
    throw new Error('The generated password verifier did not validate.');
  }

  const settings: JsonRecord = {
    ...(platformSettings as JsonRecord),
    adminPasswordHash: passwordHash,
  };
  database.platformSettings = settings;

  if (withoutAdminPasswordHash(database) !== originalContentWithoutHash) {
    throw new Error('The reset would change unrelated database content.');
  }

  const temporaryFile = `${databaseFile}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryFile, `${JSON.stringify(database, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    });
    await rename(temporaryFile, databaseFile);
  } finally {
    await rm(temporaryFile, { force: true });
  }
}

prepareReset().then(
  () => {
    console.log('Admin password hash prepared in the temporary staging database copy.');
  },
  () => {
    console.error('Password reset preparation failed; no container database was changed.');
    process.exitCode = 1;
  }
);
