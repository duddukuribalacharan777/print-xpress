import dotenv from 'dotenv';
import { createB2S3FileStorageFromEnvironment } from './file-storage.ts';
import { createInstallerAssetReader, readInstallerSha256 } from './installer-assets.ts';
import {
  createApp,
  createInitialSubscriptionForShop,
  isVirtualNonHardwarePrinter,
} from './app.ts';
import { JsonFilePrintXpressRepository } from './json-file-repository.ts';

dotenv.config({ path: '.env.staging.local' });
dotenv.config();

const PORT = Number(process.env.PORT) || 3000;

async function startServer(): Promise<void> {
  const isProduction =
    process.env.NODE_ENV === 'production' ||
    process.env.npm_lifecycle_event === 'start';
  let developmentMiddleware: import('express').RequestHandler | undefined;
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    developmentMiddleware = vite.middlewares;
  }

  const repository = new JsonFilePrintXpressRepository({
    isVirtualNonHardwarePrinter,
    createInitialSubscriptionForShop,
  });
  const fileStorage = createB2S3FileStorageFromEnvironment(process.env, isProduction);
  const app = await createApp(repository, {
    adminBootstrapPassword: process.env.PRINTXPRESS_ADMIN_BOOTSTRAP_PASSWORD,
    production: isProduction,
    developmentMiddleware,
    fileStorage,
    readInstallerAsset: fileStorage
      ? createInstallerAssetReader(fileStorage)
      : undefined,
    getInstallerSha256: fileStorage
      ? () => readInstallerSha256(fileStorage)
      : undefined,
  });
  const runExpirySweep = app.locals.runSubscriptionExpirySweep as () => Promise<void>;
  setInterval(() => {
    void runExpirySweep().catch((error: unknown) => {
      console.error(
        'Subscription expiry sweep failed:',
        error instanceof Error ? error.name : 'Unknown error'
      );
    });
  }, 5000);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PrintXpress full-stack server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer().catch((error: unknown) => {
  console.error(
    'PrintXpress server failed to start:',
    error instanceof Error ? error.message : 'Unknown error'
  );
  process.exitCode = 1;
});
