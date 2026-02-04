# Deploy Video Server to Render & Connect Storage

This guide explains how to deploy your Video Server to [Render](https://render.com) using the Free Tier and connect it to either Supabase or Google Cloud Storage.

## Storage Provider Options

The server now supports two storage backends:
- **Supabase Storage** (default)
- **Google Cloud Storage (GCS)**

Choose your provider via the `STORAGE_PROVIDER` environment variable.

---

## Option 1: Supabase Storage

### 1. Supabase Setup
1.  **Retrieve Keys**: Go to **Project Settings > API**.
    -   Copy `Project URL`.
    -   Copy `service_role` key (recommended for server-side upload).
2.  **Create Bucket**: Go to **Storage**.
    -   Create a new bucket named `videos`.
    -   **Important**: Make it **Public Bucket** so files can be accessed via URL.

### 2. Environment Variables
Set these in your `.env` file (local) or Render dashboard (production):
```bash
STORAGE_PROVIDER=supabase
SUPABASE_URL=your_project_url
SUPABASE_KEY=your_service_role_key
MAX_UPLOAD_MB=2048
```

---

## Option 2: Google Cloud Storage

### 1. GCS Setup
1.  **Create Project**: Go to [Google Cloud Console](https://console.cloud.google.com).
2.  **Create Bucket**: Go to **Cloud Storage > Buckets** and create a bucket.
3.  **Create Service Account**:
    -   Go to **IAM & Admin > Service Accounts**.
    -   Create a service account with **Storage Object Admin** role.
    -   Download the JSON key file.

### 2. Environment Variables
Set these in your `.env` file (local) or Render dashboard (production):
```bash
STORAGE_PROVIDER=gcs
GCS_PROJECT_ID=your-project-id
GCS_BUCKET_NAME=your-bucket-name
GCS_CREDENTIALS_JSON={"type":"service_account",...}
MAX_UPLOAD_MB=2048
```

**Note**: For `GCS_CREDENTIALS_JSON`, paste the entire contents of your service account JSON key file (minified).

Alternatively, you can use a file path:
```bash
GCS_CREDENTIALS_PATH=/path/to/credentials.json
```

---

## Render Deployment

1.  Log in to [Render.com](https://render.com).
2.  Click **New +** -> **Web Service**.
3.  Connect your GitHub repository (`video-server`).
4.  **Configuration**:
    -   **Name**: `video-server`
    -   **Runtime**: `Docker` (It should detect the Dockerfile)
    -   **Instance Type**: `Free`
5.  **Environment Variables** (Advanced):
    -   Add the variables from your chosen storage provider above.
6.  Click **Create Web Service**.

## Verification
1.  Wait for deployment to finish (Green checkmark).
2.  Copy the URL (e.g., `https://video-server.onrender.com`).
3.  Test with `curl` or open `https://video-server.onrender.com/videos` (should return `[]`).

## NOTE on Render Free Tier
- The server will **sleep** after 15 minutes of inactivity.
- Waking up takes ~30-60 seconds.
- **Chunked Uploads**: If the server sleeps/restarts *during* a chunked upload, that upload will fail and must be restarted.
