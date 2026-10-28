import { defineConfig, lazyPlugins } from "vite-plus"
import { devtools } from "@tanstack/devtools-vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import viteReact from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { nitro } from "nitro/vite"

const config = defineConfig({
  lint: {
    ignorePatterns: [".vercel/**", ".tanstack/**", ".examples/**", "raw/**"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  },
  fmt: {
    endOfLine: "lf",
    semi: false,
    singleQuote: false,
    tabWidth: 2,
    trailingComma: "es5",
    printWidth: 80,
    sortPackageJson: false,
    sortTailwindcss: {
      stylesheet: "src/styles.css",
      functions: ["cn", "cva"],
    },
    ignorePatterns: [
      "package-lock.json",
      "pnpm-lock.yaml",
      "yarn.lock",
      // Generated / data files: reformatting them only creates churn.
      "src/routeTree.gen.ts",
      "src/db/tweet-ids.json",
    ],
  },
  // Vite resolves tsconfig `paths` natively, replacing vite-tsconfig-paths.
  resolve: {
    tsconfigPaths: true,
  },
  plugins: lazyPlugins(() => [
    devtools(),
    nitro({
      preset: "vercel",
    }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ]),
})

export default config
