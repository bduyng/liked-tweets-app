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
// Project kind: React Native / Expo, or a web (TanStack Start) app. Read from
// the nearest package.json that depends on react, react-native or expo, so
// one plugin file gives each kind the right rules and messages.
// ---------------------------------------------------------------------------

const projectCache = new Map()

/**
 * { root, native, ssr } for the file's project. `native`: React Native/Expo.
 * `ssr`: the web build pre-renders HTML that the client hydrates (always for
 * a web app; for Expo only with app.json `web.output` "static" or "server").
 */
function projectOf(filename) {
  for (let dir = dirname(filename); ; ) {
    if (projectCache.has(dir)) return projectCache.get(dir)
    const pkg = join(dir, "package.json")
    if (existsSync(pkg)) {
      let info = null
      try {
        const json = JSON.parse(readFileSync(pkg, "utf8"))
        const deps = { ...json.devDependencies, ...json.dependencies }
        const native = Boolean(deps.expo || deps["react-native"])
        if (native || deps.react) {
          let webOutput = null
          try {
            webOutput = JSON.parse(readFileSync(join(dir, "app.json"), "utf8")).expo?.web?.output ?? null
          } catch {}
          const ssr = native
            ? Boolean(deps["react-native-web"]) && (webOutput === "static" || webOutput === "server")
            : true
          info = { root: dir, native, ssr }
        }
      } catch {}
      if (info) {
        projectCache.set(dir, info)
        return info
      }
    }
    const parent = dirname(dir)
    if (parent === dir) return { root: null, native: false, ssr: true }
    dir = parent
  }
}

const isNative = (filename) => projectOf(filename).native

/** Where named hooks live: `src/hooks/` in web apps, next to the feature in Expo apps. */
const hookHome = (filename, name) =>
  isNative(filename)
    ? `a hook file next to the feature (e.g. \`features/<feature>/use-${name}.ts\`, or \`lib/use-${name}.ts\` when shared)`
    : `\`src/hooks/use-${name}.ts\``

/** Is `name` imported from `source` (any specifier) in this file? */
function importedFrom(program, name, sources) {
  for (const stmt of program.body) {
    if (stmt.type !== "ImportDeclaration") continue
    if (!sources.some((s) => (typeof s === "string" ? s === stmt.source.value : s.test(stmt.source.value)))) continue
    if (stmt.specifiers.some((s) => s.local.name === name)) return stmt.source.value
  }
  return null
}

/** Does the file end statements with `;` (so inserted code matches)? */
const usesSemicolons = (context) => {
  const body = context.sourceCode.ast.body
  const src = context.sourceCode.getText()
  return body.length > 0 && src.slice(...range(body[0])).trimEnd().endsWith(";")
}

/** Text range of a JSX attribute plus the whitespace before it. */
function attributeWithLead(src, attr) {
  let start = range(attr)[0]
  while (start > 0 && /\s/.test(src[start - 1])) start--
  return [start, range(attr)[1]]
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
        const { native, ssr } = projectOf(context.filename)

        if (nested.length === 0) {
          context.report({
            node,
            message:
              (ssr
                ? native
                  ? "Math.random() runs during render: the web build pre-renders this screen (app.json web.output) and the client's first render gets a different value (hydration mismatch), and on every platform the value changes on each re-render. "
                  : "Math.random() runs during render, so the server HTML and the client's first render get different values (hydration mismatch). "
                : "Math.random() runs during render, so the value changes on every re-render (the UI jumps when unrelated state changes, and React Compiler may cache one value and not another). ") +
              "Fix: derive the value from `const id = React.useId()` (hash its characters to a number), " +
              "or use a fixed value (a skeleton does not need a random width).",
          })
          return
        }
        // Only a useState/useMemo initialiser runs during render; any other
        // nested function (handler, effect) runs on the client only. Without
        // SSR an initialiser runs once per mount, which is fine.
        if (nested.length !== 1 || !ssr) return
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
          `Math.random() inside this ${hook} initialiser runs during render, so ${native ? "the pre-rendered web HTML (app.json web.output) and the client" : "server and client"} get different values (hydration mismatch). ` +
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

/** JSONC -> JSON: drops // and /* *\/ comments outside strings ("**\/*.ts" globs stay). */
function stripJsonComments(text) {
  let out = ""
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      const start = i
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++
      out += text.slice(start, i + 1)
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++
      out += "\n"
    } else if (c === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2)
      if (i === -1) break
      i++
    } else out += c
  }
  return out
}

function tsconfigPathsFor(filename) {
  let dir = dirname(filename)
  while (true) {
    if (tsconfigCache.has(dir)) return tsconfigCache.get(dir)
    const file = join(dir, "tsconfig.json")
    if (existsSync(file)) {
      let result = { baseDir: dir, paths: {} }
      try {
        const text = stripJsonComments(readFileSync(file, "utf8")).replace(/,(\s*[}\]])/g, "$1")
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
    // SSR-only: React Native/Expo apps have no server render, loader or server functions.
    if (isNative(context.filename)) return {}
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
    // SSR-only: React Native/Expo apps have no server render, loader or server functions.
    if (isNative(context.filename)) return {}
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
        const native = isNative(context.filename)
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
            (native
              ? "An effect in a component runs after the frame is drawn, so state synced there renders twice, flickers and races; it is almost never the right tool. " +
                "Fix, in this order: (1) if it computes a value from props or state, derive it during render (useMemo if expensive) and delete the effect and its state; " +
                "(2) if it reacts to something the user did, do it in that event handler (onPress, onChangeText, onSubmitEditing); " +
                "(3) if it loads or saves data, do it in the store or query that owns the data (a Legend State observable and its actions, or a query hook), not in the screen; " +
                "(4) if it resets state when a prop or route param changes, render the component with `key={thatProp}`; " +
                "(5) only if it really synchronises with an external system (AppState/Linking/notification listener, splash screen, native module, storage, timer), " +
                `move it into a named hook (e.g. \`useOtaUpdates\`, \`useHideSplash\`, \`useThemeSync\`) in ${hookHome(context.filename, "<what-it-syncs>")}, and call that hook here.`
              : "An effect in a component runs after paint and on the client only, so state synced there renders twice, flickers and races; it is almost never the right tool. " +
                "Fix, in this order: (1) if it computes a value from props or state, derive it during render (useMemo if expensive) and delete the effect and its state; " +
                "(2) if it reacts to something the user did, do it in that event handler; " +
                "(3) if it loads data, load it in the route `loader` or a query; " +
                "(4) if it resets state when a prop changes, render the component with `key={thatProp}`; " +
                "(5) only if it really synchronises with an external system (subscription, DOM/browser API, storage, timer), " +
                "move it into a named hook in `src/hooks/use-<what-it-syncs>.ts` (e.g. `useMediaQuery`, `useScrollRestore`) and call that hook here."),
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
        const native = isNative(context.filename)
        context.report({
          node: node.callee,
          message:
            `\`${name}\` inside component ${displayName(owner.fn)}. ` +
            "A timer in a component usually hides an ordering problem (state not ready yet, layout not measured, data not loaded) and makes the result depend on timing, so it breaks on slower devices. " +
            (native
              ? "Fix: remove the delay and fix the cause: derive the value during render, await the promise that makes the state ready, or run the code in the callback that signals readiness (onLayout, onLoad, a sheet's onChange/onAnimate, a Reanimated `withTiming(v, cfg, (finished) => ...)` callback via `scheduleOnRN`, the list's own event). " +
                `If the delay is the feature (debounce, polling, a toast's auto-dismiss), call a named hook instead, e.g. \`useDebouncedValue(value, ms)\` or \`useInterval(fn, ms)\`, writing it in ${hookHome(context.filename, "<name>")} if it does not exist yet.`
              : "Fix: remove the delay and fix the cause: derive the value during render, await the promise that makes the state ready, or run the code in the callback that signals readiness (onLoad, a ref callback, the list's own event). " +
                "If the delay is the feature (debounce, polling, measuring after paint), call a named hook from src/hooks instead, e.g. `useDebouncedValue(value, ms)`, `useInterval(fn, ms)` or `useAfterPaint(fn)`, " +
                "writing it in `src/hooks/use-<name>.ts` if it does not exist yet."),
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
    // SSR-only: React Native/Expo apps have no server render, loader or server functions.
    if (isNative(context.filename)) return {}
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
    // SSR-only: React Native/Expo apps have no server render, loader or server functions.
    if (isNative(context.filename)) return {}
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

// ===========================================================================
// React Native / Expo rules. Each one only fires in a project whose
// package.json depends on react-native or expo (see projectOf), or on an
// API that only exists there.
// ===========================================================================

/** Literal values an expression can take: "x", cond ? "a" : "b"; null if any is dynamic. */
function literalOutcomes(node) {
  if (!node) return null
  if (node.type === "Literal" && typeof node.value === "string") return [node.value]
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) return [node.quasis[0].value.cooked]
  if (node.type === "TSAsExpression" || node.type === "TSSatisfiesExpression") return literalOutcomes(node.expression)
  if (node.type === "ConditionalExpression") {
    const a = literalOutcomes(node.consequent)
    const b = literalOutcomes(node.alternate)
    return a && b ? [...a, ...b] : null
  }
  return null
}

const isCall = (node, object, method) =>
  node?.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  !node.callee.computed &&
  node.callee.property.name === method &&
  (object === null ||
    (node.callee.object.type === "Identifier" && node.callee.object.name === object))

/** The `{ ... }` argument of a top-level `const styles = StyleSheet.create({ ... })`. */
function stylesSheet(program) {
  for (const stmt of program.body) {
    const decl = stmt.type === "ExportNamedDeclaration" ? stmt.declaration : stmt
    if (decl?.type !== "VariableDeclaration") continue
    for (const d of decl.declarations) {
      if (d.id.type !== "Identifier" || d.id.name !== "styles") continue
      const arg = isCall(d.init, "StyleSheet", "create") ? d.init.arguments[0] : null
      return arg?.type === "ObjectExpression" ? arg : false
    }
  }
  return null
}

/**
 * Fixes that make `styles.<key>` a StyleSheet entry `{ pointerEvents: value }`:
 * reuse it, add it to the file's `const styles = StyleSheet.create({...})`, or
 * create that sheet (and import StyleSheet). Returns null when `styles` is
 * something else, so the caller reports without a fix.
 */
function sheetEntryFixes(context, fixer, key, value) {
  const program = context.sourceCode.ast
  const src = context.sourceCode.getText()
  const semi = usesSemicolons(context) ? ";" : ""
  const entry = `${key}: { pointerEvents: ${JSON.stringify(value)} }`
  const sheet = stylesSheet(program)
  if (sheet === false) return null
  if (sheet) {
    const existing = sheet.properties.find((p) => p.key?.name === key)
    if (existing) {
      return src.slice(...range(existing.value)).includes(JSON.stringify(value)) ? [] : null
    }
    const last = sheet.properties[sheet.properties.length - 1]
    if (!last) return [fixer.replaceText(sheet, `{\n  ${entry},\n}`)]
    const comma = src.slice(range(last)[1]).match(/^\s*,/)
    return comma
      ? [fixer.insertTextAfterRange([range(last)[1], range(last)[1] + comma[0].length], `\n  ${entry},`)]
      : [fixer.insertTextAfter(last, `,\n  ${entry}`)]
  }
  if (/\bstyles\b/.test(src)) return null
  const fixes = []
  const rnImport = program.body.find(
    (s) => s.type === "ImportDeclaration" && s.source.value === "react-native" && s.importKind !== "type"
  )
  const named = rnImport?.specifiers.filter((s) => s.type === "ImportSpecifier") ?? []
  if (!named.some((s) => s.imported.name === "StyleSheet")) {
    if (named.length > 0) {
      const before = named.find((s) => s.imported.name.localeCompare("StyleSheet") > 0)
      fixes.push(
        before
          ? fixer.insertTextBefore(before, "StyleSheet, ")
          : fixer.insertTextAfter(named[named.length - 1], ", StyleSheet")
      )
    } else {
      fixes.push(fixer.insertTextBefore(program.body[0], `import { StyleSheet } from "react-native"${semi}\n`))
    }
  }
  const end = program.body[program.body.length - 1]
  fixes.push(fixer.insertTextAfter(end, `\n\nconst styles = StyleSheet.create({\n  ${entry},\n})${semi}`))
  return fixes
}

const SHEET_KEYS = { "box-none": "boxNone", "box-only": "boxOnly", none: "pointerEventsNone", auto: "pointerEventsAuto" }

/** Is `node` inside the argument of a StyleSheet.create(...) call? */
function insideStyleSheet(node) {
  for (let p = node.parent; p; p = p.parent) if (isCall(p, "StyleSheet", "create")) return true
  return false
}

// ---------------------------------------------------------------------------
// Rule: pointer-events-in-style
// ---------------------------------------------------------------------------

const pointerEventsInStyle = {
  meta: {
    type: "problem",
    fixable: "code",
    docs: {
      description:
        "pointerEvents goes in style, and box-none/box-only only through StyleSheet.create: react-native-web deprecates the prop and drops those two values from inline style objects.",
    },
  },
  create(context) {
    if (!isNative(context.filename)) return {}
    const src = context.sourceCode.getText()
    // Every StyleSheet edit goes into one report's fix, so two reports never
    // insert the same sheet twice.
    const sheetUses = []

    const webDrop =
      "react-native-web compiles inline style objects to plain CSS, where `pointer-events: box-none` / `box-only` do not exist, so on web the value is dropped and taps hit the wrong layer (the duolingo clone's toast layer swallowed every tap on web). " +
      "Only a `StyleSheet.create` entry gets the rules that emulate them."

    return {
      JSXAttribute(node) {
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "pointerEvents") return
        const opening = node.parent
        const valueNode = node.value?.type === "JSXExpressionContainer" ? node.value.expression : node.value
        const outcomes = literalOutcomes(valueNode)
        const valueText = node.value?.type === "JSXExpressionContainer" ? src.slice(...range(valueNode)) : src.slice(...range(node.value))
        const why =
          "The `pointerEvents` prop is deprecated: react-native-web warns `props.pointerEvents is deprecated. Use style.pointerEvents` on every render, and React Native documents it as a style property. "
        const styleAttr = opening.attributes.find((a) => a.type === "JSXAttribute" && a.name?.name === "style")
        const styleExpr = styleAttr?.value?.type === "JSXExpressionContainer" ? styleAttr.value.expression : null
        if (styleAttr && !styleExpr) return

        if (outcomes && outcomes.every((v) => v === "none" || v === "auto")) {
          context.report({
            node,
            message: `${why}Fix: run \`vp lint --fix\` (it moves it into style: \`style={{ pointerEvents: ${valueText} }}\`, or appends \`{ pointerEvents: ${valueText} }\` to the existing style).`,
            fix(fixer) {
              const inline = `{ pointerEvents: ${valueText} }`
              const removal = fixer.removeRange(attributeWithLead(src, node))
              if (styleExpr) {
                const insert =
                  styleExpr.type === "ArrayExpression"
                    ? styleExpr.elements.length > 0
                      ? fixer.insertTextAfter(styleExpr.elements[styleExpr.elements.length - 1], `, ${inline}`)
                      : fixer.replaceText(styleExpr, `[${inline}]`)
                    : fixer.replaceText(styleExpr, `[${src.slice(...range(styleExpr))}, ${inline}]`)
                return [removal, insert]
              }
              const others = opening.attributes.filter((a) => a !== node)
              if (others.length === 0) return fixer.replaceText(node, `style={${inline}}`)
              const lead = src.slice(attributeWithLead(src, node)[0], range(node)[0])
              return [removal, fixer.insertTextAfter(others[others.length - 1], `${lead}style={${inline}}`)]
            },
          })
          return
        }
        const single = outcomes?.length === 1 ? outcomes[0] : null
        if (single === "box-none" || single === "box-only") {
          const key = SHEET_KEYS[single]
          sheetUses.push({
            node,
            key,
            value: single,
            message: `${why}Inline \`style={{ pointerEvents: "${single}" }}\` is no fix either: ${webDrop} Fix: run \`vp lint --fix\` (it adds \`${key}: { pointerEvents: "${single}" }\` to the file's \`StyleSheet.create\` and passes \`styles.${key}\` in style).`,
            rewrite: (fixer) => {
              const removal = fixer.removeRange(attributeWithLead(src, node))
              if (styleExpr) {
                return [
                  removal,
                  styleExpr.type === "ArrayExpression" && styleExpr.elements.length > 0
                    ? fixer.insertTextAfter(styleExpr.elements[styleExpr.elements.length - 1], `, styles.${key}`)
                    : fixer.replaceText(styleExpr, `[${src.slice(...range(styleExpr))}, styles.${key}]`),
                ]
              }
              const others = opening.attributes.filter((a) => a !== node)
              if (others.length === 0) return [fixer.replaceText(node, `style={styles.${key}}`)]
              const lead = src.slice(attributeWithLead(src, node)[0], range(node)[0])
              return [removal, fixer.insertTextAfter(others[others.length - 1], `${lead}style={styles.${key}}`)]
            },
          })
          return
        }
        context.report({
          node,
          message:
            `${why}${webDrop} ` +
            `Fix: move it into style. If \`${valueText}\` can only be "none" or "auto", append \`{ pointerEvents: ${valueText} }\` to \`style\`; ` +
            'if it can be "box-none" or "box-only", add `boxNone: { pointerEvents: "box-none" }` (and/or `boxOnly`) to a `StyleSheet.create` at the bottom of the file and pick the entry: `style={[style, cond ? styles.boxNone : undefined]}`.',
        })
      },
      Property(node) {
        if (node.key?.name !== "pointerEvents" && node.key?.value !== "pointerEvents") return
        const object = node.parent
        if (object?.type !== "ObjectExpression" || insideStyleSheet(node)) return
        const outcomes = literalOutcomes(node.value)
        const bad = outcomes?.filter((v) => v === "box-none" || v === "box-only") ?? []
        if (bad.length === 0) return
        const single = outcomes.length === 1 ? outcomes[0] : null
        const key = single && SHEET_KEYS[single]
        const message =
          `Inline \`pointerEvents: "${bad[0]}"\` in a style object. ${webDrop} ` +
          (single && object.properties.length === 1
            ? `Fix: run \`vp lint --fix\` (it replaces this object with \`styles.${key}\`, a \`StyleSheet.create\` entry at the bottom of the file).`
            : `Fix: add \`${SHEET_KEYS[bad[0]]}: { pointerEvents: "${bad[0]}" }\` to a \`StyleSheet.create\` at the bottom of the file, remove \`pointerEvents\` from this object and pass \`styles.${SHEET_KEYS[bad[0]]}\` next to it in the style array.`)
        if (single && object.properties.length === 1 && !object.properties.some((p) => p.type !== "Property")) {
          sheetUses.push({ node: object, key, value: single, message, rewrite: (fixer) => [fixer.replaceText(object, `styles.${key}`)] })
          return
        }
        context.report({ node, message })
      },
      "Program:exit"() {
        if (sheetUses.length === 0) return
        const [first, ...rest] = sheetUses
        context.report({
          node: first.node,
          message: first.message,
          fix(fixer) {
            const fixes = []
            const keys = new Map()
            for (const use of sheetUses) keys.set(use.key, use.value)
            // Entries are added one by one; sheetEntryFixes only sees the
            // original sheet, so a missing sheet is created once with all keys.
            const sheet = stylesSheet(context.sourceCode.ast)
            if (sheet === false) return null
            if (sheet === null && keys.size > 1) {
              const [k0, v0] = [...keys][0]
              const base = sheetEntryFixes(context, fixer, k0, v0)
              if (!base) return null
              const extra = [...keys].slice(1).map(([k, v]) => `\n  ${k}: { pointerEvents: ${JSON.stringify(v)} },`).join("")
              const last = base.pop()
              fixes.push(...base, { ...last, text: last.text.replace(/\n\}\)/, `${extra}\n})`) })
            } else {
              for (const [k, v] of keys) {
                const entry = sheetEntryFixes(context, fixer, k, v)
                if (!entry) return null
                fixes.push(...entry)
              }
            }
            for (const use of sheetUses) fixes.push(...use.rewrite(fixer))
            return fixes
          },
        })
        for (const use of rest) context.report({ node: use.node, message: use.message })
      },
    }
  },
}

// ---------------------------------------------------------------------------
// Rule: prefer-ui-components
// ---------------------------------------------------------------------------

/** react-native / expo-image primitive -> the catalog wrapper that replaces it. */
const UI_WRAPPERS = [
  {
    from: "react-native",
    name: "Text",
    file: "text",
    use: "Text",
    why: "a raw React Native `Text` skips the catalog's font family, body weight and theme colour, so it renders in the system font and does not follow light/dark or the brand theme",
    how: "it is a drop-in `Text` with `variant` and `className`; check the result, since it starts from `text-base text-foreground` unless your className sets size and colour",
  },
  {
    from: "react-native",
    name: "ActivityIndicator",
    file: "spinner",
    use: "Spinner",
    why: "a raw `ActivityIndicator` uses the platform's grey instead of the theme accent",
    how: "rename the tag to `<Spinner>`; `size` and `color` keep working, and without `color` it uses `--color-accent`",
  },
  {
    from: "react-native",
    name: "TextInput",
    file: "input",
    use: "Input",
    why: "a raw `TextInput` misses the theme border, placeholder and selection colours, the `invalid` state, and the BottomSheetTextInput swap inside sheets (without it the keyboard covers the field)",
    how: "rename the tag to `<Input>` (or `<Textarea>` from `@/components/ui/textarea` when `multiline`); every TextInput prop and `ref` still work",
  },
  {
    from: "react-native",
    name: "Switch",
    file: "switch",
    use: "Switch",
    why: "a raw `Switch` uses the platform colours instead of the theme accent and border",
    how: "same props (`value`, `onValueChange`); track and thumb colours default to the theme",
  },
  {
    from: "react-native",
    name: "Image",
    file: "image",
    use: "Image",
    why: "React Native's `Image` has no disk cache, no `className` and no transitions; the catalog `Image` is expo-image wrapped with Uniwind",
    how: "rename `resizeMode` to `contentFit` and keep `source`",
  },
  {
    from: "expo-image",
    name: "Image",
    file: "image",
    use: "Image",
    why: "expo-image used directly does not take `className`; the catalog `Image` is the same component wrapped with Uniwind",
    how: "it is the same component, so nothing else changes",
    safe: true,
  },
]

/** Path of the catalog wrapper (`@/components/ui/<file>`) if this project has it. */
function uiWrapper(filename, file) {
  const viaAlias = resolveImport(filename, `@/components/ui/${file}`)
  if (viaAlias) return viaAlias
  const root = projectOf(filename).root
  return root ? withExtension(join(root, "components/ui", file)) : null
}

const isCatalogFile = (filename) => /[\\/]components[\\/]ui[\\/]/.test(filename)

const preferUiComponents = {
  meta: {
    type: "suggestion",
    fixable: "code",
    docs: {
      description:
        "Use the project's catalog wrapper (`@/components/ui/*`) instead of the raw React Native / expo-image primitive it wraps.",
    },
  },
  create(context) {
    if (!isNative(context.filename) || isCatalogFile(context.filename) || isExemptFile(context.filename)) return {}
    const usesOf = (name) => {
      let jsx = false
      let statics = false
      walk(context.sourceCode.ast, (n) => {
        if (n.type === "JSXOpeningElement" && n.name.type === "JSXIdentifier" && n.name.name === name) jsx = true
        if (n.type === "MemberExpression" && n.object.type === "Identifier" && n.object.name === name) statics = true
      })
      return { jsx, statics }
    }
    return {
      ImportDeclaration(node) {
        if (node.importKind === "type") return
        const semi = usesSemicolons(context) ? ";" : ""
        for (const spec of node.specifiers) {
          if (spec.type !== "ImportSpecifier" || spec.importKind === "type") continue
          const wrapper = UI_WRAPPERS.find((w) => w.from === node.source.value && w.name === spec.imported.name)
          if (!wrapper || !uiWrapper(context.filename, wrapper.file)) continue
          const importLine = `import { ${wrapper.use} } from "@/components/ui/${wrapper.file}"`
          const local = spec.local.name
          // Only rendering matters: `Image.prefetch(...)` / `Image.resolveAssetSource(...)`
          // need the original's static API, which the wrapper does not carry.
          const { jsx, statics } = usesOf(local)
          if (!jsx) continue
          const onlyValue = node.specifiers.filter((s) => s.importKind !== "type").length === 1
          const canFix = wrapper.safe && !statics && onlyValue && local === wrapper.name && node.specifiers.length === 1
          context.report({
            node: spec,
            message:
              `\`${spec.imported.name}\` from "${node.source.value}" outside components/ui: ${wrapper.why}. ` +
              (canFix
                ? `Fix: run \`vp lint --fix\` (it rewrites the import to \`${importLine}\`; ${wrapper.how}).`
                : `Fix: \`${importLine}\` and drop \`${spec.imported.name}\` from the "${node.source.value}" import; ${wrapper.how}. ` +
                  "If the wrapper lacks something this screen needs, extend the wrapper in components/ui instead of using the primitive."),
            fix: canFix ? (fixer) => fixer.replaceText(node, `${importLine}${semi}`) : undefined,
          })
        }
      },
    }
  },
}

// ---------------------------------------------------------------------------
// Rule: no-hardcoded-color
// ---------------------------------------------------------------------------

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const ARBITRARY_HEX_CLASS = /\b([a-z]+(?:-[a-z]+)*)-\[(#[0-9a-fA-F]{3,8})\]/g
/** JSX props that take a colour on React Native components. */
const COLOR_PROPS = new Set([
  "color", "backgroundColor", "tintColor", "placeholderTextColor", "selectionColor", "cursorColor",
  "thumbColor", "trackColor", "ios_backgroundColor", "underlineColorAndroid", "shadowColor",
  "textDecorationColor", "borderColor", "progressBackgroundColor", "colors",
])
const STYLE_COLOR_KEY = /(?:^c|C)olor$/

const normalHex = (hex) => {
  const h = hex.slice(1).toLowerCase()
  return `#${h.length <= 4 ? [...h].map((c) => c + c).join("") : h}`.slice(0, 7)
}

const tokenCache = new Map()

/** hex -> ["link (duolingo)", ...] from the project's global.css colour tokens. */
function themeTokens(root) {
  if (!root) return new Map()
  if (tokenCache.has(root)) return tokenCache.get(root)
  const tokens = new Map()
  try {
    const css = readFileSync(join(root, "global.css"), "utf8")
    let theme = "all themes"
    for (const line of css.split("\n")) {
      const variant = line.match(/@variant\s+([\w-]+)/)
      if (variant) theme = `${variant[1]} theme`
      if (/^@theme\b/.test(line.trim())) theme = "all themes"
      const m = line.match(/--color-([\w-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/)
      if (!m) continue
      const hex = normalHex(m[2])
      if (!tokens.has(hex)) tokens.set(hex, [])
      tokens.get(hex).push({ name: m[1], theme })
    }
  } catch {}
  tokenCache.set(root, tokens)
  return tokens
}

function tokenHint(context, hex) {
  const matches = themeTokens(projectOf(context.filename).root).get(normalHex(hex)) ?? []
  if (matches.length === 0) {
    return `No colour token in global.css has \`${hex}\`: use the semantic token closest in meaning (\`accent\`, \`foreground\`, \`muted\`, \`border\`, \`surface\`, \`danger\`, \`success\`, \`warning\`, \`link\`, …), or add \`--color-<name>: ${hex};\` to global.css first (inside every theme's \`@variant\` when it should change per theme, in \`@theme\` when it must stay the same).`
  }
  const list = matches.slice(0, 4).map((m) => `\`--color-${m.name}\` (${m.theme})`).join(", ")
  return `\`${hex}\` is ${list} in global.css; use that token if it means the same thing, but check its value in the other themes, since it changes with them unless it is defined in \`@theme\`.`
}

const noHardcodedColor = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Colours come from theme tokens (Uniwind classes, or useCSSVariable for Skia and colour props), never from hex literals in classes, colour props or styles.",
    },
  },
  create(context) {
    if (!isNative(context.filename) || isExemptFile(context.filename)) return {}
    const program = context.sourceCode.ast
    const why =
      "A hex colour is fixed: it ignores light/dark and the brand theme, and drifts when the palette in global.css changes. "
    const fromSvg = (opening) => {
      const root = jsxNameText(opening.name).split(".")[0]
      return importedFrom(program, root, ["react-native-svg"])
    }
    const fromSkia = (opening) => {
      const root = jsxNameText(opening.name).split(".")[0]
      return importedFrom(program, root, ["@shopify/react-native-skia"])
    }

    function checkClassString(node, text) {
      for (const m of text.matchAll(ARBITRARY_HEX_CLASS)) {
        const [, utility, hex] = m
        const tokens = themeTokens(projectOf(context.filename).root).get(normalHex(hex)) ?? []
        const example = tokens[0] ? `${utility}-${tokens[0].name}` : `${utility}-<token>`
        context.report({
          node,
          message:
            `Arbitrary colour class \`${m[0]}\`. ${why}` +
            `Fix: use a token class such as \`${example}\`. ${tokenHint(context, hex)}`,
        })
      }
    }

    function reportValue(node, where, hex) {
      context.report({
        node,
        message:
          `Hardcoded colour \`${hex}\` in ${where}. ${why}` +
          "Fix: for a style colour, use a className token (`bg-*`, `text-*`, `border-*`, `decoration-*`) instead; for a colour prop (Skia, Switch, Spinner, a native option), read the token with " +
          "`const [c] = useCSSVariable([\"--color-<token>\"]) as string[]` from \"uniwind\" and pass `c`. " +
          tokenHint(context, hex),
      })
    }

    /** Hex string literals inside an expression (through ?:, ||, objects, arrays). */
    function hexLiterals(node, out = []) {
      if (!node) return out
      if (node.type === "Literal" && typeof node.value === "string" && HEX.test(node.value)) out.push(node)
      else if (node.type === "ConditionalExpression") {
        hexLiterals(node.consequent, out)
        hexLiterals(node.alternate, out)
      } else if (node.type === "LogicalExpression") {
        hexLiterals(node.left, out)
        hexLiterals(node.right, out)
      } else if (node.type === "ObjectExpression") {
        for (const p of node.properties) if (p.type === "Property") hexLiterals(p.value, out)
      } else if (node.type === "ArrayExpression") {
        for (const e of node.elements) hexLiterals(e, out)
      } else if (node.type === "TSAsExpression") hexLiterals(node.expression, out)
      return out
    }

    return {
      Literal(node) {
        if (typeof node.value === "string" && node.value.includes("-[#")) checkClassString(node, node.value)
      },
      TemplateElement(node) {
        const text = node.value?.cooked ?? node.value?.raw ?? ""
        if (text.includes("-[#")) checkClassString(node, text)
      },
      JSXAttribute(node) {
        const name = node.name.type === "JSXIdentifier" ? node.name.name : null
        if (!name) return
        const opening = node.parent
        if (fromSvg(opening)) return // SVG art keeps its own palette
        const expr = node.value?.type === "JSXExpressionContainer" ? node.value.expression : node.value
        const skia = fromSkia(opening)
        if (skia || (COLOR_PROPS.has(name) && name !== "colors")) {
          for (const lit of hexLiterals(expr)) reportValue(lit, `the \`${name}\` prop of <${jsxNameText(opening.name)}>`, lit.value)
          return
        }
        if (name === "style" || name.endsWith('Style')) {
          walk(expr ?? node, (n) => {
            if (n.type === "JSXElement") return false
            if (n.type !== "Property") return
            const key = n.key?.name ?? n.key?.value
            if (typeof key !== "string" || !STYLE_COLOR_KEY.test(key)) return
            for (const lit of hexLiterals(n.value)) reportValue(lit, `style \`${key}\``, lit.value)
          })
        }
      },
      CallExpression(node) {
        // Skia.Color("#...") builds a colour for Skia drawing code.
        if (!isCall(node, "Skia", "Color")) return
        const lit = node.arguments[0]
        if (lit?.type === "Literal" && typeof lit.value === "string" && HEX.test(lit.value)) {
          reportValue(lit, "`Skia.Color(...)`", lit.value)
        }
      },
    }
  },
}

// ---------------------------------------------------------------------------
// Rule: no-skia-path-mutation
// ---------------------------------------------------------------------------

/** SkPathBuilder methods (react-native-skia 2.x) that SkPath no longer has. */
const BUILDER_METHODS = new Set([
  "moveTo", "rMoveTo", "lineTo", "rLineTo", "quadTo", "rQuadTo", "conicTo", "rConicTo", "cubicTo",
  "rCubicTo", "close", "arcToOval", "arcToRotated", "rArcTo", "arcToTangent", "addRect", "addOval",
  "addArc", "addRRect", "addCircle", "addPoly", "addPath", "setFillType", "setIsVolatile", "reset",
  "offset", "transform",
])
/** Deprecated SkPath mutators (the guard test in duolingo/clone). */
const PATH_MUTATORS = new Set([
  ...BUILDER_METHODS, "addPoints", "rewind", "simplify", "makeAsWinding", "dash", "trim", "stroke", "op",
])

/** `Skia.Path.<factory>(...)`, looking through `!`, `??` and `as`. */
function skiaPathFactory(node) {
  let n = node
  while (n && (n.type === "TSNonNullExpression" || n.type === "TSAsExpression")) n = n.expression
  if (n?.type === "LogicalExpression") n = n.left
  if (n?.type !== "CallExpression" || n.callee.type !== "MemberExpression") return null
  const obj = n.callee.object
  if (obj.type !== "MemberExpression" || obj.object.name !== "Skia" || obj.property.name !== "Path") return null
  return n.callee.property.name
}

const noSkiaPathMutation = {
  meta: {
    type: "problem",
    fixable: "code",
    docs: {
      description:
        "react-native-skia 2.x removed SkPath mutators (moveTo, lineTo, transform, …): build paths with Skia.PathBuilder and .build().",
    },
  },
  create(context) {
    const src = context.sourceCode.getText()
    const why =
      "react-native-skia 2.x made SkPath immutable: its mutators are deprecated, warn in Metro on every call and are gone from the `SkPath` type. "
    const pathVars = new Map() // name -> factory

    function chainFix(decl, statement) {
      const block = statement.parent
      if (block?.type !== "BlockStatement" && block?.type !== "Program") return null
      const name = decl.id.name
      const body = block.body
      const calls = []
      for (let i = body.indexOf(statement) + 1; i < body.length; i++) {
        const s = body[i]
        const e = s.type === "ExpressionStatement" ? s.expression : null
        if (!e || !isCall(e, name, e.callee?.property?.name)) break
        if (!BUILDER_METHODS.has(e.callee.property.name)) return null
        calls.push(s)
      }
      // Any later mutator call would break after the rewrite.
      const restText = body
        .slice(body.indexOf(statement) + 1 + calls.length)
        .map((s) => src.slice(...range(s)))
        .join("\n")
      if (new RegExp(`\\b${name}\\s*\\??\\.\\s*(${[...PATH_MUTATORS].join("|")})\\(`).test(restText)) return null
      const indent = indentOf(src, statement)
      const semi = src.slice(...range(statement)).trimEnd().endsWith(";") ? ";" : ""
      const chain = calls
        .map((s) => `\n${indent}  .${src.slice(range(s.expression.callee.property)[0], range(s.expression)[1])}`)
        .join("")
      const text = `${statement.kind} ${name} = Skia.PathBuilder.Make()${chain}\n${indent}  .build()${semi}`
      const end = calls.length > 0 ? range(calls[calls.length - 1])[1] : range(statement)[1]
      return (fixer) => fixer.replaceTextRange([range(statement)[0], end], text)
    }

    return {
      VariableDeclarator(node) {
        if (node.id.type !== "Identifier") return
        const factory = skiaPathFactory(node.init)
        if (factory) pathVars.set(node.id.name, factory)
      },
      CallExpression(node) {
        if (skiaPathFactory(node) === "Make" && node.arguments.length === 0) {
          const decl = node.parent
          const statement = decl?.parent
          const fix =
            decl?.type === "VariableDeclarator" &&
            decl.init === node &&
            decl.id.type === "Identifier" &&
            statement?.type === "VariableDeclaration" &&
            statement.declarations.length === 1
              ? chainFix(decl, statement)
              : null
          context.report({
            node,
            message:
              `\`Skia.Path.Make()\` makes an empty path that can only be filled by mutating it. ${why}` +
              (fix
                ? "Fix: run `vp lint --fix` (it chains the calls on `Skia.PathBuilder.Make()` and ends with `.build()`)."
                : "Fix: `const path = Skia.PathBuilder.Make().moveTo(x, y).lineTo(x2, y2).build()`; to edit an existing path use `Skia.PathBuilder.MakeFromPath(path)…build()`."),
            fix: fix ?? undefined,
          })
          return
        }
        const callee = node.callee
        if (callee.type !== "MemberExpression" || callee.computed) return
        const method = callee.property.name
        if (!PATH_MUTATORS.has(method)) return
        const target = callee.object
        const direct = skiaPathFactory(target)
        const name = target.type === "Identifier" ? target.name : null
        const factory = direct ?? (name ? pathVars.get(name) : null)
        if (!factory || factory === "Make") return
        const pathText = name ?? src.slice(...range(target))
        context.report({
          node: callee.property,
          message:
            `\`${pathText}.${method}(...)\` mutates an SkPath made by \`Skia.Path.${factory}\`. ${why}` +
            `Fix: copy it into a builder and build a new path: \`const next = Skia.PathBuilder.MakeFromPath(${name ?? "path"}).${method}(...).build()\` ` +
            `(null-check \`Skia.Path.${factory}\` first, it returns null for bad input), and use \`next\` from then on.`,
        })
      },
    }
  },
}

// ---------------------------------------------------------------------------
// Rule: use-go-back
// ---------------------------------------------------------------------------

const GO_BACK_HELPER = `export function useGoBack(fallback: Href) {
  const router = useRouter();
  return () => {
    if (router.canGoBack()) router.back();
    else router.replace(fallback);
  };
}`

/** `useGoBack` exported from the project's lib/navigation, or null. */
function goBackHelper(filename) {
  const file = resolveImport(filename, "@/lib/navigation")
  if (!file) return null
  try {
    return /export\s+(?:function|const)\s+useGoBack\b/.test(readFileSync(file, "utf8")) ? file : null
  } catch {
    return null
  }
}

/** `router.back()` / `router.replace(x)` as an expression or statement. */
const routerCall = (node, router, method) => {
  const e = node?.type === "ExpressionStatement" ? node.expression : node
  return isCall(e, router, method) ? e : null
}
const blockBody = (node) => (node?.type === "BlockStatement" ? node.body : node ? [node] : [])

/**
 * The fallback route node if `fn` is exactly "back if there is history, else
 * replace(fallback)" (ternary, if/else or if-return form), else null.
 */
function goBackFallback(fn, router) {
  const body = fn.body.type === "BlockStatement" ? fn.body.body : [fn.body]
  const isTest = (t) => isCall(t, router, "canGoBack")
  if (body.length === 1) {
    let only = body[0]
    if (only.type === "ExpressionStatement") only = only.expression
    if (only.type === "UnaryExpression" && only.operator === "void") only = only.argument
    if (only.type === "ConditionalExpression" && isTest(only.test) && routerCall(only.consequent, router, "back")) {
      return routerCall(only.alternate, router, "replace")?.arguments[0] ?? null
    }
    if (only.type === "IfStatement" && isTest(only.test)) {
      const yes = blockBody(only.consequent)
      const no = blockBody(only.alternate)
      if (yes.length === 1 && routerCall(yes[0], router, "back") && no.length === 1) {
        return routerCall(no[0], router, "replace")?.arguments[0] ?? null
      }
    }
    return null
  }
  if (body.length === 2 && body[0].type === "IfStatement" && isTest(body[0].test) && !body[0].alternate) {
    const yes = blockBody(body[0].consequent)
    const backThenReturn =
      (yes.length === 2 && routerCall(yes[0], router, "back") && yes[1].type === "ReturnStatement" && !yes[1].argument) ||
      (yes.length === 1 && yes[0].type === "ReturnStatement" && routerCall(yes[0].argument, router, "back"))
    if (backThenReturn) return routerCall(body[1], router, "replace")?.arguments[0] ?? null
  }
  return null
}

const useGoBack = {
  meta: {
    type: "suggestion",
    fixable: "code",
    docs: {
      description:
        "Leaving a screen goes through useGoBack(fallback) from lib/navigation, not a hand-written router.canGoBack() ? back() : replace().",
    },
  },
  create(context) {
    const filename = context.filename
    if (!isNative(filename) || /[\\/]lib[\\/]navigation\.[jt]sx?$/.test(filename)) return {}
    const program = context.sourceCode.ast
    const src = context.sourceCode.getText()
    const sites = []
    return {
      CallExpression(node) {
        if (node.callee.type !== "MemberExpression" || node.callee.property.name !== "canGoBack") return
        if (node.callee.object.type !== "Identifier") return
        sites.push(node)
      },
      "Program:exit"() {
        if (sites.length === 0) return
        const helper = goBackHelper(filename)
        const semi = usesSemicolons(context) ? ";" : ""
        const howTo = helper
          ? '`const goBack = useGoBack("<fallback route>")` from "@/lib/navigation" at the top of the component, and pass or call `goBack` where it leaves'
          : `create \`lib/navigation.ts\` with \`import { useRouter, type Href } from "expo-router"\` and\n${GO_BACK_HELPER}\nthen use \`const goBack = useGoBack("<fallback route>")\` in the component and call \`goBack()\``
        const why =
          "This is the hand-written \"back if there is history, else replace\" exit. It was copied into 37 screens of the duolingo clone and drifted (some forgot the fallback, so a deep link or a web reload left the user on a screen with no way out). "

        for (const node of sites) {
          const router = node.callee.object.name
          let fix = null
          let fallbackText = null
          const fn = nearestFunction(node)
          const fallback = fn && goBackFallback(fn, router)
          if (fallback) fallbackText = src.slice(...range(fallback))
          const component = fn && owningComponentOrHook(fn)
          if (helper && fallback && component && sites.length === 1 && literalOutcomes(fallback) && !/\bgoBack\b/.test(src)) {
            fix = goBackFix({ context, fn, component: component.fn, router, fallbackText, semi })
          }
          context.report({
            node,
            message:
              why +
              (fix
                ? `Fix: run \`vp lint --fix\` (it replaces it with \`const goBack = useGoBack(${fallbackText})\` from "@/lib/navigation").`
                : `Fix: ${howTo}${fallbackText ? ` (here the fallback is ${fallbackText})` : ""}. If leaving must do more (save a draft first), do that work and then call \`goBack()\`.`),
            fix: fix ?? undefined,
          })
        }
      },
    }

    function goBackFix({ fn, component, router, fallbackText, semi }) {
      const body = component.body
      if (body.type !== "BlockStatement") return null
      const top = body.body
      // The hook call must not sit after an early return.
      const routerDecl = top.find(
        (s) =>
          s.type === "VariableDeclaration" &&
          s.declarations.length === 1 &&
          s.declarations[0].id.name === router &&
          hookName(s.declarations[0].init) === "useRouter"
      )
      if (!routerDecl) return null
      const declParent = fn.parent
      const asConst =
        declParent?.type === "VariableDeclarator" &&
        declParent.init === fn &&
        declParent.parent?.parent === body &&
        declParent.parent.declarations.length === 1
      const asProp = declParent?.type === "JSXExpressionContainer"
      if (!asConst && !asProp) return null
      const stmtIndex = asConst ? top.indexOf(declParent.parent) : top.indexOf(routerDecl)
      if (top.slice(0, stmtIndex).some((s) => s.type === "ReturnStatement")) return null

      // Does anything else in the component still use `router`?
      let otherUses = 0
      walk(body, (n) => {
        if (n === routerDecl) return false
        if (n === fn) return false
        if (n.type === "Identifier" && n.name === router) {
          const p = n.parent
          if (p?.type === "MemberExpression" && p.property === n && !p.computed) return
          otherUses++
        }
      })
      const hookLine = `const goBack = useGoBack(${fallbackText})${semi}`
      return (fixer) => {
        const fixes = []
        if (asConst) {
          fixes.push(fixer.replaceText(fn, `useGoBack(${fallbackText})`))
          if (otherUses === 0) fixes.push(fixer.removeRange(statementLine(src, routerDecl)))
        } else {
          fixes.push(fixer.replaceText(declParent, "{goBack}"))
          fixes.push(
            otherUses === 0
              ? fixer.replaceText(routerDecl, hookLine)
              : fixer.insertTextAfter(routerDecl, `\n${indentOf(src, routerDecl)}${hookLine}`)
          )
        }
        // Imports: add useGoBack, drop useRouter when nothing uses it any more.
        const imports = program.body.filter((s) => s.type === "ImportDeclaration")
        const routerImport = imports.find(
          (s) => s.source.value === "expo-router" && s.specifiers.some((sp) => sp.local.name === "useRouter")
        )
        const useRouterCount = (src.match(/\buseRouter\b/g) ?? []).length
        if (otherUses === 0 && routerImport && useRouterCount === 2) {
          const spec = routerImport.specifiers.find((sp) => sp.local.name === "useRouter")
          if (routerImport.specifiers.length === 1) fixes.push(fixer.removeRange(statementLine(src, routerImport)))
          else {
            const i = routerImport.specifiers.indexOf(spec)
            const next = routerImport.specifiers[i + 1]
            const prev = routerImport.specifiers[i - 1]
            fixes.push(
              next
                ? fixer.removeRange([range(spec)[0], range(next)[0]])
                : fixer.removeRange([range(prev)[1], range(spec)[1]])
            )
          }
        }
        const aliasImports = imports.filter((s) => s.source.value.startsWith("@/"))
        const anchor = (aliasImports.length > 0 ? aliasImports : imports).at(-1)
        const line = `import { useGoBack } from "@/lib/navigation"${semi}`
        fixes.push(anchor ? fixer.insertTextAfter(anchor, `\n${line}`) : fixer.insertTextBefore(program.body[0], `${line}\n`))
        return fixes
      }
    }
  },
}

/** A statement's range including its line break, for clean removal. */
function statementLine(src, node) {
  let [start, end] = range(node)
  while (start > 0 && (src[start - 1] === " " || src[start - 1] === "\t")) start--
  if (src[end] === "\n") end++
  return [start, end]
}

// ---------------------------------------------------------------------------
// Rule: no-unsupported-intl
// ---------------------------------------------------------------------------

/** Intl APIs Hermes (React Native's engine) does not ship; how to replace each. */
const HERMES_MISSING_INTL = {
  DisplayNames: "keep a lookup table of the names you show (code -> label, as the language list already has) and fall back to the code",
  PluralRules: "pick the form with a small helper (`n === 1 ? one : other` for English, a table per language for others)",
  RelativeTimeFormat: "write a small helper (`${n} days ago`, `in ${n} min`) or show an absolute date with Intl.DateTimeFormat",
  ListFormat: "join with a small helper (`a, b and c`)",
  Segmenter: "split with `Array.from(text)` (code points) or a grapheme-splitter package",
  Locale: "read `getLocales()[0]` from expo-localization (`languageCode`, `regionCode`, `languageTag`)",
  DurationFormat: "format with a small helper (`1 h 5 min`)",
}

/** Is `node` (an `Intl.X` read) guarded by a feature check on the same API? */
function isFeatureChecked(node, text) {
  for (let p = node.parent, child = node; p; child = p, p = p.parent) {
    if (p.type === "UnaryExpression" && p.operator === "typeof") return true
    if (p.type === "LogicalExpression" && p.right === child && text(p.left).includes(text(node))) return true
    if ((p.type === "IfStatement" || p.type === "ConditionalExpression") && p.test !== child && text(p.test).includes(text(node))) return true
    if (p.type === "BinaryExpression" && p.operator === "in") return true
  }
  return false
}

const noUnsupportedIntl = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Intl.DisplayNames, PluralRules, RelativeTimeFormat, ListFormat, Segmenter and Locale do not exist in Hermes, so React Native code using them throws.",
    },
  },
  create(context) {
    if (!isNative(context.filename) || /\.web\.[cm]?[jt]sx?$/.test(context.filename)) return {}
    const src = context.sourceCode.getText()
    const text = (n) => src.slice(...range(n))
    return {
      MemberExpression(node) {
        if (node.computed || node.object.type !== "Identifier" || node.object.name !== "Intl") return
        const api = node.property.name
        const fix = HERMES_MISSING_INTL[api]
        if (!fix || isFeatureChecked(node, text)) return
        const atModuleLevel = !nearestFunction(node)
        context.report({
          node,
          message:
            `\`Intl.${api}\` does not exist in Hermes, the JavaScript engine of this app on iOS and Android (it ships only Intl.Collator, DateTimeFormat and NumberFormat), ` +
            `so this throws \`TypeError: undefined is not a constructor\`${atModuleLevel ? " when the module loads, which crashes the app on launch" : ""}. ` +
            "It works in Node, in the browser and on Expo web, so tests and the web build do not catch it. " +
            `Fix: ${fix}.`,
        })
      },
    }
  },
}

// ---------------------------------------------------------------------------
// Rule: no-utc-date-key
// ---------------------------------------------------------------------------

const noUtcDateKey = {
  meta: {
    type: "problem",
    docs: {
      description:
        "toISOString().slice(0, 10) is the UTC date, not the user's day. Build day keys from getFullYear/getMonth/getDate.",
    },
  },
  create(context) {
    function report(node) {
      context.report({
        node,
        message:
          "`toISOString()` is in UTC, so cutting the date off it gives the UTC day, not the user's: in UTC+7 before 07:00 (or in the Americas in the evening) it is yesterday's or tomorrow's key, and items are saved to or shown on the wrong day. " +
          "Fix: build the key from local fields, once, in a shared helper, e.g. " +
          '`export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`` in `lib/dates.ts`, ' +
          "and use it wherever a day key is made or compared. Keep `toISOString()` only for full UTC timestamps (sent to a server, sorted).",
      })
    }
    const isIso = (n) => isCall(n, null, "toISOString")
    return {
      CallExpression(node) {
        const callee = node.callee
        if (callee.type !== "MemberExpression" || !isIso(callee.object)) return
        const method = callee.property.name
        const [a, b] = node.arguments
        if ((method === "slice" || method === "substring" || method === "substr") && a?.value === 0 && b?.value === 10) {
          report(node)
          return
        }
        // toISOString().split("T")[0]
        if (method === "split" && a?.value === "T") {
          const p = node.parent
          if (p?.type === "MemberExpression" && p.object === node && p.computed && p.property.value === 0) report(p)
        }
      },
    }
  },
}

// ---------------------------------------------------------------------------
// Rule: no-focus-in-effect
// ---------------------------------------------------------------------------

const noFocusInEffect = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Calling ref.current.focus() from an effect races the native mount of the input (it crashed opening a form sheet). Use the autoFocus prop.",
    },
  },
  create(context) {
    if (!isNative(context.filename)) return {}
    const src = context.sourceCode.getText()
    return {
      CallExpression(node) {
        const callee = node.callee
        if (callee.type !== "MemberExpression" || callee.computed || callee.property.name !== "focus") return
        const target = callee.object
        if (target.type !== "MemberExpression" || target.property.name !== "current") return
        // Inside an effect callback (possibly nested in a frame/timer retry).
        let effect = null
        let viaTimer = false
        for (let p = node.parent; p; p = p.parent) {
          if (isFunction(p) && EFFECT_HOOKS.has(hookName(p.parent)) && p.parent.arguments[0] === p) {
            effect = p.parent
            break
          }
          if (isFunction(p) && functionKind(p)) break
        }
        if (!effect) return
        walk(effect.arguments[0], (n) => {
          if (n.type === "CallExpression" && TIMERS.has(globalCallName(n))) viaTimer = true
        })
        // Mount-time focus: no deps, empty deps, or a frame/timer retry. An
        // effect that refocuses an input that is already up (deps on a
        // state change) does not race a mount.
        const deps = effect.arguments[1]
        const onMount = !deps || (deps.type === "ArrayExpression" && deps.elements.length === 0)
        if (!onMount && !viaTimer) return
        const ref = src.slice(...range(target.object))
        context.report({
          node: callee.property,
          message:
            `\`${ref}.current.focus()\` runs from \`${hookName(effect)}\`, racing the native mount of the input: when the input is inside a sheet, modal or portal that is still mounting, ` +
            "the focus command reaches a native view that is not there yet (on the Today app it crashed in React Native's dispatchCommand, EXC_BAD_ACCESS, opening a form sheet), and frame/timer retries only make the race rarer. " +
            "Fix: pass `autoFocus` to the input instead (e.g. `autoFocus={!editing}` on `<Input>` / `TextInput`), so it focuses as it mounts, and delete this effect (and the ref, if nothing else uses it). " +
            "To focus later because the user did something, call `focus()` in that event handler.",
        })
      },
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
    "pointer-events-in-style": pointerEventsInStyle,
    "prefer-ui-components": preferUiComponents,
    "no-hardcoded-color": noHardcodedColor,
    "no-skia-path-mutation": noSkiaPathMutation,
    "use-go-back": useGoBack,
    "no-unsupported-intl": noUnsupportedIntl,
    "no-utc-date-key": noUtcDateKey,
    "no-focus-in-effect": noFocusInEffect,
  },
}

/** Rules for React Native / Expo projects (SSR-only rules left out). */
export const expoRules = {
  "react-autofix/no-random-in-render": "error",
  "react-autofix/effect-event-for-listeners": "error",
  "react-autofix/legend-list-recycle-items": "error",
  "react-autofix/no-effect-in-component": "error",
  "react-autofix/no-timer-in-component": "error",
  "react-autofix/pointer-events-in-style": "error",
  "react-autofix/prefer-ui-components": "error",
  "react-autofix/no-hardcoded-color": "error",
  "react-autofix/no-skia-path-mutation": "error",
  "react-autofix/use-go-back": "error",
  "react-autofix/no-unsupported-intl": "error",
  "react-autofix/no-utc-date-key": "error",
  "react-autofix/no-focus-in-effect": "error",
}

/** Recommended config for web (TanStack Start) projects: every web rule as an error. */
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
