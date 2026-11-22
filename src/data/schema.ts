import { readFileSync } from "node:fs"
import { join } from "node:path"

/**
 * Reads schema.sql and splits it into individual statements.
 *
 * schema.sql is the single source of truth for the table shape; anything that
 * creates or alters the table must go through here. Two copies of the CREATE
 * TABLE previously existed and drifted apart, so the parser lives with the
 * schema rather than being re-implemented per script.
 */
export function readSchemaStatements(): string[] {
  const schema = readFileSync(
    join(process.cwd(), "src/data/schema.sql"),
    "utf8"
  )

  // Strip line comments before splitting: a comment may contain a
  // semicolon, which would otherwise cut a statement in half.
  const text = schema
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n")
  return splitStatements(text)
}

/**
 * Splits on semicolons, except inside `$$ ... $$` bodies (DO blocks), whose
 * own statements end in semicolons too.
 */
export function splitStatements(text: string): string[] {
  const statements: string[] = []
  let current = ""
  let inDollar = false
  for (let i = 0; i < text.length; i++) {
    if (text.startsWith("$$", i)) {
      inDollar = !inDollar
      current += "$$"
      i++
      continue
    }
    const char = text[i]
    if (char === ";" && !inDollar) {
      statements.push(current)
      current = ""
    } else {
      current += char
    }
  }
  statements.push(current)
  return statements
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0)
}
