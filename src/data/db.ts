import { neon } from "@neondatabase/serverless"

export const getSqlClient = () => {
  if (process.env.DATABASE_URL == null) {
    throw new Error("Missing database url")
  }
  return neon(process.env.DATABASE_URL)
}
