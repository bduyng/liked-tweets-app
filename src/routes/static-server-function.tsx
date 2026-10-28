import { createFileRoute } from "@tanstack/react-router"

import { getServerlessDriverData } from "../data/static-db"
import { StaticServerFunctionPage } from "@/routes/-static-server-function-page"

export const Route = createFileRoute("/static-server-function")({
  loader: async () => {
    const data = await getServerlessDriverData()
    return { data }
  },

  component: StaticServerFunctionPage,
})
