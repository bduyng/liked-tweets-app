import { defineConfig } from "vite"
import { devtools } from "@tanstack/devtools-vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import viteReact from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { nitro } from "nitro/vite"

const config = defineConfig({
  // Vite resolves tsconfig `paths` natively, replacing vite-tsconfig-paths.
  resolve: {
    tsconfigPaths: true,
  },
  plugins: [
    devtools(),
    nitro({
      preset: "vercel",
    }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ],
})

export default config
