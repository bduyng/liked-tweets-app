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
              "Math.random() in render causes a hydration mismatch. Derive the value from React.useId().",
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
          "Math.random() in a render-time initialiser causes a hydration mismatch. Derive the value from React.useId()."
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

          const message = `"${dep.name}" is only called from a callback inside this effect, so listing it as a dependency re-subscribes the effect whenever it changes. Read it through useEffectEvent.`
          const statement = node.parent
          if (
            statement?.type !== "ExpressionStatement" ||
            !supportsEffectEvent(context.filename)
          ) {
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
// ---------------------------------------------------------------------------

const legendListRecycleItems = {
  meta: {
    type: "suggestion",
    fixable: "code",
    docs: {
      description:
        "Legend List warns on every load when recycleItems is unset. Set it explicitly; false is the safe choice for rows that hold state.",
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
        const hasProp = node.attributes.some(
          (a) => a.type === "JSXSpreadAttribute" || a.name?.name === "recycleItems"
        )
        if (hasProp) return
        context.report({
          node,
          message:
            "Set recycleItems explicitly on LegendList (false keeps each row's own state; true only for stateless rows).",
          fix: (fixer) => fixer.insertTextAfter(node.name, " recycleItems={false}"),
        })
      },
    }
  },
}

// ---------------------------------------------------------------------------
// Rule: server-fn-validator (report only: a schema cannot be guessed)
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

        const validator = links.find(
          (l) => l.name === "validator" || l.name === "inputValidator"
        )
        if (validator) {
          if (isIdentityFn(validator.call.arguments[0])) {
            context.report({
              node: validator.call.arguments[0],
              message:
                "This validator only casts its input. Parse `unknown` and check each field instead.",
            })
          }
          return
        }

        const handler = node.arguments[0]
        if (!isFunction(handler) || handler.params.length === 0) return
        const param = handler.params[0]
        let readsData = false
        if (param.type === "ObjectPattern") {
          readsData = param.properties.some((p) => p.key?.name === "data")
        } else if (param.type === "Identifier") {
          walk(handler.body, (n) => {
            if (
              n.type === "MemberExpression" &&
              n.object.type === "Identifier" &&
              n.object.name === param.name &&
              n.property.name === "data"
            ) {
              readsData = true
            }
          })
        }
        if (!readsData) return
        context.report({
          node: callee.property,
          message:
            "This server function reads `data` without a validator, so it trusts network input. Add .validator(parse) with parse(input: unknown).",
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
          "These awaits do not depend on each other, so the loader waits for each in turn. Run them together with Promise.all.",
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

export default {
  meta: { name: "react-autofix" },
  rules: {
    "no-random-in-render": noRandomInRender,
    "effect-event-for-listeners": effectEventForListeners,
    "legend-list-recycle-items": legendListRecycleItems,
    "server-fn-validator": serverFnValidator,
    "parallel-loader-awaits": parallelLoaderAwaits,
  },
}

/** Recommended config: every rule as an error. */
export const recommendedRules = {
  "react-autofix/no-random-in-render": "error",
  "react-autofix/effect-event-for-listeners": "error",
  "react-autofix/legend-list-recycle-items": "error",
  "react-autofix/server-fn-validator": "error",
  "react-autofix/parallel-loader-awaits": "error",
}
