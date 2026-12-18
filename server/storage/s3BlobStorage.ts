import crypto from "crypto";
import { runtimeConfig, validateServiceUrl } from "../config/runtimeConfig";
import { BlobStorageAdapter, StoredBlobResult } from "./interfaces";

/**
 * Optional S3-compatible / MinIO object storage adapter using pre-signed or gateway HTTP endpoints.
 * Keeps cloud object storage decoupled from accounting logic.
 */
export class S3CompatibleBlobStorage implements BlobStorageAdapter {
  readonly provider = "s3-compatible" as const;

  private getConfig() {
    const cfg = runtimeConfig.getConfig();
    const endpoint = validateServiceUrl(cfg.s3Endpoint, "S3_ENDPOINT");
    const bucket = cfg.s3Bucket || "comptadz-documents";
    const accessKey = process.env.S3_ACCESS_KEY || "";
    const secretKey = process.env.S3_SECRET_KEY || "";
    return { endpoint, bucket, accessKey, secretKey };
  }

  private assertConfigured() {
    const { endpoint, accessKey, secretKey } = this.getConfig();
    if (!endpoint || !accessKey || !secretKey) {
      throw new Error(
        "STORAGE_PROVIDER=s3-compatible nécessite S3_ENDPOINT, S3_ACCESS_KEY et S3_SECRET_KEY dans .env."
      );
    }
  }

  async init(): Promise<void> {
    // Verified on health check / usage
  }

  async saveFile(
    storedFileName: string,
    buffer: Buffer,
    mimeType: string = "application/octet-stream"
  ): Promise<StoredBlobResult> {
    this.assertConfigured();
    const { endpoint, bucket, accessKey } = this.getConfig();
    const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
    const objectUrl = `${endpoint}/${encodeURIComponent(bucket)}/${encodeURIComponent(
      storedFileName
    )}`;

    const res = await fetch(objectUrl, {
      method: "PUT",
      headers: {
        "Content-Type": mimeType,
        "x-amz-content-sha256": sha256,
        Authorization: `Bearer ${accessKey}`,
      },
      body: new Uint8Array(buffer),
      signal: AbortSignal.timeout(30000),
    });

    if (!res.ok) {
      throw new Error(`Erreur stockage S3-compatible (${res.status}).`);
    }

    return {
      storedFileName,
      sizeBytes: buffer.length,
      sha256,
    };
  }

  async readFile(storedFileName: string): Promise<Buffer | null> {
    this.assertConfigured();
    const { endpoint, bucket, accessKey } = this.getConfig();
    const objectUrl = `${endpoint}/${encodeURIComponent(bucket)}/${encodeURIComponent(
      storedFileName
    )}`;
    const res = await fetch(objectUrl, {
      headers: { Authorization: `Bearer ${accessKey}` },
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Erreur lecture S3-compatible (${res.status}).`);
    const ab = await res.arrayBuffer();
    return Buffer.from(ab);
  }

  async exists(storedFileName: string): Promise<boolean> {
    try {
      this.assertConfigured();
      const { endpoint, bucket, accessKey } = this.getConfig();
      const objectUrl = `${endpoint}/${encodeURIComponent(bucket)}/${encodeURIComponent(
        storedFileName
      )}`;
      const res = await fetch(objectUrl, {
        method: "HEAD",
        headers: { Authorization: `Bearer ${accessKey}` },
        signal: AbortSignal.timeout(5000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async deleteFile(storedFileName: string): Promise<void> {
    this.assertConfigured();
    const { endpoint, bucket, accessKey } = this.getConfig();
    const objectUrl = `${endpoint}/${encodeURIComponent(bucket)}/${encodeURIComponent(
      storedFileName
    )}`;
    await fetch(objectUrl, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessKey}` },
      signal: AbortSignal.timeout(10000),
    }).catch(() => {});
  }

  async checkHealth() {
    const { endpoint, bucket, accessKey, secretKey } = this.getConfig();
    if (!endpoint || !accessKey || !secretKey) {
      return {
        available: false,
        provider: "s3-compatible" as const,
        location: endpoint || "unconfigured",
        reason: "Variables S3_ENDPOINT / S3_ACCESS_KEY / S3_SECRET_KEY manquantes",
      };
    }
    return {
      available: true,
      provider: "s3-compatible" as const,
      location: `${endpoint}/${bucket}`,
    };
  }
}
