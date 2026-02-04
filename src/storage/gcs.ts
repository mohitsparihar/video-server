import { Storage } from "@google-cloud/storage";
import type { StorageProvider } from "./types";

export class GCSStorage implements StorageProvider {
  private storage: Storage;
  private bucketName: string;

  constructor(projectId: string, bucketName: string, credentialsPath?: string, credentialsJson?: string) {
    const options: any = { projectId };
    
    if (credentialsPath) {
      options.keyFilename = credentialsPath;
    } else if (credentialsJson) {
      options.credentials = JSON.parse(credentialsJson);
    }
    
    this.storage = new Storage(options);
    this.bucketName = bucketName;
  }

  async upload(path: string, content: Buffer | Blob | string, contentType: string): Promise<void> {
    const bucket = this.storage.bucket(this.bucketName);
    const file = bucket.file(path);
    
    let buffer: Buffer;
    if (content instanceof Buffer) {
      buffer = content;
    } else if (content instanceof Blob) {
      buffer = Buffer.from(await content.arrayBuffer());
    } else {
      buffer = Buffer.from(content);
    }
    
    await file.save(buffer, {
      contentType,
      metadata: {
        contentType
      }
    });
  }

  async download(path: string): Promise<Blob | null> {
    try {
      const bucket = this.storage.bucket(this.bucketName);
      const file = bucket.file(path);
      
      const [buffer] = await file.download();
      return new Blob([buffer]);
    } catch (error) {
      return null;
    }
  }

  async list(prefix: string): Promise<string[]> {
    const bucket = this.storage.bucket(this.bucketName);
    const [files] = await bucket.getFiles({ prefix: prefix || undefined });
    
    // Extract folder names from root level
    const folders = new Set<string>();
    
    for (const file of files) {
      const parts = file.name.split('/');
      if (parts.length > 1 && parts[0]) {
        folders.add(parts[0]);
      }
    }
    
    return Array.from(folders);
  }

  getPublicUrl(path: string): string {
    return `https://storage.googleapis.com/${this.bucketName}/${path}`;
  }

  supportsMultipart(): boolean {
    return true; // GCS supports resumable uploads
  }

  // Multipart upload implementation
  private uploadSessions: Map<string, { file: any; buffer: Buffer[] }> = new Map();

  async startMultipartUpload(path: string): Promise<{ uploadId: string; uploadUrl?: string }> {
    const uploadId = crypto.randomUUID();
    const bucket = this.storage.bucket(this.bucketName);
    const file = bucket.file(path);
    
    // Initialize session with empty buffer array
    this.uploadSessions.set(uploadId, { file, buffer: [] });
    
    return { uploadId };
  }

  async uploadPart(uploadId: string, partNumber: number, data: Buffer): Promise<void> {
    const session = this.uploadSessions.get(uploadId);
    if (!session) throw new Error(`Upload session ${uploadId} not found`);
    
    // Store parts in order
    session.buffer[partNumber - 1] = data;
  }

  async completeMultipartUpload(uploadId: string, path: string): Promise<void> {
    const session = this.uploadSessions.get(uploadId);
    if (!session) throw new Error(`Upload session ${uploadId} not found`);
    
    // Concatenate all parts
    const completeBuffer = Buffer.concat(session.buffer);
    
    // Upload the complete file
    await session.file.save(completeBuffer, {
      contentType: 'video/mp4',
      metadata: {
        contentType: 'video/mp4'
      }
    });
    
    // Cleanup
    this.uploadSessions.delete(uploadId);
  }

  async abortMultipartUpload(uploadId: string): Promise<void> {
    this.uploadSessions.delete(uploadId);
  }
}
