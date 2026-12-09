import { Buffer } from 'node:buffer';
import type { PrintXpressFileStorage } from './file-storage.ts';

const installerObjectKeys: Record<string, string> = {
  'public/downloads/PrintXpress-Setup.exe': 'installer/PrintXpress-Setup.exe',
  'printxpress-agent/dist/PrintXpress-Setup.exe': 'installer/PrintXpress-Setup.exe',
  'printxpress-agent/dist/PrintXpressNative.exe': 'installer/PrintXpressNative.exe',
  'printxpress-agent/installer/PrintXpressTemplate.bin':
    'installer/PrintXpressTemplate.bin',
};

export function createInstallerAssetReader(
  storage: PrintXpressFileStorage
): (relativePath: string) => Promise<Buffer | null> {
  return async (relativePath) => {
    const key = installerObjectKeys[relativePath];
    if (!key) return null;
    const object = await storage.get(key);
    return object ? Buffer.from(object.body) : null;
  };
}

export async function readInstallerSha256(
  storage: PrintXpressFileStorage
): Promise<string | null> {
  const object = await storage.get('installer/PrintXpress-Setup.exe.sha256');
  if (!object) return null;
  const checksum = new TextDecoder().decode(object.body).trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(checksum) ? checksum : null;
}
