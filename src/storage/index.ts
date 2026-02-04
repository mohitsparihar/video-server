import type { StorageProvider } from "./types";
import { SupabaseStorage } from "./supabase";
import { GCSStorage } from "./gcs";

export function createStorageProvider(): StorageProvider | null {
  const provider = process.env.STORAGE_PROVIDER || "supabase";
  
  if (provider === "supabase") {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_KEY;
    
    if (!url || !key) {
      console.warn("⚠️  SUPABASE_URL or SUPABASE_KEY missing.");
      return null;
    }
    
    return new SupabaseStorage(url, key);
  }
  
  if (provider === "gcs") {
    const projectId = process.env.GCS_PROJECT_ID;
    const bucketName = process.env.GCS_BUCKET_NAME;
    const credentialsPath = process.env.GCS_CREDENTIALS_PATH;
    const credentialsJson = process.env.GCS_CREDENTIALS_JSON;
    
    if (!projectId || !bucketName) {
      console.warn("⚠️  GCS_PROJECT_ID or GCS_BUCKET_NAME missing.");
      return null;
    }
    
    return new GCSStorage(projectId, bucketName, credentialsPath, credentialsJson);
  }
  
  console.error(`❌ Unknown STORAGE_PROVIDER: ${provider}`);
  return null;
}

export * from "./types";
