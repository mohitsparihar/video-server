import { createClient, SupabaseClient } from "@supabase/supabase-js";
import type { StorageProvider } from "./types";

export class SupabaseStorage implements StorageProvider {
  private client: SupabaseClient;
  private bucketName: string;

  constructor(url: string, key: string, bucketName: string = "videos") {
    this.client = createClient(url, key);
    this.bucketName = bucketName;
  }

  async upload(path: string, content: Buffer | Blob | string, contentType: string): Promise<void> {
    const { error } = await this.client.storage
      .from(this.bucketName)
      .upload(path, content, {
        contentType,
        upsert: true
      });
    
    if (error) throw new Error(`Supabase upload failed: ${error.message}`);
  }

  async download(path: string): Promise<Blob | null> {
    const { data, error } = await this.client.storage
      .from(this.bucketName)
      .download(path);
    
    if (error || !data) return null;
    return data;
  }

  async list(prefix: string): Promise<string[]> {
    const { data, error } = await this.client.storage
      .from(this.bucketName)
      .list(prefix, {
        limit: 100,
        sortBy: { column: 'created_at', order: 'desc' }
      });
    
    if (error || !data) return [];
    
    // Return folder names (items without extensions)
    return data
      .map(f => f.name)
      .filter(name => !name.includes("."));
  }

  getPublicUrl(path: string): string {
    const { data } = this.client.storage
      .from(this.bucketName)
      .getPublicUrl(path);
    
    return data.publicUrl;
  }

  supportsMultipart(): boolean {
    return false; // Supabase uses disk-based chunking
  }
}
