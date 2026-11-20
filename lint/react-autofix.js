/**
 * react-autofix: oxlint/ESLint rules that report React + TanStack Start
 * mistakes and, where the fix is mechanical, rewrite the code.
 *
 * Zero dependencies on purpose: this file is copied into each project
 * (lint/react-autofix.js) and loaded through `lint.jsPlugins`, so it must
 * not import anything that the project might not resolve.
 *
 * Source of truth: ~/Developer/tools/react-autofix. Edit there, then run
 * its install script to update projects.
 */

import { readFileSync, existsSync } from "node:fs"
import { dirname, join } from "node:path"

// ---------------------------------------------------------------------------
// AST helpers
// ---------------------------------------------------------------------------

const range = (node) => node.range ?? [node.start, node.end]

function children(node) {
  const out = []
  for (const key of Object.keys(node)) {
    if (key === "parent") continue
    const value = node[key]
    if (Array.isArray(value)) {
      for (const item of value) if (item && typeof item.type === "string") out.push(item)
    } else if (value && typeof value.type === "string") {
      out.push(value)
    }
  }
  return out
}

function walk(node, visit) {
  if (visit(node) === false) return
  for (const child of children(node)) walk(child, visit)
}

const isFunction = (node) =>
  node?.type === "ArrowFunctionExpression" ||
  node?.type === "FunctionExpression" ||
  node?.type === "FunctionDeclaration"

/** `useX(...)` or `React.useX(...)`; returns "useX" or null. */
function hookName(call) {
  if (call?.type !== "CallExpression") return null
  const callee = call.callee
  if (callee.type === "Identifier") return callee.name
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier"
  ) {
    return callee.property.name
  }
  return null
}

/** `React` in `React.useX(...)`, or null for a bare `useX(...)`. */
const hookObject = (call) =>
  call.callee.type === "MemberExpression" && call.callee.object.type === "Identifier"
    ? call.callee.object.name
    : null

/** Name a function is bound to: `function Foo`, `const Foo = () =>`. */
function functionName(fn) {
  if (fn.id?.name) return fn.id.name
  const parent = fn.parent
  if (parent?.type === "VariableDeclarator" && parent.id.type === "Identifier") {
    return parent.id.name
  }
  // forwardRef(function X) / memo(() => ...) assigned to a const.
  if (parent?.type === "CallExpression") {
    const decl = parent.parent
    if (decl?.type === "VariableDeclarator" && decl.id.type === "Identifier") {
      return decl.id.name
    }
  }
  return null
}

const isComponentName = (name) => typeof name === "string" && /^[A-Z]/.test(name)

function indentOf(sourceText, node) {
  const start = range(node)[0]
  const lineStart = sourceText.lastIndexOf("\n", start - 1) + 1
  return sourceText.slice(lineStart, start).match(/^\s*/)[0]
}

function boundNames(pattern, out = new Set()) {
  if (!pattern) return out
  switch (pattern.type) {
    case "Identifier":
      out.add(pattern.name)
      break
    case "ArrayPattern":
      for (const el of pattern.elements) boundNames(el, out)
      break
    case "ObjectPattern":
      for (const prop of pattern.properties) {
        boundNames(prop.type === "RestElement" ? prop.argument : prop.value, out)
      }
      break
    case "RestElement":
      boundNames(pattern.argument, out)
      break
    case "AssignmentPattern":
      boundNames(pattern.left, out)
      break
  }
  return out
}

/** Identifiers used as values (not property keys / member properties). */
function referencedNames(node) {
  const names = new Set()
  walk(node, (n) => {
    if (n.type !== "Identifier") return
    const p = n.parent
    if (p?.type === "MemberExpression" && p.property === n && !p.computed) return
    if (p?.type === "Property" && p.key === n && !p.computed && !p.shorthand) return
    names.add(n.name)
  })
  return names
}

// ---------------------------------------------------------------------------
// React import helpers: reference a hook the way the file already does.
// ---------------------------------------------------------------------------

function reactImports(program) {
  let namespace = null
  let named = null
  for (const stmt of program.body) {
    if (stmt.type !== "ImportDeclaration" || stmt.source.value !== "react") continue
    if (stmt.importKind === "type") continue
    for (const spec of stmt.specifiers) {
      if (
        spec.type === "ImportNamespaceSpecifier" ||
        spec.type === "ImportDefaultSpecifier"
      ) {
        namespace = spec.local.name
      }
    }
    if (stmt.specifiers.some((s) => s.type === "ImportSpecifier")) named = stmt
  }
  return { namespace, named }
}

/**
 * Returns the text to call `hook` with, plus fixes that add an import when
 * needed. Mirrors the triggering call: `React.useEffect` gets
 * `React.useEffectEvent`, a bare `useEffect` gets a named import.
 */
function hookRef(context, fixer, hook, object) {
  if (object) return { text: `${object}.${hook}`, fixes: [] }
  const program = context.sourceCode.ast
  const { namespace, named } = reactImports(program)
  if (named) {
    const has = named.specifiers.some(
      (s) => s.type === "ImportSpecifier" && s.imported.name === hook
    )
    if (has) return { text: hook, fixes: [] }
    const last = named.specifiers[named.specifiers.length - 1]
    return { text: hook, fixes: [fixer.insertTextAfter(last, `, ${hook}`)] }
  }
  if (namespace) return { text: `${namespace}.${hook}`, fixes: [] }
  return {
    text: hook,
    fixes: [fixer.insertTextBefore(program.body[0], `import { ${hook} } from "react"\n`)],
  }
}

// ---------------------------------------------------------------------------
// React version (useEffectEvent is stable from 19.2)
// ---------------------------------------------------------------------------

const versionCache = new Map()

function reactVersionFor(filename) {
  let dir = dirname(filename)
  while (true) {
    if (versionCache.has(dir)) return versionCache.get(dir)
    const pkg = join(dir, "package.json")
    if (existsSync(pkg)) {
      let version = null
      try {
        const json = JSON.parse(readFileSync(pkg, "utf8"))
        const spec = json.dependencies?.react ?? json.devDependencies?.react
        const match = spec?.match(/(\d+)\.(\d+)/)
        if (match) version = [Number(match[1]), Number(match[2])]
      } catch {}
      if (version) {
        versionCache.set(dir, version)
        return version
      }
    }
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

const supportsEffectEvent = (filename) => {
  const v = reactVersionFor(filename)
  return !!v && (v[0] > 19 || (v[0] === 19 && v[1] >= 2))
}

// ---------------------------------------------------------------------------
// Rule: no-random-in-render
// ---------------------------------------------------------------------------

/** Deterministic 0..1 from a useId string; replaces Math.random(). */
const seeded = (idName, salt) =>
  `(Math.abs([...${idName}].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) | 0, ${salt})) % 997) / 997`

const noRandomInRender = {
  meta: {
    type: "problem",
    fixable: "code",
    docs: {
      description:
        "Math.random() during render gives the server and the client different values, so SSR hydration mismatches. Derive the value from useId().",
    },
  },
  create(context) {
    const reported = new Set()
    return {
      CallExpression(node) {
        const callee = node.callee
        if (
          callee.type !== "MemberExpression" ||
          callee.object.name !== "Math" ||
          callee.property.name !== "random"
        ) {
          return
        }

        // Walk up to the component, noting nested functions on the way.
        const nested = []
        let component = null
        for (let p = node.parent; p; p = p.parent) {
          if (isFunction(p)) {
            if (isComponentName(functionName(p))) {
              component = p
              break
            }
            nested.push(p)
          }
        }
        if (!component) return

        if (nested.length === 0) {
          context.report({
            node,
            message:
              "Math.random() runs during render, so the server HTML and the client's first render get different values (hydration mismatch). " +
              "Fix: derive the value from `const id = React.useId()` (hash its characters to a number), " +
              "or use a fixed value (a skeleton does not need a random width).",
          })
          return
        }
        // Only a useState/useMemo initialiser runs during render; any other
        // nested function (handler, effect) runs on the client only.
        if (nested.length !== 1) return
        const hookCall = nested[0].parent
        const hook = hookName(hookCall)
        if (
          hookCall?.type !== "CallExpression" ||
          hookCall.arguments[0] !== nested[0] ||
          (hook !== "useState" && hook !== "useMemo")
        ) {
          return
        }
        if (reported.has(hookCall)) return
        reported.add(hookCall)

        const message =
          `Math.random() inside this ${hook} initialiser runs during render, so server and client get different values (hydration mismatch). ` +
          (hook === "useState"
            ? "Fix: if the value never changes, drop the setter and run `vp lint --fix` (it rewrites to useMemo over React.useId()); if it must change later, start from a fixed value and set a random one in the event handler that changes it."
            : "Fix: run `vp lint --fix` (it derives the value from React.useId()).")
        const declarator = hookCall.parent
        const statement = declarator?.parent
        const fixable =
          declarator?.type === "VariableDeclarator" &&
          declarator.init === hookCall &&
          statement?.type === "VariableDeclaration" &&
          statement.declarations.length === 1 &&
          statement.parent === component.body &&
          (hook === "useMemo" ||
            (declarator.id.type === "ArrayPattern" &&
              declarator.id.elements.length === 1 &&
              declarator.id.elements[0]?.type === "Identifier"))

        if (!fixable) {
          context.report({ node: hookCall, message })
          return
        }

        context.report({
          node: hookCall,
          message,
          fix(fixer) {
            const src = context.sourceCode.getText()
            const valueName =
              hook === "useState"
                ? declarator.id.elements[0].name
                : declarator.id.type === "Identifier"
                  ? declarator.id.name
                  : null
            const idName = `${valueName ?? "value"}Seed`
            const fn = hookCall.arguments[0]

            // Rewrite each Math.random() inside the initialiser.
            const [fnStart, fnEnd] = range(fn)
            const randoms = []
            walk(fn, (n) => {
              if (
                n.type === "CallExpression" &&
                n.callee.type === "MemberExpression" &&
                n.callee.object.name === "Math" &&
                n.callee.property.name === "random"
              ) {
                randoms.push(range(n))
              }
            })
            let fnText = ""
            let cursor = fnStart
            randoms.forEach(([s, e], i) => {
              fnText += src.slice(cursor, s) + seeded(idName, i)
              cursor = e
            })
            fnText += src.slice(cursor, fnEnd)

            const member = hookObject(hookCall)
            const useId = hookRef(context, fixer, "useId", member)
            const useMemo = hookRef(context, fixer, "useMemo", member)
            const indent = indentOf(src, statement)
            const kind = statement.kind
            const target =
              hook === "useState" ? valueName : src.slice(...range(declarator.id))
            const depsNode = hook === "useMemo" ? hookCall.arguments[1] : null
            const deps =
              depsNode?.type === "ArrayExpression" && depsNode.elements.length > 0
                ? `[${depsNode.elements.map((e) => src.slice(...range(e))).join(", ")}, ${idName}]`
                : `[${idName}]`

            const replacement =
              `${kind} ${idName} = ${useId.text}()\n` +
              `${indent}${kind} ${target} = ${useMemo.text}(${fnText}, ${deps})`
            const importFixes = [...useId.fixes, ...useMemo.fixes].filter(
              (f, i, all) => all.findIndex((g) => g.text === f.text) === i
            )
            return [...importFixes, fixer.replaceText(statement, replacement)]
          },
        })
      },
    }
  },
}

// ---------------------------------------------------------------------------
// Rule: effect-event-for-listeners
// ---------------------------------------------------------------------------

const EFFECT_HOOKS = new Set(["useEffect", "useLayoutEffect", "useInsertionEffect"])

const effectEventForListeners = {
  meta: {
    type: "suggestion",
    fixable: "code",
    docs: {
      description:
        "A dependency that an effect only calls from a nested callback (event listener, timer) re-subscribes the effect every time it changes. Read it through useEffectEvent instead.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!EFFECT_HOOKS.has(hookName(node))) return
        const [effect, deps] = node.arguments
        if (!isFunction(effect) || deps?.type !== "ArrayExpression") return

        for (const dep of deps.elements) {
          if (dep?.type !== "Identifier") continue
          const calls = []
          let onlyLaterCalls = true
          walk(effect.body, (n) => {
            if (n.type !== "Identifier" || n.name !== dep.name) return
            const p = n.parent
            if (p?.type === "MemberExpression" && p.property === n && !p.computed) return
            if (p?.type === "Property" && p.key === n && !p.computed && !p.shorthand) return
            const isCall = p?.type === "CallExpression" && p.callee === n
            // Must sit inside a function nested in the effect body.
            let nestedFn = false
            for (let a = p; a && a !== effect; a = a.parent) {
              if (isFunction(a)) {
                nestedFn = true
                break
              }
            }
            if (isCall && nestedFn) calls.push(n)
            else onlyLaterCalls = false
          })
          if (!onlyLaterCalls || calls.length === 0) continue

          const canFix = supportsEffectEvent(context.filename)
          const message =
            `\`${dep.name}\` is only called from a callback inside this effect (a listener or timer), yet it is a dependency, so the effect tears down and re-subscribes every time \`${dep.name}\` changes identity. ` +
            (canFix
              ? `Fix: run \`vp lint --fix\` (it adds \`const ${dep.name}Event = useEffectEvent(${dep.name})\`, calls that inside the callback, and drops \`${dep.name}\` from the dependencies).`
              : `Fix: React here is older than 19.2, so useEffectEvent is unavailable. Keep the latest function in a ref (\`const ${dep.name}Ref = useRef(${dep.name}); ${dep.name}Ref.current = ${dep.name}\`), call \`${dep.name}Ref.current()\` in the callback, and drop \`${dep.name}\` from the dependencies.`)
          const statement = node.parent
          if (statement?.type !== "ExpressionStatement" || !canFix) {
            context.report({ node: dep, message })
            continue
          }

          context.report({
            node: dep,
            message,
            fix(fixer) {
              const src = context.sourceCode.getText()
              const eventName = `${dep.name}Event`
              const ref = hookRef(context, fixer, "useEffectEvent", hookObject(node))
              const indent = indentOf(src, statement)
              const rest = deps.elements.filter((e) => e !== dep)
              return [
                ...ref.fixes,
                fixer.insertTextBefore(
                  statement,
                  `const ${eventName} = ${ref.text}(${dep.name})\n${indent}`
                ),
                ...calls.map((id) => fixer.replaceText(id, eventName)),
                fixer.replaceText(
                  deps,
                  `[${rest.map((e) => src.slice(...range(e))).join(", ")}]`
                ),
              ]
            },
          })
          // One dependency per pass; --fix re-runs until stable.
          return
        }
      },
    }
  },
}

// ---------------------------------------------------------------------------
// Rule: legend-list-recycle-items
//
// Recycling reuses a row component for a different item. That is faster, and
// safe when rows hold no local state (or keep it in useRecyclingState /
// useRecyclingEffect, which reset per item). The rule reads the components
// renderItem renders, including ones imported from project files, and picks
// the value; it only asks a human when a row comes from a package.
// ---------------------------------------------------------------------------

const STATEFUL_HOOK = /\buse(?:State|Reducer|Ref|Effect|LayoutEffect|SyncExternalStore)\b/
const STATEFUL_HOOK_NAMES = /\buse(?:State|Reducer|Ref|Effect|LayoutEffect|SyncExternalStore)\b/g
const RECYCLING_HOOK = /\buseRecycling(?:State|Effect)\b/
const SOURCE_EXTENSIONS = [".tsx", ".ts", ".jsx", ".js", "/index.tsx", "/index.ts", "/index.jsx", "/index.js"]

const tsconfigCache = new Map()

function tsconfigPathsFor(filename) {
  let dir = dirname(filename)
  while (true) {
    if (tsconfigCache.has(dir)) return tsconfigCache.get(dir)
    const file = join(dir, "tsconfig.json")
    if (existsSync(file)) {
      let result = { baseDir: dir, paths: {} }
      try {
        const text = readFileSync(file, "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/(^|[^:"])\/\/.*$/gm, "$1")
          .replace(/,(\s*[}\]])/g, "$1")
        const options = JSON.parse(text).compilerOptions ?? {}
        result = { baseDir: join(dir, options.baseUrl ?? "."), paths: options.paths ?? {} }
      } catch {}
      tsconfigCache.set(dir, result)
      return result
    }
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

function withExtension(base) {
  if (existsSync(base) && /\.[jt]sx?$/.test(base)) return base
  for (const ext of SOURCE_EXTENSIONS) if (existsSync(base + ext)) return base + ext
  return null
}

/** Project file an import points at, or null for a package. */
function resolveImport(filename, source) {
  if (source.startsWith(".")) return withExtension(join(dirname(filename), source))
  const tsconfig = tsconfigPathsFor(filename)
  if (!tsconfig) return null
  for (const [pattern, targets] of Object.entries(tsconfig.paths)) {
    const prefix = pattern.replace(/\*$/, "")
    if (pattern.endsWith("*") ? !source.startsWith(prefix) : source !== pattern) continue
    for (const target of targets) {
      const mapped = target.replace(/\*$/, source.slice(prefix.length))
      const found = withExtension(join(tsconfig.baseDir, mapped))
      if (found) return found
    }
  }
  return null
}

/** A component or function defined at the top level of this file. */
function localFunction(program, name) {
  for (const stmt of program.body) {
    const decl = stmt.type === "ExportNamedDeclaration" ? stmt.declaration : stmt
    if (decl?.type === "FunctionDeclaration" && decl.id?.name === name) return decl
    if (decl?.type !== "VariableDeclaration") continue
    for (const d of decl.declarations) {
      if (d.id.type !== "Identifier" || d.id.name !== name) continue
      let init = d.init
      // memo(...), forwardRef(...), useCallback(...)
      while (init?.type === "CallExpression" && init.arguments.length > 0) init = init.arguments[0]
      if (isFunction(init)) return init
    }
  }
  return null
}

function renderedComponents(fn) {
  const names = new Set()
  walk(fn, (n) => {
    if (n.type !== "JSXOpeningElement") return
    if (n.name.type === "JSXIdentifier" && /^[A-Z]/.test(n.name.name)) names.add(n.name.name)
    if (n.name.type === "JSXMemberExpression") names.add(jsxNameText(n.name))
  })
  return names
}

/** `<Foo.Bar>` -> "Foo.Bar" */
const jsxNameText = (n) =>
  n.type === "JSXMemberExpression" ? `${jsxNameText(n.object)}.${n.property.name}` : n.name

/**
 * What recycling would do to rows rendered by `fn`:
 *   { kind: "stateful", where }  local state would leak between items
 *   { kind: "pure" }             safe to recycle
 *   { kind: "unknown", where }   a row comes from a package; can't read it
 */
function rowVerdict(context, fn, seen = new Set(), depth = 0) {
  const program = context.sourceCode.ast
  const src = context.sourceCode.getText()
  const text = src.slice(...range(fn))
  if (depth > 0 && !RECYCLING_HOOK.test(text) && STATEFUL_HOOK.test(text)) {
    return { kind: "stateful", where: `${functionName(fn) ?? "the row"} calls ${hooksIn(text)}` }
  }
  let unknown = null
  for (const name of renderedComponents(fn)) {
    if (seen.has(name)) continue
    seen.add(name)
    let verdict
    const local = !name.includes(".") && localFunction(program, name)
    if (local) {
      verdict = depth < 3 ? rowVerdict(context, local, seen, depth + 1) : { kind: "pure" }
    } else {
      verdict = importedVerdict(context, name)
    }
    if (verdict.kind === "stateful") return verdict
    if (verdict.kind === "unknown") unknown ??= verdict
  }
  return unknown ?? { kind: "pure" }
}

const hooksIn = (text) => [...new Set(text.match(STATEFUL_HOOK_NAMES))].join("/")

function importedVerdict(context, name) {
  const root = name.split(".")[0]
  for (const stmt of context.sourceCode.ast.body) {
    if (stmt.type !== "ImportDeclaration") continue
    if (!stmt.specifiers.some((s) => s.local.name === root)) continue
    const source = stmt.source.value
    const file = resolveImport(context.filename, source)
    if (!file) return { kind: "unknown", where: `<${name}> from the package "${source}"` }
    let text = ""
    try {
      text = readFileSync(file, "utf8")
    } catch {
      return { kind: "unknown", where: `<${name}> from "${source}"` }
    }
    if (RECYCLING_HOOK.test(text)) return { kind: "pure" }
    if (STATEFUL_HOOK.test(text)) {
      return { kind: "stateful", where: `<${name}> (${source}) calls ${hooksIn(text)}` }
    }
    return { kind: "pure" }
  }
  return { kind: "unknown", where: `<${name}>, which is not defined or imported in this file` }
}

function renderItemFunction(context, node) {
  const attr = node.attributes.find((a) => a.name?.name === "renderItem")
  const expr = attr?.value?.type === "JSXExpressionContainer" ? attr.value.expression : null
  if (isFunction(expr)) return expr
  if (expr?.type === "Identifier") return localFunction(context.sourceCode.ast, expr.name)
  return null
}

function recycleValue(attr) {
  if (!attr) return undefined
  if (attr.value === null) return true
  const expr = attr.value?.type === "JSXExpressionContainer" ? attr.value.expression : null
  return expr?.type === "Literal" && typeof expr.value === "boolean" ? expr.value : "dynamic"
}

const legendListRecycleItems = {
  meta: {
    type: "problem",
    fixable: "code",
    docs: {
      description:
        "Chooses recycleItems for <LegendList> from what its rows do: true (faster) for stateless rows, false when rows keep local state.",
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        const name =
          node.name.type === "JSXIdentifier"
            ? node.name.name
            : node.name.type === "JSXMemberExpression"
              ? node.name.property.name
              : null
        if (name !== "LegendList") return
        if (node.attributes.some((a) => a.type === "JSXSpreadAttribute")) return

        const attr = node.attributes.find((a) => a.name?.name === "recycleItems")
        const value = recycleValue(attr)
        if (value === "dynamic") return

        const fn = renderItemFunction(context, node)
        const verdict = fn
          ? rowVerdict(context, fn)
          : { kind: "unknown", where: "renderItem, which is not a function defined in this file" }
        const set = (bool) => (fixer) =>
          attr
            ? fixer.replaceText(attr, `recycleItems={${bool}}`)
            : fixer.insertTextAfter(node.name, ` recycleItems={${bool}}`)

        if (verdict.kind === "stateful" && value !== false) {
          context.report({
            node: attr ?? node,
            message:
              `${value === true ? "recycleItems is on, but" : "recycleItems is unset and"} the rows keep local state: ${verdict.where}. ` +
              "With recycling, a row component is reused for another item and keeps the previous item's state. " +
              "Fix: set recycleItems={false} (vp lint --fix does this). " +
              'For the faster option, move that state into useRecyclingState / useRecyclingEffect from "@legendapp/list" (they reset per item); then this rule accepts recycleItems={true}.',
            fix: set(false),
          })
          return
        }
        if (verdict.kind === "pure" && value === undefined) {
          context.report({
            node,
            message:
              "recycleItems is unset and the rows hold no local state, so recycling is safe and faster. " +
              "Fix: set recycleItems={true} (vp lint --fix does this).",
            fix: set(true),
          })
          return
        }
        if (verdict.kind === "unknown" && value === undefined) {
          context.report({
            node,
            message:
              `recycleItems is unset and this rule cannot read ${verdict.where}. ` +
              "Fix: open that component. If it, or anything it renders, calls useState/useReducer/useRef/useEffect, set recycleItems={false}; " +
              "if it only renders its props, set recycleItems={true}.",
          })
        }
      },
    }
  },
}

// ---------------------------------------------------------------------------
// Rule: server-fn-validator (report only: a schema cannot be guessed, so the
// message spells out exactly what to write)
// ---------------------------------------------------------------------------

function chainOf(call) {
  // createServerFn(...).a(...).b(...) -> [{ name, call }], innermost first
  const links = []
  let current = call
  while (current?.type === "CallExpression") {
    const callee = current.callee
    if (callee.type === "MemberExpression" && callee.property.type === "Identifier") {
      links.unshift({ name: callee.property.name, call: current })
      current = callee.object
    } else {
      if (callee.type === "Identifier") links.unshift({ name: callee.name, call: current })
      break
    }
  }
  return links
}

const isIdentityFn = (fn) =>
  isFunction(fn) &&
  fn.params.length === 1 &&
  fn.params[0].type === "Identifier" &&
  ((fn.body.type === "Identifier" && fn.body.name === fn.params[0].name) ||
    (fn.body.type === "TSAsExpression" &&
      fn.body.expression.type === "Identifier" &&
      fn.body.expression.name === fn.params[0].name))

/** `export const fetchThing = createServerFn(...)` -> "fetchThing". */
function boundName(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (p.type === "VariableDeclarator" && p.id.type === "Identifier") return p.id.name
    if (p.type === "Program") break
  }
  return null
}

const capitalise = (s) => s.charAt(0).toUpperCase() + s.slice(1)

/** Fields the handler reads from `data`, and calls it hands `data` to. */
function dataUsage(context, handler) {
  const src = context.sourceCode.getText()
  const param = handler.params[0]
  const fields = new Set()
  const passedTo = new Set()
  let dataName = null
  if (param?.type === "ObjectPattern") {
    const prop = param.properties.find((p) => p.key?.name === "data")
    if (!prop) return null
    if (prop.value.type === "ObjectPattern") {
      for (const p of prop.value.properties) if (p.key?.name) fields.add(p.key.name)
    } else if (prop.value.type === "Identifier") {
      dataName = prop.value.name
    }
  } else if (param?.type === "Identifier") {
    let reads = false
    walk(handler.body, (n) => {
      if (
        n.type === "MemberExpression" &&
        n.object.type === "Identifier" &&
        n.object.name === param.name &&
        n.property.name === "data"
      ) {
        reads = true
        const outer = n.parent
        if (outer?.type === "MemberExpression" && outer.object === n && !outer.computed) {
          fields.add(outer.property.name)
        }
        if (outer?.type === "CallExpression" && outer.arguments.includes(n)) {
          passedTo.add(src.slice(...range(outer.callee)))
        }
      }
    })
    if (!reads) return null
  } else {
    return null
  }
  if (dataName) {
    walk(handler.body, (n) => {
      if (n.type !== "Identifier" || n.name !== dataName) return
      const p = n.parent
      if (p?.type === "MemberExpression" && p.object === n && !p.computed) fields.add(p.property.name)
      if (p?.type === "CallExpression" && p.arguments.includes(n)) {
        passedTo.add(src.slice(...range(p.callee)))
      }
    })
  }
  return { fields: [...fields], passedTo: [...passedTo] }
}

const serverFnValidator = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Server-function input comes from the network. Parse it with .validator(parse) where parse(input: unknown) checks each field.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const callee = node.callee
        if (callee.type !== "MemberExpression" || callee.property.name !== "handler") return
        const links = chainOf(node)
        if (links[0]?.name !== "createServerFn") return
        const fnName = boundName(node) ?? "this server function"
        const parser = `parse${capitalise(boundName(node) ?? "server")}Input`

        const validator = links.find((l) => l.name === "validator" || l.name === "inputValidator")
        if (validator) {
          const arg = validator.call.arguments[0]
          if (!isIdentityFn(arg)) return
          const annotation = arg.params[0].typeAnnotation
          const typeText = annotation
            ? context.sourceCode.getText().slice(...range(annotation.typeAnnotation))
            : "its input type"
          context.report({
            node: arg,
            message:
              `The validator of \`${fnName}\` only casts to \`${typeText}\` and checks nothing, so any JSON a client sends reaches the handler. ` +
              `Fix: replace it with a named function \`${parser}(input: unknown): ${typeText}\` that reads each field from \`input\`, ` +
              "checks its type and allowed values (typeof, a list of allowed strings, Number.isInteger, Date.parse for timestamps), " +
              "returns a safe default for anything invalid, and copies only known fields. Pass it as `.validator(" +
              parser +
              ")`. Do not cast, and do not disable this rule.",
          })
          return
        }

        const handler = node.arguments[0]
        if (!isFunction(handler)) return
        const usage = dataUsage(context, handler)
        if (!usage) return
        const reads = usage.fields.length > 0 ? `the fields it reads (${usage.fields.join(", ")})` : "each field the handler needs"
        const passed =
          usage.passedTo.length > 0
            ? ` \`data\` is passed to ${usage.passedTo.map((c) => `\`${c}\``).join(", ")}: return exactly that parameter type, and leave out fields the client must not control (ids of other users, server-only options, uncapped limits).`
            : ""
        context.report({
          node: callee.property,
          message:
            `\`${fnName}\` reads \`data\` with no validator, so it trusts whatever JSON the client sends. ` +
            `Fix: add \`.validator(${parser})\` before \`.handler(...)\`, and write \`function ${parser}(input: unknown)\` that checks ${reads} ` +
            "with typeof / allowed-value checks, returns safe defaults for invalid values, and drops unknown keys." +
            passed +
            " Do not use `(d: T) => d` or `as`, and do not disable this rule.",
        })
      },
    }
  },
}

// ---------------------------------------------------------------------------
// Rule: parallel-loader-awaits
// ---------------------------------------------------------------------------

function awaitedDecl(stmt) {
  if (stmt?.type !== "VariableDeclaration" || stmt.declarations.length !== 1) return null
  const d = stmt.declarations[0]
  if (d.init?.type !== "AwaitExpression") return null
  if (d.id.typeAnnotation) return null
  return d
}

/** `Promise.all([a, b])` destructured as `[x, y]` can be flattened. */
function flatParts(src, d) {
  const arg = d.init.argument
  const isAll =
    arg.type === "CallExpression" &&
    arg.callee.type === "MemberExpression" &&
    arg.callee.object.name === "Promise" &&
    arg.callee.property.name === "all" &&
    arg.arguments[0]?.type === "ArrayExpression" &&
    d.id.type === "ArrayPattern" &&
    d.id.elements.length === arg.arguments[0].elements.length &&
    d.id.elements.every(Boolean)
  if (isAll) {
    return arg.arguments[0].elements.map((e, i) => ({
      pattern: src.slice(...range(d.id.elements[i])),
      expr: src.slice(...range(e)),
    }))
  }
  return [{ pattern: src.slice(...range(d.id)), expr: src.slice(...range(arg)) }]
}

const parallelLoaderAwaits = {
  meta: {
    type: "suggestion",
    fixable: "code",
    docs: {
      description:
        "Independent awaits in a route loader run one after another. Start them together with Promise.all.",
    },
  },
  create(context) {
    function check(fn) {
      if (!fn.async || fn.body.type !== "BlockStatement") return
      const src = context.sourceCode.getText()
      const body = fn.body.body
      let i = 0
      while (i < body.length) {
        if (!awaitedDecl(body[i])) {
          i++
          continue
        }
        const run = [body[i]]
        const bound = boundNames(awaitedDecl(body[i]).id)
        let j = i + 1
        while (j < body.length && awaitedDecl(body[j])) {
          const d = awaitedDecl(body[j])
          const uses = referencedNames(d.init.argument)
          if ([...uses].some((n) => bound.has(n))) break
          run.push(body[j])
          boundNames(d.id, bound)
          j++
        }
        if (run.length >= 2) report(run, src)
        i = j
      }
    }

    function report(run, src) {
      const first = run[0]
      const last = run[run.length - 1]
      const between = src.slice(range(first)[0], range(last)[1])
      const kinds = new Set(run.map((s) => s.kind))
      const fixable = kinds.size === 1 && !/\/\/|\/\*/.test(between)
      context.report({
        node: first,
        message:
          `These ${run.length} awaits in the loader do not use each other's results, but each one waits for the previous, so the route loads as slowly as their sum. ` +
          (fixable
            ? "Fix: run `vp lint --fix` (it merges them into one `await Promise.all([...])`)."
            : "Fix: move any comments between them above the first await and use one `const` for all, then run `vp lint --fix`; or write `const [a, b] = await Promise.all([getA(), getB()])` by hand."),
        fix: fixable
          ? (fixer) => {
              const parts = run.flatMap((s) => flatParts(src, s.declarations[0]))
              const indent = indentOf(src, first)
              const inner = `${indent}  `
              const text =
                `${first.kind} [${parts.map((p) => p.pattern).join(", ")}] = await Promise.all([\n` +
                parts.map((p) => `${inner}${p.expr.replace(/\n/g, "\n  ")},`).join("\n") +
                `\n${indent}])`
              return fixer.replaceTextRange([range(first)[0], range(last)[1]], text)
            }
          : undefined,
      })
    }

    return {
      Property(node) {
        if (node.key?.name !== "loader" || !isFunction(node.value)) return
        check(node.value)
      },
    }
  },
}

// ---------------------------------------------------------------------------
// Shared helpers for the report-only component rules below
// ---------------------------------------------------------------------------

/** Vendored shadcn (components/ui/) and test files are not ours to police. */
const isExemptFile = (filename) =>
  /[\\/]components[\\/]ui[\\/]/.test(filename) ||
  /\.(test|spec)\.[cm]?[jt]sx?$/.test(filename) ||
  /[\\/]__tests__[\\/]/.test(filename)

/** Route options whose function value is a component. */
const COMPONENT_KEYS = new Set([
  "component",
  "pendingComponent",
  "errorComponent",
  "notFoundComponent",
  "shellComponent",
])

/**
 * Name a function is bound to, looking through wrapper calls:
 * `const Foo = memo(forwardRef((props, ref) => ...))` -> "Foo".
 */
function ownerName(fn) {
  if (fn.id?.name) return fn.id.name
  let child = fn
  let p = fn.parent
  while (p?.type === "CallExpression" && p.arguments.includes(child)) {
    child = p
    p = p.parent
  }
  if (p?.type === "VariableDeclarator" && p.id.type === "Identifier") return p.id.name
  if (p?.type === "AssignmentExpression" && p.left.type === "Identifier") return p.left.name
  if (p?.type === "Property" && !p.computed && COMPONENT_KEYS.has(p.key?.name)) return "Component"
  return null
}

/** "component", "hook" or null. */
function functionKind(fn) {
  const name = ownerName(fn)
  if (typeof name !== "string") return null
  if (/^use(?:[A-Z0-9]|$)/.test(name)) return "hook"
  if (isComponentName(name)) return "component"
  return null
}

function nearestFunction(node) {
  for (let p = node.parent; p; p = p.parent) if (isFunction(p)) return p
  return null
}

/** Closest enclosing component or hook: { fn, kind } or null. */
function owningComponentOrHook(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (!isFunction(p)) continue
    const kind = functionKind(p)
    if (kind) return { fn: p, kind }
  }
  return null
}

const displayName = (fn) => {
  const name = ownerName(fn)
  return name && name !== "Component" ? `\`${name}\`` : "this route component"
}

/** `foo()` / `window.foo()` / `globalThis.foo()` -> "foo". */
function globalCallName(call) {
  const callee = call.callee
  if (callee.type === "Identifier") return callee.name
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.object.type === "Identifier" &&
    (callee.object.name === "window" || callee.object.name === "globalThis" || callee.object.name === "self")
  ) {
    return callee.property.name
  }
  return null
}

// ---------------------------------------------------------------------------
// Rule: no-effect-in-component (report only)
// ---------------------------------------------------------------------------

const COMPONENT_EFFECTS = new Set(["useEffect", "useLayoutEffect"])

const noEffectInComponent = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "useEffect/useLayoutEffect directly in a component. Derive during render, use the event handler, the loader or a key; wrap real external-system syncing in a named hook in src/hooks.",
    },
  },
  create(context) {
    if (isExemptFile(context.filename)) return {}
    return {
      CallExpression(node) {
        const name = hookName(node)
        if (!COMPONENT_EFFECTS.has(name)) return
        if (node.callee.type === "MemberExpression" && node.callee.object.name !== "React") return
        const fn = nearestFunction(node)
        if (!fn || functionKind(fn) !== "component") return

        const src = context.sourceCode.getText()
        const deps = node.arguments[1]
        const when =
          deps?.type === "ArrayExpression"
            ? deps.elements.length === 0
              ? "with no dependencies (runs once after mount)"
              : `with dependencies [${deps.elements.map((e) => (e ? src.slice(...range(e)) : "")).join(", ")}]`
            : "with no dependency array (runs after every render)"
        context.report({
          node: node.callee,
          message:
            `\`${name}\` ${when} inside component ${displayName(fn)}. ` +
            "An effect in a component runs after paint and on the client only, so state synced there renders twice, flickers and races; it is almost never the right tool. " +
            "Fix, in this order: (1) if it computes a value from props or state, derive it during render (useMemo if expensive) and delete the effect and its state; " +
            "(2) if it reacts to something the user did, do it in that event handler; " +
            "(3) if it loads data, load it in the route `loader` or a query; " +
            "(4) if it resets state when a prop changes, render the component with `key={thatProp}`; " +
            "(5) only if it really synchronises with an external system (subscription, DOM/browser API, storage, timer), " +
            "move it into a named hook in `src/hooks/use-<what-it-syncs>.ts` (e.g. `useMediaQuery`, `useScrollRestore`) and call that hook here.",
        })
      },
    }
  },
}

// ---------------------------------------------------------------------------
// Rule: no-timer-in-component (report only)
// ---------------------------------------------------------------------------

const TIMERS = new Set([
  "setTimeout",
  "setInterval",
  "requestAnimationFrame",
  "requestIdleCallback",
  "queueMicrotask",
])

const noTimerInComponent = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Timers (setTimeout, requestAnimationFrame, ...) inside a component usually hide an ordering problem. Fix the cause, or use a named hook from src/hooks when the delay is the feature.",
    },
  },
  create(context) {
    if (isExemptFile(context.filename)) return {}
    return {
      CallExpression(node) {
        const name = globalCallName(node)
        if (!TIMERS.has(name)) return
        const owner = owningComponentOrHook(node)
        if (owner?.kind !== "component") return
        context.report({
          node: node.callee,
          message:
            `\`${name}\` inside component ${displayName(owner.fn)}. ` +
            "A timer in a component usually hides an ordering problem (state not ready yet, layout not measured, data not loaded) and makes the result depend on timing, so it breaks on slower devices. " +
            "Fix: remove the delay and fix the cause: derive the value during render, await the promise that makes the state ready, or run the code in the callback that signals readiness (onLoad, a ref callback, the list's own event). " +
            "If the delay is the feature (debounce, polling, measuring after paint), call a named hook from src/hooks instead, e.g. `useDebouncedValue(value, ms)`, `useInterval(fn, ms)` or `useAfterPaint(fn)`, " +
            "writing it in `src/hooks/use-<name>.ts` if it does not exist yet.",
        })
      },
    }
  },
}

// ---------------------------------------------------------------------------
// Rule: no-server-import-in-client (report only)
//
// Start's compiler strips createServerFn(...).handler(fn), createServerOnlyFn(fn),
// createIsomorphicFn().server(fn) and createMiddleware().server(fn) from the
// client bundle, so a `.server` import used only inside those is safe.
// Everything else, route loaders included, also runs in the browser.
// ---------------------------------------------------------------------------

const SERVER_MODULE = /\.server(?:\.[cm]?[jt]sx?)?$/

function isServerOnlyFile(filename) {
  const base = filename.split(/[\\/]/).pop()
  return (
    /\.server\./.test(base) ||
    /\.functions\./.test(base) ||
    /^server\.[cm]?[jt]sx?$/.test(base) ||
    /[\\/]routes[\\/]api[\\/]/.test(filename)
  )
}

/** Is `fn` a callback the Start compiler removes from the client bundle? */
function isServerOnlyCallback(fn) {
  const call = fn.parent
  if (call?.type !== "CallExpression" || !call.arguments.includes(fn)) return false
  const callee = call.callee
  if (callee.type === "Identifier") return callee.name === "createServerOnlyFn"
  if (callee.type !== "MemberExpression" || callee.computed) return false
  const root = chainOf(call)[0]?.name
  const method = callee.property.name
  if (method === "handler") return root === "createServerFn"
  if (method === "server") return root === "createIsomorphicFn" || root === "createMiddleware"
  return false
}

const TYPE_CONTEXT = new Set([
  "TSTypeAnnotation",
  "TSTypeReference",
  "TSTypeQuery",
  "TSTypeAliasDeclaration",
  "TSInterfaceDeclaration",
  "TSTypeParameterInstantiation",
])

/** Where a reference runs: null when server-only, else a short description. */
function clientUse(id) {
  let where = null
  for (let p = id.parent; p; p = p.parent) {
    if (TYPE_CONTEXT.has(p.type)) return null
    if (isFunction(p) && isServerOnlyCallback(p)) return null
    if (!where && p.type === "Property" && !p.computed && p.key?.name === "loader") {
      where = "a route `loader` (loaders also run in the browser on client navigation)"
    }
  }
  return where ?? "code that is bundled for the browser"
}

const noServerImportInClient = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A `.server` module imported into a file bundled for the client. Use it only inside createServerFn handlers, ideally in a *.functions.ts file.",
    },
  },
  create(context) {
    const filename = context.filename
    if (isExemptFile(filename) || isServerOnlyFile(filename)) return {}

    const fix =
      "Fix: move the call into a `createServerFn(...).handler(...)` in a `*.functions.ts` file (e.g. `src/lib/<module>.functions.ts`, which may import the `.server` module) and call that server function from here instead. " +
      "For types only, use `import type`."

    function checkImport(node) {
      if (node.importKind === "type" || node.exportKind === "type") return
      const source = node.source?.value
      if (typeof source !== "string" || !SERVER_MODULE.test(source)) return

      if (node.type !== "ImportDeclaration") {
        context.report({
          node,
          message: `This file re-exports "${source}", which pulls server-only code into the client bundle (and can leak secrets or crash on Node-only APIs). ${fix}`,
        })
        return
      }
      const specs = node.specifiers.filter((s) => s.importKind !== "type")
      if (node.specifiers.length > 0 && specs.length === 0) return
      if (specs.length === 0) {
        context.report({
          node,
          message: `This side-effect import of "${source}" runs a server-only module in the client bundle (and can leak secrets or crash on Node-only APIs). ${fix}`,
        })
        return
      }

      const locals = new Map(specs.map((s) => [s.local.name, s]))
      const leaks = new Map()
      walk(context.sourceCode.ast, (n) => {
        if (n === node) return false
        if (n.type !== "Identifier" && n.type !== "JSXIdentifier") return
        if (!locals.has(n.name)) return
        const p = n.parent
        if (p?.type === "MemberExpression" && p.property === n && !p.computed) return
        if (p?.type === "Property" && p.key === n && !p.computed && !p.shorthand) return
        if (p?.type === "JSXAttribute" || p?.type === "JSXMemberExpression" && p.property === n) return
        const where = clientUse(n)
        if (where && !leaks.has(n.name)) leaks.set(n.name, { where, line: n.loc?.start.line })
      })
      if (leaks.size === 0) return
      const list = [...leaks]
        .map(([name, { where, line }]) => `\`${name}\` in ${where}${line ? ` (line ${line})` : ""}`)
        .join("; ")
      context.report({
        node,
        message:
          `"${source}" is server-only, but this file is bundled for the client and uses ${list}. ` +
          "Only code inside `createServerFn(...).handler(...)` / `createServerOnlyFn(...)` is stripped from the browser bundle, so this ships database or secret-reading code to the client (Start's import protection fails the build). " +
          fix,
      })
    }

    return {
      ImportDeclaration: checkImport,
      ExportNamedDeclaration: checkImport,
      ExportAllDeclaration: checkImport,
      ImportExpression(node) {
        const source = node.source
        const value = source?.type === "Literal" ? source.value : null
        if (typeof value !== "string" || !SERVER_MODULE.test(value)) return
        if (!clientUse(node)) return
        context.report({
          node,
          message: `\`import("${value}")\` loads a server-only module from code that runs in the browser. ${fix}`,
        })
      },
    }
  },
}

// ---------------------------------------------------------------------------
// Rule: no-time-in-render (report only)
//
// "During render" is approximated as: the component (or custom hook) body,
// plus functions it runs synchronously while rendering: useState/useMemo/
// useReducer initialisers, IIFEs, and array callbacks (.map, .filter, ...).
// Any other nested function (effects, handlers, callbacks passed as props,
// helpers defined in the body) is assumed not to run during render.
// ---------------------------------------------------------------------------

const RENDER_INITIALISERS = new Set(["useState", "useMemo", "useReducer"])
const ARRAY_CALLBACKS = new Set([
  "map", "flatMap", "filter", "reduce", "reduceRight", "forEach", "find", "findIndex",
  "findLast", "findLastIndex", "some", "every", "sort", "toSorted", "from",
])

/** Does `fn` run synchronously during the render of its parent? */
function runsDuringRender(fn) {
  const call = fn.parent
  if (call?.type !== "CallExpression") return false
  if (call.callee === fn) return true
  if (!call.arguments.includes(fn)) return false
  const name = hookName(call)
  if (RENDER_INITIALISERS.has(name)) return true
  return call.callee.type === "MemberExpression" && ARRAY_CALLBACKS.has(name)
}

/** The component/hook whose render evaluates `node`, or null. */
function renderOwner(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (!isFunction(p)) continue
    const kind = functionKind(p)
    if (kind) return { fn: p, kind }
    if (!runsDuringRender(p)) return null
  }
  return null
}

/** Module-level `const NAME = <literal or object>` for resolving options. */
function moduleConst(program, name) {
  for (const stmt of program.body) {
    const decl = stmt.type === "ExportNamedDeclaration" ? stmt.declaration : stmt
    if (decl?.type !== "VariableDeclaration" || decl.kind !== "const") continue
    for (const d of decl.declarations) {
      if (d.id.type === "Identifier" && d.id.name === name) {
        let init = d.init
        while (init?.type === "TSAsExpression" || init?.type === "TSSatisfiesExpression") init = init.expression
        return init
      }
    }
  }
  return null
}

function resolveConst(context, node) {
  if (node?.type === "Identifier") return moduleConst(context.sourceCode.ast, node.name) ?? node
  return node
}

const isLocaleString = (context, node) => {
  const n = resolveConst(context, node)
  return (
    (n?.type === "Literal" && typeof n.value === "string") ||
    (n?.type === "TemplateLiteral" && n.expressions.length === 0) ||
    (n?.type === "ArrayExpression" && n.elements.length > 0 && n.elements.every((e) => isLocaleString(context, e)))
  )
}

const hasTimeZone = (context, node) => {
  const n = resolveConst(context, node)
  return (
    n?.type === "ObjectExpression" &&
    n.properties.some((p) => p.type === "Property" && (p.key?.name ?? p.key?.value) === "timeZone")
  )
}

/** Does the receiver of `.toLocaleString()` look like a Date (vs a number)? */
function looksLikeDate(node) {
  if (node.type === "NewExpression" && node.callee.name === "Date") return true
  if (node.type === "CallExpression") return looksLikeDate(node.callee)
  const name =
    node.type === "Identifier" ? node.name
      : node.type === "MemberExpression" && !node.computed ? node.property.name
        : null
  return typeof name === "string" && /date|time|day|when|^at$|At$|moment/i.test(name)
}

const noTimeInRender = {
  meta: {
    type: "problem",
    docs: {
      description:
        "The current time, or locale/timezone-dependent formatting, during render differs between the SSR server and the browser, so hydration mismatches.",
    },
  },
  create(context) {
    if (isExemptFile(context.filename)) return {}

    const why =
      "SSR renders with the server's clock, timezone and locale, and the browser hydrates with its own, so the text differs and React throws a hydration mismatch (or silently shows the wrong value). "

    function report(node, what, fix) {
      const owner = renderOwner(node)
      if (!owner) return
      // useRef(performance.now()) is a common timing baseline that is never rendered.
      if (hookName(node.parent) === "useRef" && node.parent.arguments[0] === node) return
      context.report({
        node,
        message: `${what} during the render of ${owner.kind === "hook" ? `hook \`${ownerName(owner.fn)}\`` : displayName(owner.fn)}. ${why}${fix}`,
      })
    }

    const nowFix =
      "Fix: read the time once in the route `loader` (or a server function) and pass it down as a prop, so server and client render the same value; " +
      "or render the time-dependent part in a client-only child that sets it after mount."
    const formatFix = (needsZone) =>
      `Fix: pass an explicit locale string${needsZone ? " and an options object with `timeZone` (e.g. `\"en-US\", { timeZone: \"UTC\" }`, or the user's zone read in the loader)" : " (e.g. `\"en-US\"`)"}; ` +
      "or render it in a client-only child after mount."

    function checkFormat(node, receiver, method, args) {
      const isDate = method !== "toLocaleString" || looksLikeDate(receiver)
      const [locale, options] = args
      const okLocale = isLocaleString(context, locale)
      const okZone = !isDate || hasTimeZone(context, options)
      if (okLocale && okZone) return
      const missing = [!okLocale && "an explicit locale", !okZone && "a `timeZone`"].filter(Boolean).join(" and ")
      report(node, `\`.${method}()\` without ${missing}`, formatFix(isDate))
    }

    return {
      CallExpression(node) {
        const callee = node.callee
        if (callee.type !== "MemberExpression" || callee.computed) return
        const obj = callee.object
        const prop = callee.property.name
        if (prop === "now" && obj.type === "Identifier" && (obj.name === "Date" || obj.name === "performance")) {
          report(node, `\`${obj.name}.now()\``, nowFix)
          return
        }
        if (prop === "toLocaleString" || prop === "toLocaleDateString" || prop === "toLocaleTimeString") {
          checkFormat(node, obj, prop, node.arguments)
          return
        }
        // Intl.DateTimeFormat("en-US") without `new` also constructs.
        if (obj.type === "Identifier" && obj.name === "Intl") intlFormat(node, prop)
      },
      NewExpression(node) {
        const callee = node.callee
        if (callee.type === "Identifier" && callee.name === "Date" && node.arguments.length === 0) {
          report(node, "`new Date()`", nowFix)
          return
        }
        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          callee.object.type === "Identifier" &&
          callee.object.name === "Intl"
        ) {
          intlFormat(node, callee.property.name)
        }
      },
    }

    function intlFormat(node, kind) {
      if (kind !== "DateTimeFormat" && kind !== "NumberFormat") return
      const isDate = kind === "DateTimeFormat"
      const [locale, options] = node.arguments
      const okLocale = isLocaleString(context, locale)
      const okZone = !isDate || hasTimeZone(context, options)
      if (okLocale && okZone) return
      const missing = [!okLocale && "an explicit locale", !okZone && "a `timeZone`"].filter(Boolean).join(" and ")
      report(node, `\`Intl.${kind}\` without ${missing}`, formatFix(isDate))
    }
  },
}

// ---------------------------------------------------------------------------

export default {
  meta: { name: "react-autofix" },
  rules: {
    "no-random-in-render": noRandomInRender,
    "effect-event-for-listeners": effectEventForListeners,
    "legend-list-recycle-items": legendListRecycleItems,
    "server-fn-validator": serverFnValidator,
    "parallel-loader-awaits": parallelLoaderAwaits,
    "no-effect-in-component": noEffectInComponent,
    "no-timer-in-component": noTimerInComponent,
    "no-server-import-in-client": noServerImportInClient,
    "no-time-in-render": noTimeInRender,
  },
}

/** Recommended config: every rule as an error. */
export const recommendedRules = {
  "react-autofix/no-random-in-render": "error",
  "react-autofix/effect-event-for-listeners": "error",
  "react-autofix/legend-list-recycle-items": "error",
  "react-autofix/server-fn-validator": "error",
  "react-autofix/parallel-loader-awaits": "error",
  "react-autofix/no-effect-in-component": "error",
  "react-autofix/no-timer-in-component": "error",
  "react-autofix/no-server-import-in-client": "error",
  "react-autofix/no-time-in-render": "error",
}
