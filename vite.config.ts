import { defineConfig, lazyPlugins } from "vite-plus"
import { devtools } from "@tanstack/devtools-vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import viteReact from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { nitro } from "nitro/vite"

const config = defineConfig(({ command }) => ({
  staged: {
    "*": "vp check --fix",
  },
  lint: {
    ignorePatterns: [".vercel/**", ".tanstack/**", "raw/**"],
    jsPlugins: [
      "./lint/react-autofix.js",
      { name: "vite-plus", specifier: "vite-plus/oxlint-plugin" },
    ],
    rules: {
      "react-autofix/no-effect-in-component": "error",
      "react-autofix/no-timer-in-component": "error",
      "react-autofix/no-server-import-in-client": "error",
      "react-autofix/no-time-in-render": "error",
      "react-autofix/no-random-in-render": "error",
      "react-autofix/effect-event-for-listeners": "error",
      "react-autofix/legend-list-recycle-items": "error",
      "react-autofix/server-fn-validator": "error",
      "react-autofix/parallel-loader-awaits": "error",
      "vite-plus/prefer-vite-plus-imports": "error",
    },
    options: { typeAware: true, typeCheck: true },
  },
  // `bun fmt` reads this block, so it stays the single formatter config.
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
      "lint/react-autofix.js",
      "package-lock.json",
      "pnpm-lock.yaml",
      "yarn.lock",
      // Generated / data files: reformatting them only creates churn.
      "src/routeTree.gen.ts",
      "src/db/tweet-ids.json",
    ],
  },
  // `bun fmt --check` owns the format step; `vp check` covers lint + types.
  check: { fmt: false },
  // Vite resolves tsconfig `paths` natively, replacing vite-tsconfig-paths.
  resolve: {
    tsconfigPaths: true,
  },
  // react-tweet ships CSS modules that Node's ESM loader cannot import. Dev
  // only: in a build this leaves a runtime `require("react")` from its CJS deps
  // that Nitro cannot trace, so the deployed function fails to find React.
  ssr: command === "serve" ? { noExternal: ["react-tweet"] } : {},
  plugins: lazyPlugins(() => [
    devtools(),
    // The vercel preset only applies to builds; dev uses the default Nitro
    // server so it skips Vercel's env-runner and its OIDC warning.
    nitro(command === "build" ? { preset: "vercel" } : {}),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ]),
}))

export default config
