import type { Payload, Where } from 'payload'

import { groupMembership, inGroup, type Child, type GroupRule } from './core/index.js'
import type { BrowserOptions, Described } from './types.js'

type Lean = Record<string, unknown> & { _id: unknown }
type Model = {
  find: (q: object, projection?: object) => { lean: () => Promise<Lean[]> }
  findOne: (q: object) => { lean: () => Promise<Lean | null> }
  aggregate: <T>(pipeline: object[]) => Promise<T[]>
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const depthOf = (path: string) => (path ? path.split('/').length : 0)

/** The collection's raw model: one aggregation counts every child's leaves at once (MongoDB adapter). */
function modelOf(payload: Payload, slug: string): Model {
  const model = (payload.db as unknown as { collections?: Record<string, Model> }).collections?.[slug]
  if (!model) throw new Error(`Nested Docs Browser needs the MongoDB adapter and a collection "${slug}".`)
  return model
}

/**
 * Small per-process cache; cleared when the collection or the groups change. It holds at most `CACHE_MAX` entries
 * (the oldest goes first) and never keeps a miss, so requests for made-up paths can't make it grow.
 */
export const CACHE_MAX = 500
const cache = new Map<string, { at: number; value: unknown }>()
const identities = new WeakMap<object, number>()
let nextIdentity = 0

function identity(value: object): number {
  const existing = identities.get(value)
  if (existing !== undefined) return existing
  const id = ++nextIdentity
  identities.set(value, id)
  return id
}

function cacheValue(value: unknown): unknown {
  if (value === null) return null
  if (typeof value === 'function') return ['function', identity(value)]
  if (typeof value !== 'object') return [typeof value, String(value)]
  if (value instanceof RegExp) return ['regexp', value.source, value.flags]
  if (value instanceof Date) return ['date', value.getTime()]
  if (Array.isArray(value)) return ['array', value.map(cacheValue)]
  const prototype = Object.getPrototypeOf(value)
  const kind = prototype === Object.prototype || prototype === null ? 'object' : identity(value)
  // MongoDB compares embedded documents in field order.
  return [kind, Object.entries(value).map(([key, part]) => [key, cacheValue(part)])]
}

function browseKey(kind: string, payload: Payload, o: BrowserOptions, target?: string): string {
  const { collection, pathField, labelField, levelField, leaf, hideByDefault, filter, describe, href, rootLabel } = o
  const groupSlug = (o.groups && o.groups.slug) || 'nested-groups'
  const options = { collection, pathField, labelField, levelField, leaf, hideByDefault, filter, describe, href, rootLabel, groupSlug }
  return kind + ':' + JSON.stringify([identity(payload), target, cacheValue(options)])
}

const withFilter = (o: BrowserOptions, ...constraints: object[]) => {
  const clauses = o.filter ? [o.filter, ...constraints] : constraints
  return clauses.length === 1 ? clauses[0]! : { $and: clauses }
}

export const clearBrowseCache = () => cache.clear()
/** How many entries the cache holds now (for tests and monitoring). */
export const browseCacheSize = () => cache.size
export async function cached<T>(key: string, ttlMs: number, make: () => Promise<T>, keep: (value: T) => boolean = () => true): Promise<T> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < ttlMs) return copyOf(hit.value as T)
  const value = await make()
  cache.delete(key)
  if (!keep(value)) return value
  while (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!)
  const stored = cloneOrNull(value)
  if (stored === null) return value
  cache.set(key, { at: Date.now(), value: stored.value })
  return value
}

// Callers get their own copy, so changing a result in place cannot change what later callers receive.
function copyOf<T>(value: T): T {
  return structuredClone(value)
}

// A result that cannot be copied is returned but never cached, so two callers never share one object.
function cloneOrNull<T>(value: T): { value: T } | null {
  try {
    return { value: structuredClone(value) }
  } catch {
    return null
  }
}

const describe = (o: BrowserOptions, doc: Lean): Described => {
  const d = o.describe?.(doc) ?? {}
  return { name: d.name ?? String(doc[o.labelField ?? 'name'] ?? ''), everyday: d.everyday ?? null, image: d.image ?? null, imageAlt: d.imageAlt ?? null, imageMask: Boolean(d.imageMask) }
}

/** The level's kind (for a taxonomy: its rank), for collapsible breadcrumbs. Left out when `levelField` isn't set. */
const levelOf = (o: BrowserOptions, doc: Lean): { level?: unknown } => (o.levelField ? { level: doc[o.levelField] ?? null } : {})

const hides = (o: BrowserOptions) => Boolean(o.hideByDefault && ('notEquals' in o.hideByDefault || 'equals' in o.hideByDefault))
/** Is a document hidden by default? With `notEquals`, anything without the value (missing included) is hidden. */
const isHidden = (o: BrowserOptions, doc: Lean) => {
  const h = o.hideByDefault
  if (!h) return false
  return 'notEquals' in h ? doc[h.field] !== h.notEquals : doc[h.field] === h.equals
}
/** The same test inside an aggregation. */
const hiddenExpr = (o: BrowserOptions) => {
  const h = o.hideByDefault!
  const field = '$' + h.field
  return 'notEquals' in h ? { $ne: [{ $ifNull: [field, null] }, h.notEquals] } : { $eq: [field, h.equals] }
}
const isLeaf = (o: BrowserOptions, doc: Lean) => doc[o.leaf.field] === o.leaf.equals

/**
 * Leaves under each child of `root`, split into shown-by-default and hidden-by-default, leaving out
 * anything under an `exclude` path. One aggregation.
 */
async function leafCounts(o: BrowserOptions, model: Model, root: string, exclude: string[]): Promise<{ shown: Map<string, number>; hidden: Map<string, number> }> {
  const pf = o.pathField ?? 'path'
  const segment = depthOf(root) // index of the child segment in the split path
  const notUnder = exclude.map((e) => ({ [pf]: { $not: new RegExp(`^${escape(e)}(/|$)`) } }))
  const rows = await model.aggregate<{ _id: { child: string; hidden: boolean }; n: number }>([
    { $match: withFilter(o, { [o.leaf.field]: o.leaf.equals }, { [pf]: root ? { $regex: `^${escape(root)}/` } : { $exists: true } }, ...notUnder) },
    { $project: { child: { $arrayElemAt: [{ $split: [`$${pf}`, '/'] }, segment] }, hidden: hides(o) ? hiddenExpr(o) : { $literal: false } } },
    { $group: { _id: { child: '$child', hidden: '$hidden' }, n: { $sum: 1 } } },
  ])
  const shown = new Map<string, number>()
  const hidden = new Map<string, number>()
  for (const r of rows) (r._id.hidden ? hidden : shown).set(r._id.child, r.n)
  return { shown, hidden }
}

/** The direct children of `root` as `Child` records, with their leaf counts. */
async function childrenUnder(payload: Payload, o: BrowserOptions, root: string, exclude: string[] = []): Promise<Child[]> {
  const model = modelOf(payload, o.collection)
  const pf = o.pathField ?? 'path'
  const docs = await model.find(withFilter(o, { [pf]: { $regex: root ? `^${escape(root)}/[^/]+$` : '^[^/]+$' } })).lean()
  const { shown, hidden } = await leafCounts(o, model, root, exclude)
  const seg = depthOf(root)
  return docs
    .filter((d) => !exclude.some((e) => inGroup(String(d[pf]), { include: [e] })))
    .map((d) => {
      const path = String(d[pf])
      const key = path.split('/')[seg]!
      const leaf = isLeaf(o, d)
      const doc = describe(o, d)
      return {
        id: String(d._id),
        name: doc.name,
        everyday: doc.everyday,
        image: doc.image,
        imageAlt: doc.imageAlt,
        imageMask: doc.imageMask,
        path,
        href: o.href ? o.href(path) : null,
        isLeaf: leaf,
        // A leaf counts itself; anything else counts the leaves under it.
        leaves: leaf ? (isHidden(o, d) ? 0 : 1) : (shown.get(key) ?? 0),
        hiddenLeaves: leaf ? (isHidden(o, d) ? 1 : 0) : (hidden.get(key) ?? 0),
        // A leaf follows its own flag. A branch is hidden only when it shows no leaves and is flagged itself or
        // holds only hidden leaves; a branch with leaves to show is never hidden, whatever its own flag says.
        hidden: leaf ? isHidden(o, d) : (shown.get(key) ?? 0) === 0 && (isHidden(o, d) || (hidden.get(key) ?? 0) > 0),
      }
    })
}

export type BrowseResult = {
  node: { path: string; name: string; everyday: string | null; image: string | null; level?: unknown } | null
  /** From the top of the tree down to the node's parent. Each carries `level` when `levelField` is set. */
  ancestors: { path: string; name: string; everyday: string | null; href: string | null; level?: unknown }[]
  children: Child[]
}

/** One level of the tree: the node, its ancestors (for the breadcrumb) and its children with counts. */
export function browse(payload: Payload, o: BrowserOptions, path: string): Promise<BrowseResult> {
  const clean = path.replace(/^\/+|\/+$/g, '')
  return cached(browseKey('node', payload, o, clean), o.cacheMs ?? 300_000, async () => {
    const model = modelOf(payload, o.collection)
    const pf = o.pathField ?? 'path'
    const parts = clean ? clean.split('/') : []
    const prefixes = parts.map((_, i) => parts.slice(0, i + 1).join('/'))
    const docs = prefixes.length ? await model.find(withFilter(o, { [pf]: { $in: prefixes } })).lean() : []
    const byPath = new Map(docs.map((d) => [String(d[pf]), d]))
    const self = clean ? byPath.get(clean) : undefined
    if (clean && !self) return { node: null, ancestors: [], children: [] }
    return {
      node: self ? { path: clean, ...describe(o, self), ...levelOf(o, self) } : { path: '', name: o.rootLabel ?? 'All', everyday: null, image: null },
      ancestors: prefixes.slice(0, -1).flatMap((p) => {
        const d = byPath.get(p)
        if (!d) return []
        const { name, everyday, image } = describe(o, d)
        return [{ path: p, name, everyday, image, href: o.href ? o.href(p) : null, ...levelOf(o, d) }]
      }),
      children: await childrenUnder(payload, o, clean),
    }
  }, (r) => r.node !== null)
}

export type Group = { id: string; name: string; description: string | null; image: string | null; order: number; rule: GroupRule }

/** The saved everyday groups, with their rules as paths. `where` limits them to the groups it matches (Payload refuses a query on a field that doesn't exist). */
export async function groups(payload: Payload, o: BrowserOptions, where?: Where): Promise<Group[]> {
  return (await groupsWithAllExcludes(payload, o, where)).map(showable)
}

type Counted = Group & { allExclude: string[] }

// Counting needs every excluded path, but visitors only see excluded paths that pass the filter.
const showable = ({ allExclude: _hidden, ...group }: Counted): Group => group

async function groupsWithAllExcludes(payload: Payload, o: BrowserOptions, where?: Where): Promise<Counted[]> {
  const slug = (o.groups && o.groups.slug) || 'nested-groups'
  const pf = o.pathField ?? 'path'
  const { docs } = await payload.find({ collection: slug as never, depth: 1, limit: 500, sort: 'order', overrideAccess: true, pagination: false, ...(where ? { where } : {}) })
  const saved = docs as unknown as Record<string, unknown>[]
  const idOf = (v: unknown) => v && typeof v === 'object' ? (v as { id?: unknown }).id : v
  const relationIds = (values: unknown) => ((values as unknown[]) ?? []).map(idOf).filter((id) => id != null)
  const resolvePaths = async (field: 'include' | 'exclude', filtered: boolean) => {
    const ids = [...new Set(saved.flatMap((g) => relationIds(g[field])))]
    const constraint = { _id: { $in: ids } }
    // An exclusion still applies when the caller's filter hides the excluded branch itself.
    const query = filtered ? withFilter(o, constraint) : constraint
    const taxa = ids.length ? await modelOf(payload, o.collection).find(query, { [pf]: 1 }).lean() : []
    const byId = new Map(taxa.map((doc) => [String(doc._id), String(doc[pf] ?? '')]))
    return (values: unknown) => relationIds(values).map((id) => byId.get(String(id)) ?? '').filter(Boolean)
  }
  const [includePaths, excludePaths, shownExcludePaths] = await Promise.all([resolvePaths('include', true), resolvePaths('exclude', false), resolvePaths('exclude', true)])
  const includeRoots = (values: unknown) => {
    const paths = [...new Set(includePaths(values))]
    return paths.filter((path) => !paths.some((other) => path.startsWith(other + '/')))
  }
  return saved.map((g) => ({
    id: String(g.id),
    name: String(g.name ?? ''),
    description: (g.description as string | null) ?? null,
    image: (g.image && typeof g.image === 'object' ? ((g.image as { url?: string }).url ?? null) : (g.imageUrl as string | null)) ?? null,
    order: Number(g.order ?? 0),
    rule: { include: includeRoots(g.include), exclude: shownExcludePaths(g.exclude) },
    allExclude: excludePaths(g.exclude),
  }))
}

/** Every group with its leaf counts, for the landing page. */
export function groupsOverview(payload: Payload, o: BrowserOptions): Promise<(Group & { leaves: number; hiddenLeaves: number })[]> {
  return cached(browseKey('groups', payload, o), o.cacheMs ?? 300_000, async () => {
    const model = modelOf(payload, o.collection)
    const pf = o.pathField ?? 'path'
    const under = (path: string) => new RegExp(`^${escape(path)}(/|$)`)
    const out = []
    for (const g of await groupsWithAllExcludes(payload, o)) {
      const counts = g.rule.include.length ? await model.aggregate<{ _id: boolean; n: number }>([
        { $match: withFilter(o, { [o.leaf.field]: o.leaf.equals }, {
          [pf]: { $in: g.rule.include.map(under), $nin: g.allExclude.map(under) },
        }) },
        { $group: { _id: hides(o) ? { $cond: [hiddenExpr(o), true, false] } : { $literal: false }, n: { $sum: 1 } } },
      ]) : []
      out.push({ ...showable(g), leaves: counts.find((row) => !row._id)?.n ?? 0, hiddenLeaves: counts.find((row) => row._id)?.n ?? 0 })
    }
    return out
  })
}

/** A group's page: the children of each included branch, minus excluded branches, merged. */
export function browseGroup(payload: Payload, o: BrowserOptions, id: string): Promise<{ group: Group; children: Child[] } | null> {
  return cached(browseKey('group', payload, o, id), o.cacheMs ?? 300_000, async () => {
    const counted = (await groupsWithAllExcludes(payload, o)).find((g) => g.id === id)
    if (!counted) return null
    const group = showable(counted)
    const children = new Map<string, Child>()
    for (const root of group.rule.include) {
      for (const child of await childrenUnder(payload, o, root, counted.allExclude)) children.set(child.id, child)
    }
    return { group, children: [...children.values()] }
  }, (r) => r !== null)
}

/**
 * For curators: leaves under `scope` that are in no group, or in more than one. With `where` (a curator whose groups
 * `update` rule answers with a query), only the groups it matches count, so "none" means none of those groups.
 */
export async function groupCheck(payload: Payload, o: BrowserOptions, scope?: string, where?: Where) {
  const model = modelOf(payload, o.collection)
  const pf = o.pathField ?? 'path'
  const constraints: object[] = [{ [o.leaf.field]: o.leaf.equals }]
  if (scope) constraints.push({ [pf]: { $regex: `^${escape(scope)}/` } })
  const leaves = await model.find(withFilter(o, ...constraints), { [pf]: 1 }).lean()
  // Membership counts every excluded branch, including ones the filter hides from visitors.
  const gs = (await groupsWithAllExcludes(payload, o, where)).map((g) => ({ ...showable(g), rule: { ...g.rule, exclude: g.allExclude } }))
  const m = groupMembership(leaves.map((l) => String(l[pf])), gs, scope)
  return { checked: leaves.length, groups: gs.length, none: m.none, several: m.several }
}
