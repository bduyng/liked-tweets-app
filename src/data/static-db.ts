import { staticFunctionMiddleware } from "@tanstack/start-static-server-functions"
import { createServerFn } from "@tanstack/react-start"

import { neon } from "@neondatabase/serverless"

export const getServerlessDriverData = createServerFn({ method: "GET" })
  .middleware([staticFunctionMiddleware])
  .handler(async () => {
    if (process.env.DATABASE_URL == null) {
      console.warn("[Error]: Missing database url")
      throw new Error("Missing database url")
    }

    const sql = neon(process.env.DATABASE_URL)
    const response = await sql`SELECT version()`

    return response[0].version
  })
