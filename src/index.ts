/**
 * Video upload server with:
 * - Resumable upload: POST /upload/start, GET /upload/status, POST /upload/chunk, POST /upload/complete
 * - Legacy single-shot: POST /upload (multipart asset + gps_data)
 * - GET /videos, GET /video/:id
 */
import { mkdirSync, existsSync, appendFileSync, renameSync, unlinkSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { createStorageProvider } from "./storage";

// --- CONFIGURATION ---
const STORAGE_DIR = join(import.meta.dir, "uploads");
const INPROGRESS_DIR = join(STORAGE_DIR, ".inprogress");

// Ensure the storage directory exists (for temporary chunk stitching)
if (!existsSync(STORAGE_DIR)) {
  mkdirSync(STORAGE_DIR);
}
if (!existsSync(INPROGRESS_DIR)) {
  mkdirSync(INPROGRESS_DIR);
}

// Initialize Storage Provider
const storage = createStorageProvider();

if (!storage) {
  console.error("❌ Storage provider not configured. Check environment variables.");
  process.exit(1);
}

const CHUNK_MAX_SIZE = 1024 * 1024; // 1MB max per chunk for /upload/chunk

interface UploadMeta {
  upload_id: string;
  file_name: string;
  total_size: number;
  total_chunks: number;
  received_chunk_count: number;
}

function getMetaPath(uploadId: string): string {
  return join(INPROGRESS_DIR, `${uploadId}.meta`);
}

function getPartPath(uploadId: string): string {
  return join(INPROGRESS_DIR, `${uploadId}.part`);
}

function readMeta(uploadId: string): UploadMeta | null {
  try {
    const raw = readFileSync(getMetaPath(uploadId), "utf-8");
    return JSON.parse(raw) as UploadMeta;
  } catch {
    return null;
  }
}

function writeMeta(meta: UploadMeta): void {
  writeFileSync(getMetaPath(meta.upload_id), JSON.stringify(meta));
}

// Detect multipart support
const SUPPORTS_MULTIPART = storage.supportsMultipart();

// In-memory metadata storage for multipart uploads (when supported)
const multipartUploads = new Map<string, UploadMeta>();

// Max upload size: default 2 GB (override with MAX_UPLOAD_MB env var)
const MAX_UPLOAD_MB = parseInt(process.env.MAX_UPLOAD_MB ?? "20480", 10);
const maxRequestBodySize = MAX_UPLOAD_MB * 1024 * 1024;

const providerName = process.env.STORAGE_PROVIDER || "supabase";
console.log(`🚀 Video Server starting on port 3000`);
console.log(`   Storage Provider: ${providerName.toUpperCase()}`);
console.log(`   Multipart Upload: ${SUPPORTS_MULTIPART ? "ENABLED (no disk)" : "DISABLED (disk-based)"}`);
console.log(`   Upload Limit: ${MAX_UPLOAD_MB} MB`);

Bun.serve({
  port: 3000,
  hostname: "0.0.0.0", // Listen on all network interfaces
  maxRequestBodySize,
  development: false,
  async fetch(req) {
    const url = new URL(req.url);

    // --- HEALTH CHECK ---
    if (url.pathname === "/") {
      return new Response("Video Server Running. Use /videos to list.");
    }

    // --- RESUMABLE UPLOAD: START ---
    if (req.method === "POST" && url.pathname === "/upload/start") {
      try {
        const body = (await req.json()) as { file_name?: string; total_size?: number; total_chunks?: number };
        const file_name = typeof body.file_name === "string" ? body.file_name : null;
        const total_size = typeof body.total_size === "number" ? body.total_size : 0;
        const total_chunks = typeof body.total_chunks === "number" ? body.total_chunks : 0;
        if (!file_name || total_size <= 0 || total_chunks <= 0) {
          return Response.json({ error: "file_name, total_size, total_chunks required" }, { status: 400 });
        }
        const upload_id = crypto.randomUUID();
        const meta: UploadMeta = {
          upload_id,
          file_name,
          total_size,
          total_chunks,
          received_chunk_count: 0,
        };
        
        if (SUPPORTS_MULTIPART) {
          // Multipart: Store metadata in memory, start multipart upload
          multipartUploads.set(upload_id, meta);
          const id = file_name.replace(/\.[^.]+$/, "") || upload_id;
          const path = `${id}/${id}.mp4`;
          await storage.startMultipartUpload!(path);
        } else {
          // Disk-based: Store metadata on disk, create empty part file
          writeMeta(meta);
          writeFileSync(getPartPath(upload_id), new Uint8Array(0));
        }
        
        return Response.json({ upload_id });
      } catch (e) {
        return new Response("Upload start failed", { status: 500 });
      }
    }

    // --- RESUMABLE UPLOAD: status, chunk ---
    // (These rely on local FS for stitching, which is fine on Render as long as instance is awake)
    
    if (req.method === "GET" && url.pathname === "/upload/status") {
      const upload_id = url.searchParams.get("upload_id");
      if (!upload_id) return Response.json({ error: "upload_id required" }, { status: 400 });
      
      const meta = SUPPORTS_MULTIPART ? multipartUploads.get(upload_id) : readMeta(upload_id);
      if (!meta) return Response.json({ error: "Upload not found" }, { status: 404 });
      
      return Response.json({
        upload_id: meta.upload_id,
        received_chunk_count: meta.received_chunk_count,
        total_chunks: meta.total_chunks,
      });
    }

    if (req.method === "POST" && url.pathname === "/upload/chunk") {
      try {
        const formData = await req.formData();
        const uploadIdRaw = formData.get("upload_id");
        const chunkIndexRaw = formData.get("chunk_index");
        let chunk: Blob | File | null = formData.get("chunk") as Blob | File | null;
        if (!chunk && formData.get("data")) chunk = formData.get("data") as Blob;
        
        const upload_id = typeof uploadIdRaw === "string" ? uploadIdRaw.trim() : "";
        const chunk_index = typeof chunkIndexRaw === "string" ? parseInt(chunkIndexRaw, 10) : NaN;

        if (!upload_id || Number.isNaN(chunk_index) || chunk_index < 0 || !chunk || typeof chunk === "string") {
          return Response.json({ error: "upload_id, chunk_index, chunk required" }, { status: 400 });
        }
        
        const meta = SUPPORTS_MULTIPART ? multipartUploads.get(upload_id) : readMeta(upload_id);
        if (!meta) return Response.json({ error: "Upload not found" }, { status: 404 });
        
        if (chunk.size > CHUNK_MAX_SIZE) {
          return Response.json({ error: `Chunk too large (max ${CHUNK_MAX_SIZE} bytes)` }, { status: 413 });
        }
        
        const buf = Buffer.from(await chunk.arrayBuffer());
        
        if (SUPPORTS_MULTIPART) {
          // Multipart: Upload part directly to storage
          await storage.uploadPart!(upload_id, chunk_index + 1, buf);
          meta.received_chunk_count += 1;
          multipartUploads.set(upload_id, meta);
        } else {
          // Disk-based: Append to local file
          const partPath = getPartPath(upload_id);
          appendFileSync(partPath, buf);
          meta.received_chunk_count += 1;
          writeMeta(meta);
        }
        
        return Response.json({ message: "Chunk received", received_chunk_count: meta.received_chunk_count });
      } catch (e) {
        console.error("Chunk error:", e);
        return new Response("Chunk upload failed", { status: 500 });
      }
    }

    // --- RESUMABLE UPLOAD: COMPLETE ---
    if (req.method === "POST" && url.pathname === "/upload/complete") {
      try {
        const contentType = req.headers.get("content-type") ?? "";
        let upload_id: string;
        let file_name: string;
        let type = "mp4";
        let gps_data: string | null = null;

        if (contentType.includes("application/json")) {
            const body = (await req.json()) as any;
            upload_id = body.upload_id;
            file_name = body.file_name;
            type = body.type ?? "mp4";
            gps_data = body.gps_data;
        } else {
            const form = await req.formData();
            upload_id = String(form.get("upload_id") ?? "").trim();
            file_name = String(form.get("file_name") ?? "").trim();
            type = String(form.get("type") ?? "mp4");
            gps_data = String(form.get("gps_data") ?? "");
            if (gps_data === "null") gps_data = null;
        }

        if (!upload_id || !file_name) return Response.json({ error: "upload_id and file_name required" }, { status: 400 });

        const meta = SUPPORTS_MULTIPART ? multipartUploads.get(upload_id) : readMeta(upload_id);
        if (!meta) return Response.json({ error: "Upload not found" }, { status: 404 });
        
        if (meta.received_chunk_count !== meta.total_chunks) {
          return Response.json({ error: `Incomplete: ${meta.received_chunk_count}/${meta.total_chunks}` }, { status: 400 });
        }

        const ext = type.startsWith(".") ? type : `.${type}`.replace(/^\.+/, ".") || ".mp4";
        const id = file_name.replace(/\.[^.]+$/, "") || upload_id;
        const videoPath = `${id}/${id}${ext}`;
        const jsonPath = `${id}/${id}.json`;

        if (SUPPORTS_MULTIPART) {
          // Multipart: Complete the multipart upload
          console.log(`Completing multipart upload for ${videoPath}...`);
          await storage.completeMultipartUpload!(upload_id, videoPath);
          
          if (gps_data) {
            console.log(`Uploading ${jsonPath} (metadata) to storage...`);
            await storage.upload(jsonPath, gps_data, "application/json");
          }
          
          // Cleanup memory
          multipartUploads.delete(upload_id);
        } else {
          // Disk-based: Upload stitched file from disk
          console.log(`Uploading ${videoPath} to storage...`);
          const partPath = getPartPath(upload_id);
          const fileBuf = readFileSync(partPath);
          await storage.upload(videoPath, fileBuf, "video/mp4");
          
          if (gps_data) {
            console.log(`Uploading ${jsonPath} (metadata) to storage...`);
            await storage.upload(jsonPath, gps_data, "application/json");
          }

          // Cleanup local files
          try { unlinkSync(partPath); } catch {}
          try { unlinkSync(getMetaPath(upload_id)); } catch {}
        }

        return Response.json({ message: "Upload successful", videoId: id });
      } catch (e) {
        console.error("Complete error:", e);
        return new Response("Complete failed: " + String(e), { status: 500 });
      }
    }

    // --- ENDPOINT: UPLOAD (legacy single-shot) ---
    if (req.method === "POST" && url.pathname === "/upload") {
      try {
        // Parse Multipart
        let formData: FormData;
        const contentType = req.headers.get("content-type") ?? "";
        const boundaryMatch = contentType.match(/boundary=([^;\s]+)/);
        if (boundaryMatch && req.body) {
          const boundary = boundaryMatch[1].replace(/^["']|["']$/g, "").trim();
          formData = await Bun.readableStreamToFormData(req.body!, boundary);
        } else {
          formData = await req.formData();
        }

        let asset: Blob | File | null = formData.get("asset") as Blob | File | null;
        if (!asset || typeof asset === "string") {
            for (const [, value] of formData.entries()) {
             if (value && typeof value === "object" && "size" in value && (value as Blob).size > 0) {
              asset = value as Blob;
              break;
             }
            }
        }
        
        const type = String(formData.get("type") ?? "mp4").replace(/^"|"$/g, "");
        const fileName = String(formData.get("file_name") ?? "").replace(/^"|"$/g, "") || null;
        let gpsData = String(formData.get("gps_data") ?? "");
        if (gpsData === "null") gpsData = "";

        if (!asset || typeof asset === "string" || asset.size === 0) {
             return new Response("No asset uploaded", { status: 400 });
        }

        const id = fileName?.replace(/\.[^.]+$/, "") || crypto.randomUUID();
        const ext = type.startsWith(".") ? type : `.${type}`.replace(/^\.+/, ".") || ".mp4";

        const videoPath = `${id}/${id}${ext}`;
        const jsonPath = `${id}/${id}.json`;

        console.log(`Legacy Upload: ${videoPath} to storage...`);
        
        const buf = Buffer.from(await asset.arrayBuffer());
        await storage.upload(videoPath, buf, "video/mp4");

        if (gpsData) {
            await storage.upload(jsonPath, gpsData, "application/json");
        }

        return Response.json({ message: "Upload successful", videoId: id });
      } catch (e) {
        console.error("Upload error:", e);
        return new Response("Upload failed", { status: 500 });
      }
    }

    // --- ENDPOINT: LIST VIDEOS ---
    if (req.method === "GET" && url.pathname === "/videos") {
      try {
        const videoIds = await storage.list("");
        return Response.json(videoIds);
      } catch (error) {
        console.error("List error:", error);
        return Response.json([]);
      }
    }

    // --- ENDPOINT: GET VIDEO & DATA ---
    if (req.method === "GET" && url.pathname.startsWith("/video/")) {
      const id = url.pathname.split("/")[2];

      // Path: id/id.mp4
      const videoName = `${id}/${id}.mp4`;
      const jsonName = `${id}/${id}.json`;

      // 1. Try to fetch GPS metadata (if exists)
      let metaData = "{}";
      const jsonData = await storage.download(jsonName);
      if (jsonData) {
          metaData = await jsonData.text();
      }

      // 2. Fetch Video Stream
      const videoData = await storage.download(videoName);
      
      if (!videoData) {
          // Try fallback to old flat format for backward compatibility
          const flatName = `${id}.mp4`;
          const flatData = await storage.download(flatName);
          
          if (flatData) {
              return new Response(flatData, {
                  headers: { "Content-Type": "video/mp4", "X-Video-Metadata": metaData, "Access-Control-Expose-Headers": "X-Video-Metadata" }
              });
          }

          return new Response("Video not found", { status: 404 });
      }

      // 3. Return response with header
      return new Response(videoData, {
        headers: {
          "Content-Type": "video/mp4",
          "X-Video-Metadata": metaData,
          "Access-Control-Expose-Headers": "X-Video-Metadata"
        },
      });
    }

    return new Response("Not Found", { status: 404 });
  },
});