/**
 * Applies src/data/schema.sql to the live database, idempotently.
 *
 * Usage: bun run db:migrate
 *
 * Safe to re-run: every statement in schema.sql is CREATE ... IF NOT EXISTS or
 * ALTER ... ADD COLUMN IF NOT EXISTS.
 */
import { neon } from "@neondatabase/serverless"
import { config } from "dotenv"

import { readSchemaStatements } from "../src/data/schema"

config({ path: ".env.local" })

async function main() {
  const url = process.env.DATABASE_URL
  if (!url) {
    console.error("DATABASE_URL is not set (.env.local)")
    process.exit(1)
  }

  const sql = neon(url)
  const statements = readSchemaStatements()

  console.log(`Applying ${statements.length} statements...`)
  for (const statement of statements) {
    const label = statement.split("\n")[0].slice(0, 60)
    try {
      await sql.query(statement)
      console.log(`  ok   ${label}`)
    } catch (error) {
      console.error(`  FAIL ${label}`)
      console.error(
        `       ${error instanceof Error ? error.message : String(error)}`
      )
      process.exit(1)
    }
  }
  console.log("Done.")
}

void main()
