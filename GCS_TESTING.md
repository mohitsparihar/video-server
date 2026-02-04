# Testing GCS Multipart Upload

When you have GCS credentials available, follow these steps to test the multipart upload feature:

## 1. Configure GCS

Update your `.env` file:
```bash
STORAGE_PROVIDER=gcs
GCS_PROJECT_ID=your-project-id
GCS_BUCKET_NAME=your-bucket-name
GCS_CREDENTIALS_JSON={"type":"service_account",...}
```

## 2. Restart Server

```bash
bun run src/index.ts
```

You should see:
```
🚀 Video Server starting on port 3000
   Storage Provider: GCS
   Multipart Upload: ENABLED (no disk)
   Upload Limit: 20480 MB
```

## 3. Run Verification

```bash
bun run verify-upload-flow.ts
```

## 4. Verify No Disk Usage

Check that `src/uploads/.inprogress/` remains empty during upload:
```bash
ls -la src/uploads/.inprogress/
```

With GCS multipart enabled, chunks are stored in memory and uploaded directly to GCS without touching the disk.

## Key Differences

**Supabase (Disk-based)**:
- Chunks are appended to local file
- Complete uploads the stitched file
- Files are cleaned up immediately after upload

**GCS (Multipart)**:
- Chunks are stored in memory
- Each chunk is uploaded directly to GCS
- Complete finalizes the multipart upload
- Zero disk usage
