/**
 * Storage Provider Interface
 * Defines the contract for all storage backends (Supabase, GCS, etc.)
 */

export interface StorageProvider {
  /**
   * Upload a file to storage
   * @param path - Path in storage (e.g., "video-id/video-id.mp4")
   * @param content - File content (Buffer, Blob, or string)
   * @param contentType - MIME type
   */
  upload(path: string, content: Buffer | Blob | string, contentType: string): Promise<void>;

  /**
   * Download a file from storage
   * @param path - Path in storage
   * @returns File content as Blob, or null if not found
   */
  download(path: string): Promise<Blob | null>;

  /**
   * List items in a directory
   * @param prefix - Directory prefix (empty string for root)
   * @returns Array of file/folder names
   */
  list(prefix: string): Promise<string[]>;

  /**
   * Get public URL for a file
   * @param path - Path in storage
   * @returns Public URL
   */
  getPublicUrl(path: string): string;

  /**
   * Check if provider supports multipart/resumable uploads
   */
  supportsMultipart(): boolean;

  /**
   * Start a multipart upload session (optional, only if supportsMultipart is true)
   * @param path - Final path for the file
   * @returns Upload session info
   */
  startMultipartUpload?(path: string): Promise<{ uploadId: string; uploadUrl?: string }>;

  /**
   * Upload a part/chunk (optional, only if supportsMultipart is true)
   * @param uploadId - Upload session ID
   * @param partNumber - Part number (1-indexed)
   * @param data - Chunk data
   */
  uploadPart?(uploadId: string, partNumber: number, data: Buffer): Promise<void>;

  /**
   * Complete a multipart upload (optional, only if supportsMultipart is true)
   * @param uploadId - Upload session ID
   * @param path - Final path for the file
   */
  completeMultipartUpload?(uploadId: string, path: string): Promise<void>;

  /**
   * Abort a multipart upload (optional, only if supportsMultipart is true)
   * @param uploadId - Upload session ID
   */
  abortMultipartUpload?(uploadId: string): Promise<void>;
}
