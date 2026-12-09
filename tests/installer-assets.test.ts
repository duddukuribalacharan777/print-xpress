import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  createInstallerAssetReader,
  readInstallerSha256,
} from '../installer-assets.ts';
import type {
  PrintXpressFileStorage,
  StoredFile,
  StoredFileMetadata,
} from '../file-storage.ts';

class InstallerStorage implements PrintXpressFileStorage {
  readonly objects = new Map<string, StoredFile>();

  async put(key: string, body: Uint8Array, metadata: StoredFileMetadata): Promise<void> {
    this.objects.set(key, {
      key,
      body: new Uint8Array(body),
      contentType: metadata.contentType,
      customMetadata: { sha256: metadata.sha256 },
    });
  }

  async get(key: string): Promise<StoredFile | null> {
    const object = this.objects.get(key);
    return object ? { ...object, body: new Uint8Array(object.body) } : null;
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async list(prefix: string): Promise<string[]> {
    return [...this.objects.keys()].filter((key) => key.startsWith(prefix));
  }
}

test('installer assets and SHA-256 manifest are read only from private storage keys', async () => {
  const storage = new InstallerStorage();
  const installer = Buffer.from('signed-installer-fixture');
  const checksum = createHash('sha256').update(installer).digest('hex');
  for (const [key, body] of [
    ['installer/PrintXpress-Setup.exe', installer],
    ['installer/PrintXpress-Setup.exe.sha256', Buffer.from(`${checksum}\n`)],
    ['installer/PrintXpressNative.exe', Buffer.from('native-fixture')],
    ['installer/PrintXpressTemplate.bin', Buffer.from('template-fixture')],
  ] as const) {
    await storage.put(key, body, {
      contentType: 'application/octet-stream',
      sha256: createHash('sha256').update(body).digest('hex'),
    });
  }

  const readAsset = createInstallerAssetReader(storage);
  assert.deepEqual(
    await readAsset('public/downloads/PrintXpress-Setup.exe'),
    installer
  );
  assert.deepEqual(
    await readAsset('printxpress-agent/dist/PrintXpressNative.exe'),
    Buffer.from('native-fixture')
  );
  assert.deepEqual(
    await readAsset('printxpress-agent/installer/PrintXpressTemplate.bin'),
    Buffer.from('template-fixture')
  );
  assert.equal(await readAsset('unrecognized-path'), null);
  assert.equal(await readInstallerSha256(storage), checksum);

  await storage.put(
    'installer/PrintXpress-Setup.exe.sha256',
    Buffer.from('invalid'),
    { contentType: 'text/plain', sha256: 'not-a-checksum' }
  );
  assert.equal(await readInstallerSha256(storage), null);
});
