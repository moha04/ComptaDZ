import fs from "fs";
import path from "path";
import crypto from "crypto";
import { runtimeConfig } from "../config/runtimeConfig";
import { BlobStorageAdapter, StoredBlobResult } from "./interfaces";

export class LocalFilesystemBlobStorage implements BlobStorageAdapter {
  readonly provider = "local" as const;
  private readonly docsDir: string;

  constructor(storageDir?: string) {
    const base = path.resolve(storageDir || runtimeConfig.getConfig().storageDir);
    this.docsDir = path.resolve(base, "documents");
  }

  private resolveSafePath(storedFileName: string): string {
    const cleanName = path.basename(storedFileName || "");
    if (!cleanName || cleanName !== storedFileName) {
      throw new Error("Nom de fichier de stockage invalide.");
    }
    const target = path.resolve(this.docsDir, cleanName);
    if (!target.startsWith(this.docsDir + path.sep)) {
      throw new Error("Accès hors répertoire de stockage refusé.");
    }
    return target;
  }

  async init(): Promise<void> {
    fs.mkdirSync(this.docsDir, { recursive: true });
  }

  async saveFile(storedFileName: string, buffer: Buffer): Promise<StoredBlobResult> {
    await this.init();
    const target = this.resolveSafePath(storedFileName);
    fs.writeFileSync(target, buffer);
    const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
    return {
      storedFileName,
      sizeBytes: buffer.length,
      sha256,
    };
  }

  async readFile(storedFileName: string): Promise<Buffer | null> {
    const target = this.resolveSafePath(storedFileName);
    if (!fs.existsSync(target)) return null;
    return fs.readFileSync(target);
  }

  async exists(storedFileName: string): Promise<boolean> {
    try {
      const target = this.resolveSafePath(storedFileName);
      return fs.existsSync(target);
    } catch {
      return false;
    }
  }

  async deleteFile(storedFileName: string): Promise<void> {
    try {
      const target = this.resolveSafePath(storedFileName);
      if (fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
    } catch {
      // Ignore delete cleanup errors
    }
  }

  async checkHealth() {
    try {
      await this.init();
      return {
        available: true,
        provider: "local" as const,
        location: this.docsDir,
      };
    } catch (err: any) {
      return {
        available: false,
        provider: "local" as const,
        location: this.docsDir,
        reason: err?.message || "Local storage directory unavailable",
      };
    }
  }
}
