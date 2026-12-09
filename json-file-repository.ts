import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createEmptyDatabase,
  DEFAULT_PLATFORM_QR_URL,
  DEFAULT_PLATFORM_SETTINGS,
  DEFAULT_SHOP_SETTINGS,
  type DatabaseSchema,
  type PlatformSettings,
  type StoredAgentDevice,
  type StoredAgentPairingCode,
  type StoredShopAccount,
} from './database-schema.ts';
import type { PrintXpressRepository } from './repository.ts';
import type { ExpectedPasswordCredential } from './password-security.ts';
import type { PrintJob, ShopPrinter, ShopSubscription } from './src/types/print.ts';
import type {
  EntityChange,
  JobClaim,
  JobClaimResult,
  PairingCompletion,
  TokenRotation,
  TrialRegistration,
} from './repository.ts';

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));

export interface JsonFileRepositoryOptions {
  dataDir?: string;
  isVirtualNonHardwarePrinter(printer: ShopPrinter): boolean;
  createInitialSubscriptionForShop(
    userId: string,
    email: string,
    planName: string | undefined,
    activationDate: Date
  ): ShopSubscription;
}

export class JsonFilePrintXpressRepository implements PrintXpressRepository {
  private readonly dataDir: string;
  private readonly dbFile: string;
  private readonly options: JsonFileRepositoryOptions;
  private writeQueue: Promise<void> = Promise.resolve();
  private initialized = false;
  private database: DatabaseSchema | null = null;

  constructor(options: JsonFileRepositoryOptions) {
    this.options = options;
    this.dataDir = path.resolve(
      options.dataDir ||
        process.env.PRINTXPRESS_DATA_DIR ||
        path.join(moduleDirectory, 'data')
    );
    this.dbFile = path.join(this.dataDir, 'printxpress-db.json');
  }

  async initialize(): Promise<DatabaseSchema> {
    if (this.initialized) {
      throw new Error('PrintXpress JSON repository has already been initialized.');
    }

    await mkdir(this.dataDir, { recursive: true });

    let raw: string;
    try {
      raw = await readFile(this.dbFile, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new Error(`Failed to read PrintXpress database at ${this.dbFile}.`, {
          cause: error,
        });
      }

      const emptyDatabase = createEmptyDatabase();
      await this.writeSnapshot(emptyDatabase);
      this.database = emptyDatabase;
      this.initialized = true;
      return this.clone(emptyDatabase);
    }

    let parsed: Partial<DatabaseSchema>;
    try {
      parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
    } catch (error) {
      throw new Error(`PrintXpress database at ${this.dbFile} is not valid JSON.`, {
        cause: error,
      });
    }

    const database = this.normalize(parsed);
    await this.writeSnapshot(database);
    this.database = database;
    this.initialized = true;
    return this.clone(database);
  }

  async commitEntityChanges(changes: EntityChange[]): Promise<void> {
    if (!this.initialized) {
      throw new Error('Initialize the PrintXpress JSON repository before committing changes.');
    }
    await this.mutate((database) => {
      for (const change of changes) this.applyEntityChange(database, change);
    });
  }

  async getPlatformSettings() {
    return this.clone(this.requireDatabase().platformSettings);
  }

  async updatePlatformSettings(settings: DatabaseSchema['platformSettings']): Promise<void> {
    await this.commitEntityChanges([
      { collection: 'platformSettings', key: 'singleton', value: settings },
    ]);
  }

  async setAdminPasswordHash(
    expected: ExpectedPasswordCredential,
    passwordHash: string,
    settings: Partial<Omit<PlatformSettings, 'adminPassword' | 'adminPasswordHash'>> = {}
  ): Promise<boolean> {
    return this.mutate((database) => {
      const currentSettings = database.platformSettings;
      if (
        (currentSettings.adminPasswordHash ?? null) !== expected.hash ||
        (currentSettings.adminPassword ?? null) !== expected.legacyPassword
      ) {
        return false;
      }
      database.platformSettings = {
        ...currentSettings,
        ...settings,
        adminPasswordHash: passwordHash,
      };
      delete database.platformSettings.adminPassword;
      return true;
    });
  }

  async listShops() {
    return this.clone(this.requireDatabase().shops);
  }

  async getShopById(id: string) {
    return this.clone(this.requireDatabase().shops.find((shop) => shop.id === id) || null);
  }

  async getShopByEmail(email: string) {
    const cleanEmail = email.toLowerCase();
    return this.clone(
      this.requireDatabase().shops.find((shop) => shop.email.toLowerCase() === cleanEmail) || null
    );
  }

  async upsertShop(shop: StoredShopAccount): Promise<void> {
    if (!shop.passwordHash || shop.password !== undefined) {
      throw new Error('New shop records must contain a password hash and no plaintext password.');
    }
    await this.commitEntityChanges([{ collection: 'shops', key: shop.id, value: shop }]);
  }

  async setShopPasswordHash(
    id: string,
    expected: ExpectedPasswordCredential,
    passwordHash: string
  ): Promise<boolean> {
    return this.mutate((database) => {
      const shop = database.shops.find((item) => item.id === id);
      if (
        !shop ||
        (shop.passwordHash ?? null) !== expected.hash ||
        (shop.password ?? null) !== expected.legacyPassword
      ) {
        return false;
      }
      delete shop.password;
      shop.passwordHash = passwordHash;
      return true;
    });
  }

  async registerTrialShop(input: TrialRegistration): Promise<boolean> {
    if (!input.shop.passwordHash || input.shop.password !== undefined) {
      throw new Error('New shop records must contain a password hash and no plaintext password.');
    }
    const email = input.email.trim().toLowerCase();
    return this.mutate((database) => {
      if (database.usedTrialEmails.includes(email)) return false;
      database.usedTrialEmails.push(email);
      const currentIndex = database.shops.findIndex(
        (shop) => shop.email.toLowerCase() === email
      );
      if (currentIndex >= 0) database.shops[currentIndex] = input.shop;
      else database.shops.unshift(input.shop);
      if (input.transaction) database.transactions.unshift(input.transaction);
      return true;
    });
  }

  async deleteShopAndRelatedData(id: string): Promise<void> {
    await this.mutate((database) => {
      const shop = database.shops.find((item) => item.id === id);
      database.shops = database.shops.filter((item) => item.id !== id);
      const email = shop?.email.toLowerCase();
      database.agentDevices = database.agentDevices.filter(
        (device) =>
          device.shopId !== id && (!email || device.shopEmail.toLowerCase() !== email)
      );
      database.agentPairingCodes = database.agentPairingCodes.filter(
        (code) =>
          code.shopId !== id &&
          (!email || (code.shopEmail || '').toLowerCase() !== email)
      );
    });
  }

  async listJobs() {
    return this.clone(this.requireDatabase().jobs);
  }

  async getJobById(id: string) {
    return this.clone(this.requireDatabase().jobs.find((job) => job.id === id) || null);
  }

  async upsertJob(job: PrintJob): Promise<void> {
    await this.commitEntityChanges([{ collection: 'jobs', key: job.id, value: job }]);
  }

  async deleteJob(id: string): Promise<void> {
    await this.mutate((database) => {
      const job = database.jobs.find((item) => item.id === id);
      if (job) {
        const keys = new Set(database.platformSettings.pendingR2CleanupKeys || []);
        if (job.fileStorageKey) keys.add(job.fileStorageKey);
        for (const key of job.fileStorageCleanupKeys || []) keys.add(key);
        database.platformSettings.pendingR2CleanupKeys = [...keys];
      }
      database.jobs = database.jobs.filter((item) => item.id !== id);
    });
  }

  async listPendingR2CleanupKeys(): Promise<string[]> {
    return this.clone(this.requireDatabase().platformSettings.pendingR2CleanupKeys || []);
  }

  async queuePendingR2CleanupKey(key: string): Promise<void> {
    await this.mutate((database) => {
      const keys = new Set(database.platformSettings.pendingR2CleanupKeys || []);
      keys.add(key);
      database.platformSettings.pendingR2CleanupKeys = [...keys];
    });
  }

  async removePendingR2CleanupKey(key: string): Promise<void> {
    await this.mutate((database) => {
      database.platformSettings.pendingR2CleanupKeys = (
        database.platformSettings.pendingR2CleanupKeys || []
      ).filter((item) => item !== key);
    });
  }

  async claimAgentJob(input: JobClaim): Promise<JobClaimResult> {
    return this.mutate((database) => {
      const job = database.jobs.find((item) => item.id === input.jobId);
      if (!job) return { claimed: false, reason: 'not_found' } as const;
      if (
        job.claimedByDeviceId &&
        job.claimedByDeviceId !== input.deviceId &&
        job.agentState &&
        job.agentState !== 'READY'
      ) {
        return {
          claimed: false,
          reason: 'conflict',
          conflictType: 'claimed',
          claimedByDeviceId: job.claimedByDeviceId,
        } as const;
      }
      if (
        job.claimedByDeviceId &&
        job.claimedByDeviceId !== input.deviceId &&
        job.claimedAt
      ) {
        return {
          claimed: false,
          reason: 'conflict',
          conflictType: 'locked',
          claimedByDeviceId: job.claimedByDeviceId,
        } as const;
      }
      const eligible =
        job.status !== 'cancelled' &&
        job.status !== 'completed' &&
        (!job.heldForSpecialPaper || job.releasedByAdmin) &&
        (job.payment?.status === 'paid' &&
          (job.payment.verifiedByServer === true ||
            job.payment.webhookSignatureVerified === true ||
            job.releasedByAdmin === true ||
            Boolean(job.payment.paidAt)) ||
          job.releasedByAdmin === true) &&
        (job.agentState || 'READY') === 'READY';
      if (!eligible) {
        return {
          claimed: false,
          reason: 'ineligible',
          agentState: job.agentState,
          status: job.status,
        } as const;
      }

      const updatedJob: PrintJob = {
        ...job,
        claimedByDeviceId: input.deviceId,
        claimedAt: input.claimedAt,
        agentState: 'DOWNLOADING',
        fileSha256: input.fileSha256,
        agentUpdatedAt: input.claimedAt,
      };
      database.jobs[database.jobs.indexOf(job)] = updatedJob;
      return { claimed: true, job: this.clone(updatedJob) } as const;
    });
  }

  async listTransactions() {
    return this.clone(this.requireDatabase().transactions);
  }

  async addTransaction(transaction: DatabaseSchema['transactions'][number]): Promise<void> {
    await this.commitEntityChanges([
      { collection: 'transactions', key: transaction.transactionId, value: transaction },
    ]);
  }

  async listUsedTrialEmails() {
    return this.clone(this.requireDatabase().usedTrialEmails);
  }

  async hasUsedTrialEmail(email: string): Promise<boolean> {
    return this.requireDatabase().usedTrialEmails.includes(email.toLowerCase());
  }

  async addUsedTrialEmail(email: string): Promise<void> {
    await this.mutate((database) => {
      const normalized = email.toLowerCase();
      if (!database.usedTrialEmails.includes(normalized)) {
        database.usedTrialEmails.push(normalized);
      }
    });
  }

  async getPendingOrder(orderId: string) {
    return this.clone(
      this.requireDatabase().pendingOrders.find((order) => order.orderId === orderId) || null
    );
  }

  async upsertPendingOrder(order: DatabaseSchema['pendingOrders'][number]): Promise<void> {
    await this.commitEntityChanges([
      { collection: 'pendingOrders', key: order.orderId, value: order },
    ]);
  }

  async consumePendingOrder(orderId: string): Promise<boolean> {
    return this.mutate((database) => {
      const order = database.pendingOrders.find(
        (item) => item.orderId === orderId && !item.consumed
      );
      if (!order) return false;
      order.consumed = true;
      return true;
    });
  }

  async hasProcessedTransactionId(id: string): Promise<boolean> {
    return this.requireDatabase().processedTransactionIds.includes(id);
  }

  async addProcessedTransactionId(id: string): Promise<boolean> {
    return this.mutate((database) => {
      if (database.processedTransactionIds.includes(id)) return false;
      database.processedTransactionIds.push(id);
      return true;
    });
  }

  async listPairingCodes() {
    return this.clone(this.requireDatabase().agentPairingCodes);
  }

  async getPairingCode(code: string) {
    return this.clone(
      this.requireDatabase().agentPairingCodes.find((item) => item.code === code) || null
    );
  }

  async upsertPairingCode(code: DatabaseSchema['agentPairingCodes'][number]): Promise<void> {
    await this.commitEntityChanges([
      { collection: 'agentPairingCodes', key: code.code, value: code },
    ]);
  }

  async refreshPairingCodeIfPending(
    code: StoredAgentPairingCode,
    now: string
  ): Promise<boolean> {
    if (code.consumed) return false;
    return this.mutate((database) => {
      const index = database.agentPairingCodes.findIndex(
        (item) =>
          item.code === code.code &&
          !item.consumed &&
          Date.parse(item.expiresAt) > Date.parse(now)
      );
      if (index < 0) return false;
      database.agentPairingCodes[index] = this.clone(code);
      return true;
    });
  }

  async createPairingCodeIfAvailable(
    code: StoredAgentPairingCode,
    now: string
  ): Promise<boolean> {
    if (code.consumed) return false;
    return this.mutate((database) => {
      const existingIndex = database.agentPairingCodes.findIndex(
        (item) => item.code === code.code
      );
      if (existingIndex >= 0) {
        const existing = database.agentPairingCodes[existingIndex];
        if (
          existing &&
          !existing.consumed &&
          Date.parse(existing.expiresAt) > Date.parse(now)
        ) {
          return false;
        }
        database.agentPairingCodes.splice(existingIndex, 1);
      }
      database.agentPairingCodes.unshift(this.clone(code));
      return true;
    });
  }

  async completeAgentPairing(input: PairingCompletion): Promise<boolean> {
    return this.mutate((database) => {
      const code = database.agentPairingCodes.find((item) => item.code === input.code);
      if (!code || code.consumed || Date.parse(input.now) > Date.parse(code.expiresAt)) {
        return false;
      }
      for (const device of database.agentDevices) {
        if (input.revokedDeviceIds.includes(device.deviceId)) {
          device.revoked = true;
          device.status = 'offline';
        }
      }
      const shopIndex = database.shops.findIndex((shop) => shop.id === input.updatedShop.id);
      if (shopIndex < 0) return false;
      database.shops[shopIndex] = this.clone(input.updatedShop);
      database.agentDevices.unshift(this.clone(input.device));
      database.agentPairingCodes[
        database.agentPairingCodes.indexOf(code)
      ] = this.clone(input.pairingCode);
      return true;
    });
  }

  async consumePairingCredentialDelivery(code: string) {
    return this.mutate((database) => {
      const pairingCode = database.agentPairingCodes.find((item) => item.code === code);
      if (!pairingCode?.consumed || !pairingCode.pendingDelivery) return null;
      const delivery = this.clone(pairingCode.pendingDelivery);
      delete pairingCode.pendingDelivery;
      return delivery;
    });
  }

  async listAgentDevices() {
    return this.clone(this.requireDatabase().agentDevices);
  }

  async getAgentDevice(deviceId: string) {
    return this.clone(
      this.requireDatabase().agentDevices.find((device) => device.deviceId === deviceId) || null
    );
  }

  async upsertAgentDevice(device: StoredAgentDevice): Promise<void> {
    await this.commitEntityChanges([
      { collection: 'agentDevices', key: device.deviceId, value: device },
    ]);
  }

  async rotateAgentCredentials(input: TokenRotation): Promise<boolean> {
    return this.mutate((database) => {
      const device = database.agentDevices.find((item) => item.deviceId === input.deviceId);
      if (
        !device ||
        device.accessTokenHash !== input.expectedAccessTokenHash ||
        device.refreshTokenHash !== input.expectedRefreshTokenHash
      ) {
        return false;
      }
      device.accessTokenHash = input.accessTokenHash;
      device.refreshTokenHash = input.refreshTokenHash;
      device.accessTokenExpiresAt = input.accessTokenExpiresAt;
      device.maskedKey = input.maskedKey;
      device.previousAccessTokenHashes = this.clone(input.previousAccessTokenHashes);
      device.lastSeenAt = input.rotatedAt;
      return true;
    });
  }

  async resetOperationalData(): Promise<void> {
    await this.mutate((database) => {
      const cleanupKeys = new Set(database.platformSettings.pendingR2CleanupKeys || []);
      for (const job of database.jobs) {
        if (job.fileStorageKey) cleanupKeys.add(job.fileStorageKey);
        for (const key of job.fileStorageCleanupKeys || []) cleanupKeys.add(key);
      }
      database.shops = [];
      database.jobs = [];
      database.usedTrialEmails = [];
      database.transactions = [];
      database.processedTransactionIds = [];
      database.pendingOrders = [];
      database.agentPairingCodes = [];
      database.agentDevices = [];
      database.platformSettings.testClockOffsetMs = 0;
      database.platformSettings.pendingR2CleanupKeys = [...cleanupKeys];
    });
  }

  private async writeSnapshot(database: DatabaseSchema): Promise<void> {
    const serialized = JSON.stringify(database, null, 2);
    const operation = this.writeQueue.then(() => this.writeSerializedSnapshot(serialized));
    this.writeQueue = operation.catch(() => undefined);
    await operation;
  }

  private async writeSerializedSnapshot(serialized: string): Promise<void> {
    const operation = async () => {
      await mkdir(this.dataDir, { recursive: true });
      const temporaryFile = `${this.dbFile}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporaryFile, serialized, 'utf8');
        await rename(temporaryFile, this.dbFile);
      } catch (error) {
        await rm(temporaryFile, { force: true });
        throw error;
      }
    };
    await operation();
  }

  private async mutate<T>(mutation: (database: DatabaseSchema) => T): Promise<T> {
    const operation = this.writeQueue.then(async () => {
      const candidate = this.clone(this.requireDatabase());
      const result = mutation(candidate);
      if (result === false || result === null) return result;
      if (JSON.stringify(candidate) === JSON.stringify(this.requireDatabase())) {
        return this.clone(result);
      }
      await this.writeSerializedSnapshot(JSON.stringify(candidate, null, 2));
      this.database = candidate;
      return this.clone(result);
    });
    this.writeQueue = operation.then(
      () => undefined,
      () => undefined
    );
    return operation;
  }

  private applyEntityChange(database: DatabaseSchema, change: EntityChange): void {
    if (change.collection === 'platformSettings') {
      if (change.value) {
        const settings = change.value as DatabaseSchema['platformSettings'];
        if (
          settings.adminPassword !== undefined &&
          settings.adminPassword !== database.platformSettings.adminPassword
        ) {
          throw new Error('New platform settings must not contain a plaintext admin password.');
        }
        database.platformSettings = this.clone(settings);
      }
      return;
    }

    const collection = database[change.collection] as unknown[];
    if (change.collection === 'shops' && change.value !== undefined) {
      const shop = change.value as StoredShopAccount;
      const existingShop = database.shops.find((item) => item.id === change.key);
      if (
        (!existingShop && (!shop.passwordHash || shop.password !== undefined)) ||
        (existingShop &&
          shop.password !== undefined &&
          shop.password !== existingShop.password)
      ) {
        throw new Error('New shop records must contain a password hash and no plaintext password.');
      }
    }
    const keyOf = (value: unknown): string => {
      if (typeof value === 'string') return value;
      const record = value as Record<string, unknown>;
      const key =
        change.collection === 'shops'
          ? record.id
          : change.collection === 'jobs'
            ? record.id
            : change.collection === 'transactions'
              ? record.transactionId
              : change.collection === 'pendingOrders'
                ? record.orderId
                : change.collection === 'agentPairingCodes'
                  ? record.code
                  : change.collection === 'agentDevices'
                    ? record.deviceId
                    : record.email;
      return String(key);
    };
    const existingIndex = collection.findIndex((item) => keyOf(item) === change.key);
    if (change.value === undefined) {
      if (existingIndex >= 0) collection.splice(existingIndex, 1);
      return;
    }
    const value = this.clone(change.value);
    if (existingIndex >= 0) collection[existingIndex] = value;
    else collection.push(value);
    if (change.position !== undefined) {
      const [moved] = collection.splice(existingIndex >= 0 ? existingIndex : collection.length - 1, 1);
      collection.splice(Math.max(0, Math.min(change.position, collection.length)), 0, moved);
    }
  }

  private requireDatabase(): DatabaseSchema {
    if (!this.database) throw new Error('Initialize the PrintXpress JSON repository first.');
    return this.database;
  }

  private clone<T>(value: T): T {
    return structuredClone(value);
  }

  private normalize(parsed: Partial<DatabaseSchema>): DatabaseSchema {
    const usedTrialEmails = new Set<string>(
      Array.isArray(parsed.usedTrialEmails)
        ? parsed.usedTrialEmails.map((email) => String(email).toLowerCase())
        : []
    );

    const shops: StoredShopAccount[] = Array.isArray(parsed.shops)
      ? parsed.shops.map((shop) => {
          const cleanEmail = (shop.email || '').toLowerCase();
          usedTrialEmails.add(cleanEmail);
          const createdDate = shop.createdAt ? new Date(shop.createdAt) : new Date();
          const subscription = shop.subscription
            ? { ...shop.subscription, trialUsed: true }
            : this.options.createInitialSubscriptionForShop(
                shop.id,
                cleanEmail,
                shop.shopSettings?.planName,
                createdDate
              );

          return {
            ...shop,
            email: cleanEmail,
            shopSettings: {
              ...DEFAULT_SHOP_SETTINGS,
              ...shop.shopSettings,
              planName: subscription.planDisplayName,
            },
            printers: Array.isArray(shop.printers)
              ? shop.printers
                  .filter((printer) => !this.options.isVirtualNonHardwarePrinter(printer))
                  .map((printer) =>
                    printer.id === 'PRN-WIN-SAMSUNG-SCX3200'
                      ? { ...printer, status: 'connected' as const, isDefaultBw: true }
                      : printer
                  )
              : [],
            subscription,
          };
        })
      : [];

    const storedSettings = parsed.platformSettings;
    const oldDefaultAdmin =
      !storedSettings?.adminEmail || storedSettings.adminEmail === 'admin@printxpress.in';
    const platformSettings: PlatformSettings = {
      ...DEFAULT_PLATFORM_SETTINGS,
      ...storedSettings,
      planPaymentUpiId:
        storedSettings?.planPaymentUpiId || DEFAULT_PLATFORM_SETTINGS.planPaymentUpiId,
      planPaymentQrDataUrl:
        storedSettings?.planPaymentQrDataUrl ?? DEFAULT_PLATFORM_QR_URL,
      planPaymentQrFileName:
        storedSettings?.planPaymentQrFileName ?? DEFAULT_PLATFORM_SETTINGS.planPaymentQrFileName,
      adminEmail: oldDefaultAdmin
        ? DEFAULT_PLATFORM_SETTINGS.adminEmail
        : storedSettings?.adminEmail || DEFAULT_PLATFORM_SETTINGS.adminEmail,
      testClockOffsetMs: Number(storedSettings?.testClockOffsetMs || 0),
    };

    return {
      platformSettings,
      shops,
      jobs: Array.isArray(parsed.jobs)
        ? parsed.jobs.map((job: PrintJob) =>
            job.payment?.status === 'paid' &&
            (job.status === 'ready' || job.status === 'printing')
              ? { ...job, status: 'completed' as const }
              : job
          )
        : [],
      usedTrialEmails: Array.from(usedTrialEmails),
      transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
      processedTransactionIds: Array.isArray(parsed.processedTransactionIds)
        ? parsed.processedTransactionIds
        : [],
      pendingOrders: Array.isArray(parsed.pendingOrders) ? parsed.pendingOrders : [],
      agentPairingCodes: Array.isArray(parsed.agentPairingCodes)
        ? parsed.agentPairingCodes
        : [],
      agentDevices: Array.isArray(parsed.agentDevices) ? parsed.agentDevices : [],
    };
  }
}
