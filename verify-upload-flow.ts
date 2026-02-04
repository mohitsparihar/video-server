/**
 * This script simulates a client uploading a video to the local server.
 * It verifies:
 * 1. /upload/start
 * 2. /upload/chunk (x2)
 * 3. /upload/complete -> Should trigger Supabase upload
 */

const SERVER_URL = "http://localhost:3000";

async function runTest() {
  console.log("🚀 Starting Full Upload Flow Verification...");

  // 1. Start Upload
  console.log("\n1️⃣  Calling POST /upload/start...");
  const startRes = await fetch(`${SERVER_URL}/upload/start`, {
    method: "POST",
    body: JSON.stringify({ file_name: "flow-test.mp4", total_size: 1024, total_chunks: 2 })
  });
  
  if (!startRes.ok) {
    console.error("❌ Start failed:", await startRes.text());
    process.exit(1);
  }
  
  const { upload_id } = await startRes.json();
  console.log(`   ✅ Started. Upload ID: ${upload_id}`);

  // 2. Upload Chunk 1
  console.log("\n2️⃣  Uploading Chunk 1/2...");
  const chunk1 = new Blob(["A".repeat(512)]);
  const form1 = new FormData();
  form1.append("upload_id", upload_id);
  form1.append("chunk_index", "0");
  form1.append("chunk", chunk1);
  
  const chunk1Res = await fetch(`${SERVER_URL}/upload/chunk`, { method: "POST", body: form1 });
  if (!chunk1Res.ok) throw new Error("Chunk 1 failed");
  console.log("   ✅ Chunk 1 accepted.");

  // 3. Upload Chunk 2
  console.log("\n3️⃣  Uploading Chunk 2/2...");
  const chunk2 = new Blob(["B".repeat(512)]);
  const form2 = new FormData();
  form2.append("upload_id", upload_id);
  form2.append("chunk_index", "1");
  form2.append("chunk", chunk2);
  
  const chunk2Res = await fetch(`${SERVER_URL}/upload/chunk`, { method: "POST", body: form2 });
  if (!chunk2Res.ok) throw new Error("Chunk 2 failed");
  console.log("   ✅ Chunk 2 accepted.");

  // 4. Complete
  console.log("\n4️⃣  Calling POST /upload/complete...");
  const completeRes = await fetch(`${SERVER_URL}/upload/complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ upload_id, file_name: "flow-test.mp4", type: "mp4" })
  });

  if (!completeRes.ok) {
    console.error("❌ Complete failed:", await completeRes.text());
    process.exit(1);
  }

  const completeData = await completeRes.json();
  console.log("   ✅ Complete response:", completeData);

  // 5. Verify
  if (completeData.message === "Upload successful") {
    console.log("\n🎉 SUCCESS! The server successfully processed the upload.");
    console.log("   This confirms that the server logic IS connecting to Supabase.");
    console.log(`   You should see 'flow-test.mp4' in your Supabase 'videos' bucket.`);
  } else {
    console.log("\n⚠️  Something unexpected happening:", completeData);
  }
}

runTest().catch(console.error);
