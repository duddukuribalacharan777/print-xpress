# PrintXpress

PrintXpress is a React and TypeScript application with a Node.js/Express backend and a Windows Print Agent.

## Local development

**Prerequisite:** Node.js

1. Install dependencies with `npm install --legacy-peer-deps` (the current Vite/esbuild peer ranges conflict under npm's strict resolver).
2. Start the application with `npm run dev`.
3. Open `http://localhost:3000`.

The backend stores application data in `data/printxpress-db.json` by default. When starting with a new, empty database, set `PRINTXPRESS_ADMIN_BOOTSTRAP_PASSWORD` to a cryptographically random value of at least 32 bytes. Keep it in an ignored `.env.staging.local` file or a secret manager; it is hashed at initialization and is not stored in the database. Existing JSON databases with an admin credential can start without this bootstrap variable.
`server.ts` remains the Node.js entry point; the Express application and existing routes are
created by `createApp()` in `app.ts`. The Node entry point injects the asynchronous JSON-file
repository; importing the Express application does not initialize the database or start timers.
The JSON adapter normalizes and atomically replaces `data/printxpress-db.json`, serializes writes,
and reports read or persistence failures instead of silently resetting or ignoring the database.
Its repository contract provides entity-level async operations and serialized domain operations
for trial registration, Agent claims and pairing, one-time credential delivery, token rotation,
shop deletion, and reset. The JSON adapter still writes the existing JSON file format. The
Cloudflare Worker uses the D1 repository for API requests.

Local development can use the JSON repository without object storage. To use Backblaze B2 for
uploaded PDFs and payment QR images, set all five `B2_*` variables listed in `.env.example`.
`npm run dev` and `npm start` load `.env.staging.local` before `.env`; production startup requires
the complete B2 configuration. Keep the application key restricted to the required bucket and
never commit either key value.

Shop and admin passwords are stored as versioned PBKDF2-HMAC-SHA-256 hashes (600,000 iterations,
random 16-byte salts, 32-byte derived hashes). Existing plaintext credentials remain verifiable
for compatibility and are replaced atomically with hashes after successful login. New shop
registrations and password changes store hashes only. Both the Node.js server and Cloudflare Worker
run the same application authentication logic.

## Build and type-check

- `npm run lint` runs the TypeScript check.
- `npm run build` creates the frontend production build.

The Windows Print Agent and its regression tests are in `printxpress-agent/`.

## Cloudflare Worker and Backblaze B2

The Worker serves the Vite build from `dist` and executes `/api` requests directly using D1 and
the shared application. The D1 binding is `DB`; public frontend assets use `ASSETS`. File storage
uses the B2 S3-compatible API through `@aws-sdk/client-s3`; no Cloudflare R2 binding is used.

Configure these exact variable names locally in the ignored `.env.staging.local` file and in the
Cloudflare Worker environment:

- `B2_S3_ENDPOINT`
- `B2_S3_REGION`
- `B2_BUCKET_NAME`
- `B2_APPLICATION_KEY_ID`
- `B2_APPLICATION_KEY`

In Cloudflare, set the endpoint, region, and bucket name as Worker variables, and set the key ID
and application key as Worker secrets. Create/use a private B2 bucket and a bucket-restricted
application key. Do not set public-read access. These values are deliberately not committed to
`wrangler.jsonc`.

For local `wrangler dev`, put the same names in an ignored `.dev.vars` file; Wrangler does not
load `.env.staging.local`. The Node server loads `.env.staging.local` itself.

The installer release objects are stored privately in B2:

- `installer/PrintXpress-Setup.exe`
- `installer/PrintXpress-Setup.exe.sha256`
- `installer/PrintXpressNative.exe`
- `installer/PrintXpressTemplate.bin`

The SHA-256 sidecar must contain the 64-character hex digest of the signed release installer.
The installer endpoint returns 503 until all verification objects are present and the installer
passes its checks.

Before any remote operation, verify that `wrangler.jsonc`'s `DB` binding points to a dedicated
staging database, not production. Do not run remote migrations, import data, or deploy as part of
local validation.

- `npm run typecheck:worker` generates Cloudflare binding types and checks the Worker entry.
- `npm run dev:worker` builds the frontend and starts Wrangler locally.
- `npm run test:backend` runs repository tests and a Worker integration test using local D1 only.

## Staging container

Build the local staging image from the repository root with `docker build -t printxpress-staging .`.
The image serves the production frontend and backend with `npm start`, stores its JSON database
under `/tmp/printxpress-staging-data`, and requires B2 configuration for customer files and QR
images. Cloud Run's container filesystem is ephemeral, so staging data is not durable across
instance replacement or restart.

Production startup requires `AGENT_SIGNED_URL_SECRET` to be set to a cryptographically random
value of at least 32 bytes. Keep it in Cloud Run Secret Manager; do not bake it into the image.
For local container testing in PowerShell, put the required configuration in the ignored
`.env.staging.local` file and pass it to the container:

```powershell
docker run --rm -p 8080:8080 --env-file .env.staging.local -e PORT=8080 printxpress-staging:latest
```

### Resetting the local staging admin password

The local reset utility only accepts an exited container named for staging, created from
`printxpress-staging:latest` with the default `/tmp/printxpress-staging-data` directory. Stop the
container first, then run this from the repository root in PowerShell:

```powershell
docker stop printxpress-staging
.\scripts\reset-staging-admin-password.ps1 -ContainerName printxpress-staging
docker start printxpress-staging
```

The utility prompts twice with hidden input, updates only the admin credential in a temporary
database copy using `password-security.ts`, and keeps a pre-reset database backup under
`%LOCALAPPDATA%\PrintXpress\staging-admin-reset-backups`. It refuses running or non-staging
containers, remote Docker contexts, and mounted database paths. It does not contact production
or Cloudflare. The backup may contain sensitive database records; protect it accordingly.
