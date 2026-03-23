import { createServerFn } from "@tanstack/react-start"
import { neon } from "@neondatabase/serverless"

export const getSqlClient = () => {
  if (process.env.DATABASE_URL == null) {
    throw new Error("Missing database url")
  }
  return neon(process.env.DATABASE_URL)
}

export const getServerlessDriverData = createServerFn({
  method: "GET",
}).handler(async () => {
  const sql = getSqlClient()
  const response = await sql`SELECT version()`

  return response[0].version
})
