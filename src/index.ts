/**
 * Video upload server with:
 * - Resumable upload: POST /upload/start, GET /upload/status, POST /upload/chunk, POST /upload/complete
 * - Legacy single-shot: POST /upload (multipart asset + gps_data)
 * - GET /videos, GET /video/:id
 */
import { mkdirSync, existsSync, appendFileSync, renameSync, unlinkSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";

const STORAGE_DIR = join(import.meta.dir, "uploads");
const INPROGRESS_DIR = join(STORAGE_DIR, ".inprogress");

// Ensure the storage directory exists
if (!existsSync(STORAGE_DIR)) {
  mkdirSync(STORAGE_DIR);
}
if (!existsSync(INPROGRESS_DIR)) {
  mkdirSync(INPROGRESS_DIR);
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

// Max upload size: default 2 GB (override with MAX_UPLOAD_MB env var)
const MAX_UPLOAD_MB = parseInt(process.env.MAX_UPLOAD_MB ?? "20480", 10);
const maxRequestBodySize = MAX_UPLOAD_MB * 1024 * 1024;

console.log(`🚀 Video Server starting on port 3000 (max upload: ${MAX_UPLOAD_MB} MB)`);
console.log("   Resumable: POST /upload/start, GET /upload/status, POST /upload/chunk, POST /upload/complete");
console.log("   Legacy:    POST /upload");

Bun.serve({
  port: 3000,
  hostname: "0.0.0.0", // Listen on all network interfaces
  maxRequestBodySize,
  development: false,
  async fetch(req) {
    const url = new URL(req.url);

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
        writeMeta(meta);
        writeFileSync(getPartPath(upload_id), new Uint8Array(0)); // create empty .part
        return Response.json({ upload_id });
      } catch (e) {
        return new Response("Upload start failed", { status: 500 });
      }
    }

    // --- RESUMABLE UPLOAD: STATUS ---
    if (req.method === "GET" && url.pathname === "/upload/status") {
      const upload_id = url.searchParams.get("upload_id");
      if (!upload_id) {
        return Response.json({ error: "upload_id required" }, { status: 400 });
      }
      const meta = readMeta(upload_id);
      if (!meta) {
        return Response.json({ error: "Upload not found" }, { status: 404 });
      }
      return Response.json({
        upload_id: meta.upload_id,
        received_chunk_count: meta.received_chunk_count,
        total_chunks: meta.total_chunks,
      });
    }

    // --- RESUMABLE UPLOAD: CHUNK ---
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
        const meta = readMeta(upload_id);
        if (!meta) {
          return Response.json({ error: "Upload not found" }, { status: 404 });
        }
        if (chunk_index > meta.received_chunk_count) {
          return Response.json({ error: "Chunk gap: send chunks in order" }, { status: 400 });
        }
        if (chunk_index < meta.received_chunk_count) {
          return Response.json({ next_expected: meta.received_chunk_count });
        }
        const buf = Buffer.from(await (chunk as Blob).arrayBuffer());
        if (buf.length > CHUNK_MAX_SIZE) {
          return Response.json({ error: "Chunk too large" }, { status: 400 });
        }
        appendFileSync(getPartPath(upload_id), buf);
        meta.received_chunk_count = chunk_index + 1;
        writeMeta(meta);
        return Response.json({ next_expected: meta.received_chunk_count });
      } catch (e) {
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
          const body = (await req.json()) as { upload_id?: string; file_name?: string; type?: string; gps_data?: string };
          upload_id = typeof body.upload_id === "string" ? body.upload_id : "";
          file_name = typeof body.file_name === "string" ? body.file_name : "";
          type = typeof body.type === "string" ? body.type : "mp4";
          gps_data = typeof body.gps_data === "string" ? body.gps_data : null;
        } else {
          const form = await req.formData();
          upload_id = String(form.get("upload_id") ?? "").trim();
          file_name = String(form.get("file_name") ?? "").trim();
          type = String(form.get("type") ?? "mp4").replace(/^\.+/, "");
          const g = form.get("gps_data");
          gps_data = typeof g === "string" ? g : null;
        }
        if (!upload_id || !file_name) {
          return Response.json({ error: "upload_id and file_name required" }, { status: 400 });
        }
        const meta = readMeta(upload_id);
        if (!meta) {
          return Response.json({ error: "Upload not found" }, { status: 404 });
        }
        if (meta.received_chunk_count !== meta.total_chunks) {
          return Response.json(
            { error: `Incomplete: ${meta.received_chunk_count}/${meta.total_chunks} chunks` },
            { status: 400 }
          );
        }
        const ext = type.startsWith(".") ? type : `.${type}`.replace(/^\.+/, ".") || ".mp4";
        const id = file_name.replace(/\.[^.]+$/, "") || upload_id;
        const partPath = getPartPath(upload_id);
        const finalPath = join(STORAGE_DIR, `${id}${ext}`);
        renameSync(partPath, finalPath);
        if (gps_data) {
          await Bun.write(join(STORAGE_DIR, `${id}.json`), gps_data);
        }
        try {
          unlinkSync(getMetaPath(upload_id));
        } catch {}
        return Response.json({ message: "Upload successful", videoId: id });
      } catch (e) {
        return new Response("Complete failed", { status: 500 });
      }
    }

    // --- ENDPOINT: UPLOAD (legacy single-shot) ---
    // Accepts multipart form like: asset (file), type, file_name, gps_data
    if (req.method === "POST" && url.pathname === "/upload") {
      try {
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
        const typeRaw = formData.get("type");
        const type = typeof typeRaw === "string" ? typeRaw.replace(/^"|"$/g, "") || "mp4" : "mp4";
        const fileNameRaw = formData.get("file_name");
        const fileName = typeof fileNameRaw === "string" ? fileNameRaw.replace(/^"|"$/g, "") || null : null;
        const gpsData = (formData.get("gps_data") as string) || null;

        const size = asset && typeof asset === "object" && "size" in asset ? (asset as Blob).size : 0;
        if (!asset || typeof asset === "string" || size === 0)
          return new Response("No asset (video) uploaded", { status: 400 });

        const id = fileName?.replace(/\.[^.]+$/, "") || crypto.randomUUID();
        const ext = type.startsWith(".") ? type : `.${type}`.replace(/^\.+/, ".") || ".mp4";

        await Bun.write(join(STORAGE_DIR, `${id}${ext}`), asset);
        if (gpsData) {
          await Bun.write(join(STORAGE_DIR, `${id}.json`), gpsData);
        }

        return Response.json({ message: "Upload successful", videoId: id });
      } catch (e) {
        return new Response("Upload failed", { status: 500 });
      }
    }

    // --- ENDPOINT: LIST VIDEOS ---
    if (req.method === "GET" && url.pathname === "/videos") {
      const scanner = new Bun.Glob("*.mp4");
      const videoIds = [];
      for await (const file of scanner.scan(STORAGE_DIR)) {
        videoIds.push(file.replace(".mp4", ""));
      }
      return Response.json(videoIds);
    }

    // --- ENDPOINT: GET VIDEO & DATA ---
    if (req.method === "GET" && url.pathname.startsWith("/video/")) {
      const id = url.pathname.split("/")[2];
      const videoFile = Bun.file(join(STORAGE_DIR, `${id}.mp4`));
      const jsonFile = Bun.file(join(STORAGE_DIR, `${id}.json`));

      if (!(await videoFile.exists())) {
        return new Response("Video not found", { status: 404 });
      }

      // Read JSON data to send in the header
      const metaData = (await jsonFile.exists()) ? await jsonFile.text() : "{}";

      return new Response(videoFile, {
        headers: {
          "Content-Type": "video/mp4",
          "X-Video-Metadata": metaData, // Android can read this header
          "Access-Control-Expose-Headers": "X-Video-Metadata"
        },
      });
    }

    return new Response("Not Found", { status: 404 });
  },
});