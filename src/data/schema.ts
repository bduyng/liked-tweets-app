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

  // Strip line comments before splitting. schema.sql has no function bodies or
  // dollar-quoted strings, but a comment may contain a semicolon, which would
  // otherwise cut a statement in half and produce a syntax error.
  return schema
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0)
}
