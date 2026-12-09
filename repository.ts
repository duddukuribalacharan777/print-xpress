import type { PrintJob } from './src/types/print.ts';
import type {
  DatabaseSchema,
  PendingPaymentOrder,
  PlatformSettings,
  StoredAgentDevice,
  StoredAgentPairingCode,
  StoredShopAccount,
} from './database-schema.ts';
import type { SubscriptionTransaction } from './src/types/print.ts';
import type { ExpectedPasswordCredential } from './password-security.ts';

export type RepositoryCollection = Exclude<keyof DatabaseSchema, 'platformSettings'>;

export type RepositoryEntity =
  | StoredShopAccount
  | PrintJob
  | SubscriptionTransaction
  | string
  | PendingPaymentOrder
  | StoredAgentPairingCode
  | StoredAgentDevice;

export interface EntityChange {
  collection: RepositoryCollection | 'platformSettings';
  key: string;
  value?: RepositoryEntity | PlatformSettings;
  position?: number;
}

export interface TrialRegistration {
  email: string;
  shop: StoredShopAccount;
  transaction?: SubscriptionTransaction;
}

export interface JobClaim {
  jobId: string;
  deviceId: string;
  claimedAt: string;
  fileSha256: string;
}

export type JobClaimResult =
  | { claimed: true; job: PrintJob }
  | {
      claimed: false;
      reason: 'not_found' | 'conflict' | 'ineligible';
      conflictType?: 'claimed' | 'locked';
      claimedByDeviceId?: string;
      agentState?: string;
      status?: string;
    };

export interface PairingCompletion {
  code: string;
  now: string;
  pairingCode: StoredAgentPairingCode;
  device: StoredAgentDevice;
  updatedShop: StoredShopAccount;
  revokedDeviceIds: string[];
}

export interface TokenRotation {
  deviceId: string;
  expectedAccessTokenHash: string;
  expectedRefreshTokenHash: string;
  accessTokenHash: string;
  refreshTokenHash: string;
  accessTokenExpiresAt: string;
  maskedKey: string;
  previousAccessTokenHashes: string[];
  rotatedAt: string;
}

export interface PrintXpressRepository {
  initialize(): Promise<DatabaseSchema>;
  commitEntityChanges(changes: EntityChange[]): Promise<void>;

  getPlatformSettings(): Promise<PlatformSettings>;
  updatePlatformSettings(settings: PlatformSettings): Promise<void>;
  setAdminPasswordHash(
    expected: ExpectedPasswordCredential,
    passwordHash: string,
    settings?: Partial<Omit<PlatformSettings, 'adminPassword' | 'adminPasswordHash'>>
  ): Promise<boolean>;

  listShops(): Promise<StoredShopAccount[]>;
  getShopById(id: string): Promise<StoredShopAccount | null>;
  getShopByEmail(email: string): Promise<StoredShopAccount | null>;
  upsertShop(shop: StoredShopAccount): Promise<void>;
  setShopPasswordHash(
    id: string,
    expected: ExpectedPasswordCredential,
    passwordHash: string
  ): Promise<boolean>;
  registerTrialShop(input: TrialRegistration): Promise<boolean>;
  deleteShopAndRelatedData(id: string): Promise<void>;

  listJobs(): Promise<PrintJob[]>;
  getJobById(id: string): Promise<PrintJob | null>;
  upsertJob(job: PrintJob): Promise<void>;
  deleteJob(id: string): Promise<void>;
  listPendingR2CleanupKeys(): Promise<string[]>;
  queuePendingR2CleanupKey(key: string): Promise<void>;
  removePendingR2CleanupKey(key: string): Promise<void>;
  claimAgentJob(input: JobClaim): Promise<JobClaimResult>;

  listTransactions(): Promise<SubscriptionTransaction[]>;
  addTransaction(transaction: SubscriptionTransaction): Promise<void>;

  listUsedTrialEmails(): Promise<string[]>;
  hasUsedTrialEmail(email: string): Promise<boolean>;
  addUsedTrialEmail(email: string): Promise<void>;

  getPendingOrder(orderId: string): Promise<PendingPaymentOrder | null>;
  upsertPendingOrder(order: PendingPaymentOrder): Promise<void>;
  consumePendingOrder(orderId: string): Promise<boolean>;
  hasProcessedTransactionId(id: string): Promise<boolean>;
  addProcessedTransactionId(id: string): Promise<boolean>;

  listPairingCodes(): Promise<StoredAgentPairingCode[]>;
  getPairingCode(code: string): Promise<StoredAgentPairingCode | null>;
  upsertPairingCode(code: StoredAgentPairingCode): Promise<void>;
  refreshPairingCodeIfPending(
    code: StoredAgentPairingCode,
    now: string
  ): Promise<boolean>;
  createPairingCodeIfAvailable(
    code: StoredAgentPairingCode,
    now: string
  ): Promise<boolean>;
  completeAgentPairing(input: PairingCompletion): Promise<boolean>;
  consumePairingCredentialDelivery(
    code: string
  ): Promise<StoredAgentPairingCode['pendingDelivery'] | null>;

  listAgentDevices(): Promise<StoredAgentDevice[]>;
  getAgentDevice(deviceId: string): Promise<StoredAgentDevice | null>;
  upsertAgentDevice(device: StoredAgentDevice): Promise<void>;
  rotateAgentCredentials(input: TokenRotation): Promise<boolean>;

  resetOperationalData(): Promise<void>;
}

const collectionKeys: Record<RepositoryCollection, (value: RepositoryEntity) => string> = {
  shops: (value) => (value as StoredShopAccount).id,
  jobs: (value) => (value as PrintJob).id,
  usedTrialEmails: (value) => String(value),
  transactions: (value) => (value as SubscriptionTransaction).transactionId,
  processedTransactionIds: (value) => String(value),
  pendingOrders: (value) => (value as PendingPaymentOrder).orderId,
  agentPairingCodes: (value) => (value as StoredAgentPairingCode).code,
  agentDevices: (value) => (value as StoredAgentDevice).deviceId,
};

export function diffDatabaseEntities(
  previous: DatabaseSchema,
  current: DatabaseSchema
): EntityChange[] {
  const changes: EntityChange[] = [];
  if (JSON.stringify(previous.platformSettings) !== JSON.stringify(current.platformSettings)) {
    changes.push({
      collection: 'platformSettings',
      key: 'singleton',
      value: current.platformSettings,
    });
  }

  for (const collection of Object.keys(collectionKeys) as RepositoryCollection[]) {
    const keyOf = collectionKeys[collection];
    const previousItems = previous[collection] as RepositoryEntity[];
    const currentItems = current[collection] as RepositoryEntity[];
    const previousMap = new Map(previousItems.map((item) => [keyOf(item), item]));
    const currentMap = new Map(currentItems.map((item) => [keyOf(item), item]));

    for (const [key] of previousMap) {
      if (!currentMap.has(key)) changes.push({ collection, key });
    }

    currentItems.forEach((value, position) => {
      const key = keyOf(value);
      const oldValue = previousMap.get(key);
      const oldPosition = previousItems.findIndex((item) => keyOf(item) === key);
      if (
        !oldValue ||
        oldPosition !== position ||
        JSON.stringify(oldValue) !== JSON.stringify(value)
      ) {
        changes.push({ collection, key, value, position });
      }
    });
  }

  return changes;
}
