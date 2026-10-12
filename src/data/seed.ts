import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { neon } from "@neondatabase/serverless"
import { config } from "dotenv"

import { backfillRows, collectRows } from "../../scripts/backfill"
import { readSchemaStatements } from "./schema"

// Load environment variables from .env.local
config({ path: ".env.local" })

const DATABASE_URL = process.env.DATABASE_URL

if (!DATABASE_URL) {
  console.error("DATABASE_URL is not set in .env.local")
  process.exit(1)
}

// Applies schema.sql verbatim. It used to declare its own two-column CREATE
// TABLE, which drifted from what the insert path actually writes.
// neon() is generic over its response-mode options; pin the defaults so this
// matches what `neon(url)` actually returns.
const applySchema = async (sql: ReturnType<typeof neon<false, false>>) => {
  for (const statement of readSchemaStatements()) {
    await sql.query(statement)
  }
}

async function seed() {
  const sql = neon(DATABASE_URL!)

  console.log("Resetting table...")
  await sql`DROP TABLE IF EXISTS tweets`
  await applySchema(sql)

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

  // Seeding inserts ids only, which on its own leaves a table with nothing to
  // search. The raw/ captures hold the content for a subset of those ids, so
  // replay them here rather than leaving the fresh database empty.
  if (existsSync(join(process.cwd(), "raw"))) {
    console.log("Backfilling content from raw/...")
    const rows = collectRows()
    const updated = await backfillRows(sql, rows)
    console.log(`Backfilled ${updated} of ${rows.length} captured tweets.`)
    console.log(
      "The rest were never captured locally; run a refresh to fetch them."
    )
  } else {
    console.log("No raw/ directory found — rows have ids but no content.")
  }
}

seed().catch(console.error)
