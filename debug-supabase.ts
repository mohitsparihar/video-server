import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_KEY = process.env.SUPABASE_KEY || "";
const BUCKET_NAME = "videos";

async function testSupabase() {
  console.log("🛠️  Testing Supabase Connection...");
  console.log(`   URL: ${SUPABASE_URL}`);
  console.log(`   Key Length: ${SUPABASE_KEY.length}`);

  if (!SUPABASE_URL || !SUPABASE_KEY) {
    console.error("❌ Missing SUPABASE_URL or SUPABASE_KEY env vars.");
    process.exit(1);
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

  // 1. List Buckets
  console.log("\n1️⃣  Listing Buckets...");
  const { data: buckets, error: bucketError } = await supabase.storage.listBuckets();
  
  if (bucketError) {
    console.error("❌ Failed to list buckets:", bucketError.message);
    // Common cause: Wrong keys or RLS prevents listing.
  } else {
    console.log("   Buckets found:", buckets.map(b => b.name).join(", "));
    const targetBucket = buckets.find(b => b.name === BUCKET_NAME);
    if (!targetBucket) {
        console.error(`❌ Bucket '${BUCKET_NAME}' NOT found! Please create it in your Supabase Dashboard.`);
    } else {
        console.log(`✅ Bucket '${BUCKET_NAME}' exists.`);
    }
  }

  // 2. Try Upload
  console.log(`\n2️⃣  Attempting Test Upload to '${BUCKET_NAME}'...`);
  const testFileName = `test-${Date.now()}.txt`;
  const { data: uploadData, error: uploadError } = await supabase.storage
    .from(BUCKET_NAME)
    .upload(testFileName, "Hello from Debug Script!", {
      contentType: "text/plain",
      upsert: true
    });

  if (uploadError) {
    console.error("❌ Upload Failed:", uploadError.message);
    console.error("   Details:", uploadError);
  } else {
    console.log(`✅ Upload Successful! Path: ${uploadData.path}`);
  }

  // 3. Try Public URL
  console.log(`\n3️⃣  Checking Public URL...`);
  const { data: publicUrlData } = supabase.storage.from(BUCKET_NAME).getPublicUrl(testFileName);
  console.log(`   URL: ${publicUrlData.publicUrl}`);
  
  console.log("\n🏁 Done.");
}

testSupabase();
