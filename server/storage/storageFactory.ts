import { DbProviderId, StorageProviderId, runtimeConfig } from "../config/runtimeConfig";
import { AccountingRepository, BlobStorageAdapter } from "./interfaces";
import { JsonFileRepository } from "./jsonRepository";
import { LocalFilesystemBlobStorage } from "./localBlobStorage";
import { PostgresRepository } from "./postgresRepository";
import { S3CompatibleBlobStorage } from "./s3BlobStorage";

export function createRepository(
  providerOverride?: DbProviderId,
  storageDirOverride?: string
): AccountingRepository {
  const provider = providerOverride || runtimeConfig.getConfig().dbProvider;
  if (provider === "postgres") {
    return new PostgresRepository();
  }
  return new JsonFileRepository(storageDirOverride);
}

export function createBlobStorage(
  providerOverride?: StorageProviderId,
  storageDirOverride?: string
): BlobStorageAdapter {
  const provider = providerOverride || runtimeConfig.getConfig().storageProvider;
  if (provider === "s3-compatible") {
    return new S3CompatibleBlobStorage();
  }
  return new LocalFilesystemBlobStorage(storageDirOverride);
}

class StorageRegistry {
  public repository: AccountingRepository;
  public blobStorage: BlobStorageAdapter;

  constructor() {
    this.repository = createRepository();
    this.blobStorage = createBlobStorage();
  }

  async init(): Promise<void> {
    await this.blobStorage.init();
    await this.repository.init();
    const persistedAiConfig = await this.repository.getAiConfig();
    if (persistedAiConfig) {
      runtimeConfig.applyPersistedOverrides(persistedAiConfig);
    }
  }

  reconfigure(options: {
    dbProvider?: DbProviderId;
    storageProvider?: StorageProviderId;
    storageDir?: string;
  }) {
    if (options.dbProvider || options.storageDir) {
      this.repository = createRepository(options.dbProvider, options.storageDir);
    }
    if (options.storageProvider || options.storageDir) {
      this.blobStorage = createBlobStorage(options.storageProvider, options.storageDir);
    }
  }
}

export const storageRegistry = new StorageRegistry();
