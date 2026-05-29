import { createFileRoute } from "@tanstack/react-router"

import { StaticServerFunctionPage } from "@/routes/static-server-function-page"
import { getServerlessDriverData } from "../data/static-db"

export const Route = createFileRoute("/static-server-function")({
  loader: async () => {
    const data = await getServerlessDriverData()
    return { data }
  },

  component: StaticServerFunctionPage,
})
