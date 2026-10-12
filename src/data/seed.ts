import { readFileSync } from "node:fs"
import { join } from "node:path"
import { neon } from "@neondatabase/serverless"
import { config } from "dotenv"

// Load environment variables from .env.local
config({ path: ".env.local" })

const DATABASE_URL = process.env.DATABASE_URL

if (!DATABASE_URL) {
  console.error("DATABASE_URL is not set in .env.local")
  process.exit(1)
}

async function seed() {
  const sql = neon(DATABASE_URL!)

  console.log("Resetting table...")
  await sql`DROP TABLE IF EXISTS tweets`
  await sql`
    CREATE TABLE tweets (
      id TEXT PRIMARY KEY,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    )
  `

  console.log("Reading tweet IDs from JSON...")
  const jsonPath = join(process.cwd(), "src/db/tweet-ids.json")
  const tweetIds: Array<string> = JSON.parse(readFileSync(jsonPath, "utf-8"))

  // The JSON has newest at the top (index 0).
  // To have created_at reflect chronological order, we must insert oldest first.
  const reversedIds = [...tweetIds].reverse()

  console.log(`Found ${reversedIds.length} tweet IDs. Seeding...`)

  // Insert sequentially to ensure created_at order is preserved
  // (Parallel insertions with Promise.all might interleave timestamps)
  const batchSize = 50
  for (let i = 0; i < reversedIds.length; i += batchSize) {
    const batch = reversedIds.slice(i, i + batchSize)
    console.log(`Inserting batch ${Math.floor(i / batchSize) + 1}...`)

    for (const id of batch) {
      await sql`INSERT INTO tweets (id) VALUES (${id})`
    }
  }

  console.log("Seeding complete!")
}

seed().catch(console.error)
