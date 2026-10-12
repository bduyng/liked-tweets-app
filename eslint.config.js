//  @ts-check

import { tanstackConfig } from "@tanstack/eslint-config"

export default [
  {
    ignores: [".vercel/**", ".tanstack/**", ".examples/**", "raw/**"],
  },
  ...tanstackConfig,
]
