import { httpServerHandler } from 'cloudflare:node';
import { createApp, createInitialSubscriptionForShop, isVirtualNonHardwarePrinter } from './app.ts';
import { D1PrintXpressRepository } from './d1-repository.ts';
import {
  B2ConfigurationError,
  createB2S3FileStorageFromEnvironment,
} from './file-storage.ts';
import { sanitizeErrorDiagnostics } from './error-diagnostics.ts';
import { createInstallerAssetReader, readInstallerSha256 } from './installer-assets.ts';

interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  AGENT_SIGNED_URL_SECRET: string;
  PRINTXPRESS_ADMIN_BOOTSTRAP_PASSWORD?: string;
  B2_S3_ENDPOINT: string;
  B2_S3_REGION: string;
  B2_BUCKET_NAME: string;
  B2_APPLICATION_KEY_ID: string;
  B2_APPLICATION_KEY: string;
  ENVIRONMENT?: string;
  CF_VERSION_METADATA?: {
    id?: string;
  };
}

const port = 8787;
const nodeHandler = httpServerHandler({ port });
let startup: Promise<void> | undefined;

function logStartupDiagnostics(env: Env): void {
  const allowedEnvironments = new Set([
    'development',
    'preview',
    'production',
    'staging',
  ]);
  const environment = env.ENVIRONMENT?.trim().toLowerCase();
  const deploymentVersionId = env.CF_VERSION_METADATA?.id;
  const isVersionId = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

  console.info(
    `PrintXpress Worker startup: ${JSON.stringify({
      environment:
        environment && allowedEnvironments.has(environment)
          ? environment
          : 'unavailable',
      deploymentVersionId:
        deploymentVersionId && isVersionId.test(deploymentVersionId)
          ? deploymentVersionId
          : 'unavailable',
      b2Bindings: {
        B2_S3_ENDPOINT: typeof env.B2_S3_ENDPOINT === 'string' && !!env.B2_S3_ENDPOINT.trim(),
        B2_S3_REGION: typeof env.B2_S3_REGION === 'string' && !!env.B2_S3_REGION.trim(),
        B2_BUCKET_NAME: typeof env.B2_BUCKET_NAME === 'string' && !!env.B2_BUCKET_NAME.trim(),
        B2_APPLICATION_KEY_ID:
          typeof env.B2_APPLICATION_KEY_ID === 'string' &&
          !!env.B2_APPLICATION_KEY_ID.trim(),
        B2_APPLICATION_KEY:
          typeof env.B2_APPLICATION_KEY === 'string' && !!env.B2_APPLICATION_KEY.trim(),
      },
    })}`
  );
}

async function startApplication(env: Env): Promise<void> {
  logStartupDiagnostics(env);
  const logSanitizedErrorDiagnostics =
    env.ENVIRONMENT?.trim().toLowerCase() === 'staging';
  const repository = new D1PrintXpressRepository(env.DB);
  const fileStorage = createB2S3FileStorageFromEnvironment(
    {
      B2_S3_ENDPOINT: env.B2_S3_ENDPOINT,
      B2_S3_REGION: env.B2_S3_REGION,
      B2_BUCKET_NAME: env.B2_BUCKET_NAME,
      B2_APPLICATION_KEY_ID: env.B2_APPLICATION_KEY_ID,
      B2_APPLICATION_KEY: env.B2_APPLICATION_KEY,
    },
    true
  );
  if (!fileStorage) throw new Error('Backblaze B2 storage configuration is required.');
  const app = await createApp(repository, {
    adminBootstrapPassword: env.PRINTXPRESS_ADMIN_BOOTSTRAP_PASSWORD,
    agentSignedUrlSecret: env.AGENT_SIGNED_URL_SECRET,
    production: true,
    serveFrontend: false,
    fileStorage,
    readInstallerAsset: createInstallerAssetReader(fileStorage),
    getInstallerSha256: () => readInstallerSha256(fileStorage),
    logSanitizedErrorDiagnostics,
  });
  app.listen(port);
}

export default {
  async fetch(
    request: Request<unknown, IncomingRequestCfProperties>,
    env: Env,
    context: ExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/downloads/PrintXpress-Setup.exe' ||
        url.pathname.startsWith('/_internal/')) {
      return new Response('Not found.', { status: 404 });
    }

    if (url.pathname !== '/api' && !url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    startup ??= startApplication(env);
    try {
      await startup;
      if (!nodeHandler.fetch) {
        throw new Error('Cloudflare Node HTTP server handler has no fetch entry point.');
      }
      return await nodeHandler.fetch(request, env, context);
    } catch (error) {
      startup = undefined;
      const logSanitizedErrorDiagnostics =
        env.ENVIRONMENT?.trim().toLowerCase() === 'staging';
      if (error instanceof B2ConfigurationError) {
        console.error(
          'PrintXpress Worker configuration error:',
          logSanitizedErrorDiagnostics
            ? JSON.stringify(sanitizeErrorDiagnostics(error))
            : error.message
        );
        return Response.json({ error: error.message }, { status: 503 });
      }
      console.error(
        'PrintXpress Worker request failed:',
        logSanitizedErrorDiagnostics
          ? JSON.stringify(sanitizeErrorDiagnostics(error))
          : error instanceof Error
            ? error.name
            : 'Unknown error'
      );
      return Response.json({ error: 'Internal server error.' }, { status: 500 });
    }
  },
};
