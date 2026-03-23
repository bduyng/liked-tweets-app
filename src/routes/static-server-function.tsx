import { createFileRoute } from "@tanstack/react-router"
import { getServerlessDriverData } from "../data/static-db"

export const Route = createFileRoute("/static-server-function")({
  loader: async () => {
    const data = await getServerlessDriverData()
    return { data }
  },

  component: App,
})

function App() {
  const { data } = Route.useLoaderData()

  return (
    <div className="container p-8">
      <h1 className="text-2xl font-bold">Static Server Function</h1>
      <p className="mt-2 text-muted-foreground">
        Data loaded from a Neon serverless driver instance using a static server
        function.
      </p>

      <div className="mt-12">
        <h2 className="text-lg font-semibold text-primary">
          Postgres version:
        </h2>
        <p className="mt-2 rounded-md bg-muted p-4 font-mono">{data}</p>
      </div>
    </div>
  )
}
