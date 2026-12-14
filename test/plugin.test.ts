import { mongooseAdapter } from '@payloadcms/db-mongodb'
import { MongoMemoryReplSet } from 'mongodb-memory-server'
import { buildConfig, getPayload, type Config, type Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { browse, browseCacheSize, browseGroup, CACHE_MAX, clearBrowseCache, groupCheck, groupsOverview, nestedDocsBrowser, presentChildren, type BrowserOptions } from '../src/index.js'
import { cached } from '../src/browse.js'

/**
 * A made-up slice of a reptile taxonomy, shaped like a real one: a materialized path, a rank, and an
 * `extant` flag where fossils are "extinct". Mosasauridae is a fossil family; Adocidae has no species.
 */
let payload: Payload
let mongo: MongoMemoryReplSet
const opts: BrowserOptions = {
  collection: 'taxa',
  leaf: { field: 'rank', equals: 'species' },
  hideByDefault: { field: 'extant', equals: 'extinct', label: 'fossil' },
  describe: (d) => ({ name: String(d.name), everyday: (d.common as string) ?? null }),
  href: (p) => `/taxa/${p}`,
  rootLabel: 'Reptiles',
  groups: { access: { create: () => true, update: () => true, delete: () => true } },
}
const ids: Record<string, string> = {}
const T = [
  ['reptilia', 'Reptilia', 'class'],
  ['reptilia/squamata', 'Squamata', 'order'],
  ['reptilia/squamata/agamidae', 'Agamidae', 'family', 'Agamas'],
  ['reptilia/squamata/agamidae/pogona', 'Pogona', 'genus'],
  ['reptilia/squamata/agamidae/pogona/vitticeps', 'Pogona vitticeps', 'species', 'Central bearded dragon'],
  ['reptilia/squamata/agamidae/pogona/barbata', 'Pogona barbata', 'species'],
  ['reptilia/squamata/colubridae', 'Colubridae', 'family', 'Colubrids'],
  ['reptilia/squamata/colubridae/pantherophis', 'Pantherophis', 'genus'],
  ['reptilia/squamata/colubridae/pantherophis/guttatus', 'Pantherophis guttatus', 'species', 'Corn snake'],
  ['reptilia/squamata/gekkonidae', 'Gekkonidae', 'family'],
  ['reptilia/squamata/gekkonidae/gekko', 'Gekko', 'genus'],
  ['reptilia/squamata/gekkonidae/gekko/gecko', 'Gekko gecko', 'species', 'Tokay'],
  ['reptilia/squamata/dibamidae', 'Dibamidae', 'family'],
  ['reptilia/squamata/dibamidae/dibamus', 'Dibamus', 'genus'],
  ['reptilia/squamata/dibamidae/dibamus/novaeguineae', 'Dibamus novaeguineae', 'species'],
  ['reptilia/squamata/mosasauridae', 'Mosasauridae', 'family'],
  ['reptilia/squamata/mosasauridae/mosasaurus', 'Mosasaurus', 'genus'],
  ['reptilia/squamata/mosasauridae/mosasaurus/hoffmannii', 'Mosasaurus hoffmannii', 'species', null, 'extinct'],
  ['reptilia/squamata/adocidae', 'Adocidae', 'family'],
  ['reptilia/testudines', 'Testudines', 'order'],
  ['reptilia/testudines/testudinidae', 'Testudinidae', 'family', 'Tortoises'],
  ['reptilia/testudines/testudinidae/chelonoidis', 'Chelonoidis', 'genus'],
  ['reptilia/testudines/testudinidae/chelonoidis/carbonarius', 'Chelonoidis carbonarius', 'species', 'Red-footed tortoise'],
] as const

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } })
  payload = await getPayload({
    config: await buildConfig({
      secret: 'test-secret-not-for-production',
      telemetry: false,
      typescript: { autoGenerate: false },
      db: mongooseAdapter({ url: mongo.getUri('ndb'), ensureIndexes: true }),
      collections: [
        { slug: 'users', auth: true, fields: [] },
        {
          slug: 'taxa',
          access: { read: () => true },
          fields: [
            { name: 'name', type: 'text' },
            { name: 'common', type: 'text' },
            { name: 'rank', type: 'text' },
            { name: 'path', type: 'text', index: true },
            { name: 'extant', type: 'text' },
          ],
        },
      ],
      plugins: [nestedDocsBrowser(opts)],
    }),
  })
  for (const [path, name, rank, common, extant] of T) ids[path] = String((await payload.create({ collection: 'taxa', data: { path, name, rank, common: common ?? null, extant: extant ?? 'living' } as never })).id)
  const g = (name: string, order: number, include: string[], exclude: string[] = []) => payload.create({ collection: 'nested-groups' as never, data: { name, order, include: include.map((p) => ids[p]), exclude: exclude.map((p) => ids[p]) } as never })
  await g('Snakes', 1, ['reptilia/squamata/colubridae'])
  await g('Lizards', 2, ['reptilia/squamata'], ['reptilia/squamata/colubridae', 'reptilia/squamata/gekkonidae', 'reptilia/squamata/dibamidae'])
  await g('Geckos', 3, ['reptilia/squamata/gekkonidae'])
  await g('Tortoises', 4, ['reptilia/testudines/testudinidae'])
}, 120_000)

afterAll(async () => {
  clearBrowseCache()
  try {
    await payload?.destroy()
  } finally {
    await mongo?.stop()
  }
})

describe('one level of the tree', () => {
  it('lists the children with live counts from one aggregation, the breadcrumb and everyday names', async () => {
    const r = await browse(payload, opts, 'reptilia/squamata')
    expect(r.node).toMatchObject({ name: 'Squamata', path: 'reptilia/squamata' })
    expect(r.ancestors).toEqual([{ path: 'reptilia', name: 'Reptilia', everyday: null, image: null, href: '/taxa/reptilia' }])
    const by = Object.fromEntries(r.children.map((c) => [c.name, c]))
    expect(by.Agamidae).toMatchObject({ everyday: 'Agamas', leaves: 2, hiddenLeaves: 0, hidden: false, href: '/taxa/reptilia/squamata/agamidae' })
    expect(by.Colubridae!.leaves).toBe(1)
    // A family of fossils only is hidden by default; a family with no species shows as empty.
    expect(by.Mosasauridae).toMatchObject({ leaves: 0, hiddenLeaves: 1, hidden: true })
    expect(by.Adocidae).toMatchObject({ leaves: 0, hiddenLeaves: 0, hidden: false })
    const p = presentChildren(r.children)
    expect([...p.first, ...p.rest].map((c) => c.name)).toEqual(['Agamidae', 'Colubridae', 'Dibamidae', 'Gekkonidae'])
    expect(p.empty.map((c) => c.name)).toEqual(['Adocidae'])
    expect(p.hidden.map((c) => c.name)).toEqual(['Mosasauridae'])
  })

  it('marks species as leaves, a fossil species as hidden, and answers the top and unknown paths', async () => {
    const genus = await browse(payload, opts, 'reptilia/squamata/mosasauridae/mosasaurus')
    expect(genus.children).toEqual([expect.objectContaining({ name: 'Mosasaurus hoffmannii', isLeaf: true, leaves: 0, hiddenLeaves: 1, hidden: true })])
    const top = await browse(payload, opts, '')
    expect(top.node).toMatchObject({ name: 'Reptiles', path: '' })
    expect(top.children.map((c) => [c.name, c.leaves])).toEqual([['Reptilia', 6]])
    expect((await browse(payload, opts, 'reptilia/nothing-here')).node).toBeNull()
  })

  it('never caches a miss, and holds at most CACHE_MAX entries', async () => {
    clearBrowseCache()
    for (let i = 0; i < 50; i++) await browse(payload, opts, `made-up/${i}/${'x'.repeat(200)}`)
    expect(await browseGroup(payload, opts, 'no-such-group')).toBeNull()
    expect(browseCacheSize()).toBe(0)
    await browse(payload, opts, 'reptilia')
    expect(browseCacheSize()).toBe(1)
    for (let i = 0; i < CACHE_MAX + 25; i++) await cached(`k${i}`, 60_000, async () => i)
    expect(browseCacheSize()).toBe(CACHE_MAX)
    // The oldest went first: the newest key is still there.
    expect(await cached(`k${CACHE_MAX + 24}`, 60_000, async () => -1)).toBe(CACHE_MAX + 24)
    clearBrowseCache()
  })

  it('returns a result that cannot be copied without caching it, so callers never share it', async () => {
    clearBrowseCache()
    const first = await cached('uncopyable', 60_000, async () => ({ n: 1, fn: () => 1 }))
    expect(first.n).toBe(1)
    expect(typeof first.fn).toBe('function')
    expect(browseCacheSize()).toBe(0)

    const second = await cached('uncopyable', 60_000, async () => ({ n: 2, fn: () => 2 }))
    expect(second.n).toBe(2)
    expect(second).not.toBe(first)

    const copyableFirst = await cached('copyable', 60_000, async () => ({ n: 3 }))
    const copyableSecond = await cached('copyable', 60_000, async () => ({ n: 4 }))
    expect(copyableFirst.n).toBe(3)
    expect(copyableSecond.n).toBe(3)
    expect(copyableSecond).not.toBe(copyableFirst)
    expect(browseCacheSize()).toBe(1)
    clearBrowseCache()
  })
})

describe('everyday groups', () => {
  it('counts each group live: included branches minus excluded ones, fossils counted apart', async () => {
    const all = await groupsOverview(payload, opts)
    expect(all.map((g) => [g.name, g.leaves, g.hiddenLeaves])).toEqual([
      ['Snakes', 1, 0],
      ['Lizards', 2, 1], // Squamata minus snakes, geckos and Dibamidae: the two Pogona, and the fossil mosasaur
      ['Geckos', 1, 0],
      ['Tortoises', 1, 0],
    ])
  })

  it("shows a group's children without the excluded branches", async () => {
    const lizards = (await groupsOverview(payload, opts)).find((g) => g.name === 'Lizards')!
    const r = await browseGroup(payload, opts, lizards.id)
    expect(r!.children.map((c) => c.name).sort()).toEqual(['Adocidae', 'Agamidae', 'Mosasauridae'])
  })

  it('lists species in no group and species in two, for curators', async () => {
    const check = await groupCheck(payload, opts, 'reptilia/squamata')
    expect(check.checked).toBe(6)
    expect(check.none).toEqual(['reptilia/squamata/dibamidae/dibamus/novaeguineae'])
    expect(check.several).toEqual([])
  })
})

describe('showing only what is confirmed (notEquals)', () => {
  it('hides everything without the value, including unknown and missing, and counts it apart', async () => {
    const only: BrowserOptions = { ...opts, hideByDefault: { field: 'extant', notEquals: 'living' }, cacheMs: 0 }
    // One bearded dragon marked unknown: under "only living" it moves behind the switch, like the fossil.
    await payload.update({ collection: 'taxa', id: ids['reptilia/squamata/agamidae/pogona/barbata']!, data: { extant: 'unknown' } as never })
    const r = await browse(payload, only, 'reptilia/squamata')
    const by = Object.fromEntries(r.children.map((c) => [c.name, c]))
    expect(by.Agamidae).toMatchObject({ leaves: 1, hiddenLeaves: 1 })
    expect(by.Mosasauridae).toMatchObject({ leaves: 0, hiddenLeaves: 1, hidden: true })
    // Family records aren't marked living themselves, but a family with living species is never hidden.
    expect(by.Agamidae!.hidden).toBe(false)
    expect(by.Colubridae).toMatchObject({ leaves: 1, hidden: false })
    // A family with no species at all is empty, not hidden, so it's still listed in its own fold.
    expect(by.Adocidae).toMatchObject({ leaves: 0, hiddenLeaves: 0 })
    await payload.update({ collection: 'taxa', id: ids['reptilia/squamata/agamidae/pogona/barbata']!, data: { extant: 'living' } as never })
  })
})

describe('the endpoints and the cache', () => {
  const get = (path: string) => fetchEndpoint(path)
  async function fetchEndpoint(path: string): Promise<Response> {
    const url = new URL(`http://test.local/api${path}`)
    const ep = payload.config.endpoints.find((e) => {
      const pattern = new RegExp(`^${e.path.replace(/:[a-z]+/g, '[^/]+')}$`)
      return e.method === 'get' && pattern.test(url.pathname.slice(4))
    })!
    const id = /groups\/([^/]+)$/.exec(url.pathname)?.[1]
    return ep.handler({ url: url.toString(), payload, routeParams: id ? { id } : {} } as never) as Promise<Response>
  }

  it('answers a level, a missing level, the groups and a group', async () => {
    const level = await get('/nested-docs-browser/taxa?path=reptilia/testudines')
    expect(level.status).toBe(200)
    expect(((await level.json()) as { children: { name: string }[] }).children.map((c) => c.name)).toEqual(['Testudinidae'])
    expect((await get('/nested-docs-browser/taxa?path=reptilia/none')).status).toBe(404)
    const groups = (await (await get('/nested-docs-browser/taxa/groups')).json()) as { groups: { id: string; name: string }[] }
    expect(groups.groups).toHaveLength(4)
    expect((await get(`/nested-docs-browser/taxa/groups/${groups.groups[0]!.id}`)).status).toBe(200)
  })

  it('refuses the curator check without permission, and refreshes counts when the tree changes', async () => {
    // A plugin instance whose groups can't be changed by anyone refuses the check.
    const strict = (await nestedDocsBrowser({ ...opts, groups: {} })({ collections: [{ slug: 'taxa', fields: [] }] } as unknown as Config)) as unknown as { endpoints: { path: string; handler: (req: unknown) => Promise<Response> }[] }
    const check = strict.endpoints.find((e) => e.path.endsWith('groups-check'))!
    expect((await check.handler({ url: 'http://x/api', payload })).status).toBe(403)

    const before = (await browse(payload, opts, 'reptilia/testudines')).children[0]!.leaves
    await payload.create({ collection: 'taxa', data: { path: 'reptilia/testudines/testudinidae/chelonoidis/denticulatus', name: 'Chelonoidis denticulatus', rank: 'species', extant: 'living' } as never })
    expect((await browse(payload, opts, 'reptilia/testudines')).children[0]!.leaves).toBe(before + 1)
  })
})

describe('only an exact true, or a query that is applied', () => {
  type Built = { endpoints: { path: string; handler: (req: unknown) => Promise<Response> }[] }
  const build = (o: BrowserOptions) => nestedDocsBrowser(o)({ collections: [{ slug: 'taxa', fields: [] }] } as unknown as Config) as unknown as Built
  const handler = (b: Built, end: string) => b.endpoints.find((e) => e.path.endsWith(end))!.handler
  const NOT_TRUE: [string, () => unknown][] = [
    ['1', () => 1],
    ["'yes'", () => 'yes'],
    ['an object', () => ({ ok: false })],
    ['a resolved object', async () => ({})],
    ['a thrown error', () => {
      throw new Error('rules store down')
    }],
    ['a rejected promise', async () => {
      throw new Error('rules store down')
    }],
  ]

  it('opens the browse endpoints only when access answers exactly true, and refuses a throw with 403', async () => {
    const groupsId = (await groupsOverview(payload, opts))[0]!.id
    const calls = (b: Built) => [
      handler(b, '/taxa')({ url: 'http://x/api/nested-docs-browser/taxa?path=reptilia', payload, routeParams: {} }),
      handler(b, '/groups')({ url: 'http://x/api/nested-docs-browser/taxa/groups', payload, routeParams: {} }),
      handler(b, '/groups/:id')({ url: `http://x/api/nested-docs-browser/taxa/groups/${groupsId}`, payload, routeParams: { id: groupsId } }),
    ]
    for (const [what, answer] of NOT_TRUE)
      for (const res of await Promise.all(calls(build({ ...opts, access: answer as never })))) expect(res.status, what).toBe(403)
    for (const res of await Promise.all(calls(build({ ...opts, access: () => true })))) expect(res.status).toBe(200)
  })

  it('checks browse access before applying the curator update rule', async () => {
    const req = { url: 'http://x/api/nested-docs-browser/taxa/groups-check?scope=reptilia/squamata', payload, user: null }
    for (const [rule, count] of [[{ name: { equals: 'Snakes' } }, 1], [true, 4]] as const) {
      const update = vi.fn(() => rule)
      const check = (allow: boolean) => handler(build({ ...opts, access: () => allow, groups: { access: { update } } }), 'groups-check')(req)
      const refused = await check(false)
      expect(refused.status).toBe(403)
      expect(await refused.json()).toEqual({ errors: [{ message: 'Not allowed.' }] })
      expect(update).not.toHaveBeenCalled()
      const allowed = await check(true)
      expect(allowed.status).toBe(200)
      expect(await allowed.json()).toMatchObject({ groups: count, checked: 6 })
      expect(update).toHaveBeenCalledOnce()
    }
  })

  it('refuses the curator check on a truthy or failing update rule, and limits it to the groups a query matches', async () => {
    const check = async (update: unknown) => {
      const b = build({ ...opts, groups: { access: { update: update as never } } })
      return handler(b, 'groups-check')({ url: 'http://x/api/nested-docs-browser/taxa/groups-check?scope=reptilia/squamata', payload, routeParams: {} })
    }
    for (const [what, answer] of NOT_TRUE) expect((await check(answer)).status, what).toBe(403)

    // A query: only the groups it matches count. Here only Snakes, so every squamate but the corn snake is in none.
    const scoped = await check(() => ({ name: { equals: 'Snakes' } }))
    expect(scoped.status).toBe(200)
    const s = (await scoped.json()) as { groups: number; checked: number; none: string[]; several: string[] }
    expect(s.groups).toBe(1)
    expect(s.none).toHaveLength(s.checked - 1)
    expect(s.none).not.toContain('reptilia/squamata/colubridae/pantherophis/guttatus')

    // A query Payload can't run on the groups is refused, never widened to every group.
    expect((await check(() => ({ notAField: { equals: true } }))).status).toBe(403)
    // A malformed one, which Payload would quietly skip and so match every group, is refused too.
    expect((await check(() => ({ name: false }))).status).toBe(403)
    expect((await check(() => ({ or: [] }))).status).toBe(403)

    const all = (await (await check(() => true)).json()) as { groups: number; none: string[] }
    expect(all.groups).toBe(4)
    expect(all.none).toEqual(['reptilia/squamata/dibamidae/dibamus/novaeguineae'])
  })
})

describe('levels for collapsible breadcrumbs', () => {
  it('sends each ancestor and the node with its level when levelField is set, and nothing extra when it is not', async () => {
    clearBrowseCache()
    const r = await browse(payload, { ...opts, levelField: 'rank' }, 'reptilia/testudines/testudinidae/chelonoidis')
    expect(r.ancestors.map((a) => [a.name, a.level])).toEqual([
      ['Reptilia', 'class'],
      ['Testudines', 'order'],
      ['Testudinidae', 'family'],
    ])
    expect(r.node).toMatchObject({ name: 'Chelonoidis', level: 'genus' })
    clearBrowseCache()
    const plain = await browse(payload, opts, 'reptilia/testudines')
    expect(plain.ancestors[0]).not.toHaveProperty('level')
    clearBrowseCache()
  })
})

describe('security and query boundaries', () => {
  it('isolates all browse caches by filter and Payload instance', async () => {
    const path = 'reptilia/squamata'
    const restricted = { ...opts, filter: { path: { $regex: '^reptilia/testudines' } } }
    const snakes = (await groupsOverview(payload, opts)).find((g) => g.name === 'Snakes')!
    const node = await browse(payload, opts, path)
    const group = await browseGroup(payload, opts, snakes.id)
    expect(node.children.length).toBeGreaterThan(0)
    expect(group?.children).toHaveLength(1)
    expect.soft((await browse(payload, restricted, path)).node).toBeNull()
    expect.soft((await groupsOverview(payload, restricted)).find((g) => g.id === snakes.id)?.leaves).toBe(0)
    expect.soft((await browseGroup(payload, restricted, snakes.id))?.children).toEqual([])

    const other = { db: payload.db, find: async () => ({ docs: [] }) } as unknown as Payload
    expect.soft(await browse(other, opts, path)).not.toBe(node)
    expect.soft(await groupsOverview(other, opts)).toEqual([])
    expect.soft(await browseGroup(other, opts, snakes.id)).toBeNull()
  })

  it('combines caller path and leaf constraints with browse constraints', async () => {
    const path = 'reptilia/squamata'
    const filtered = { ...opts, cacheMs: 0, filter: { path: { $nin: [path + '/colubridae', path + '/agamidae/pogona/barbata'] } } }
    const result = await browse(payload, filtered, path)
    expect.soft(result.children.some((c) => c.name === 'Colubridae')).toBe(false)
    expect.soft(result.children.find((c) => c.name === 'Agamidae')?.leaves).toBe(1)
    expect.soft((await browse(payload, filtered, path + '/colubridae')).node).toBeNull()
    const branches = { ...opts, cacheMs: 0, filter: { rank: { $ne: 'species' } } }
    expect.soft((await browse(payload, branches, path)).children.every((c) => c.leaves + (c.hiddenLeaves ?? 0) === 0)).toBe(true)
    expect.soft((await groupCheck(payload, branches, path)).checked).toBe(0)
  })

  it('keeps group exclusions when the filter hides their roots', async () => {
    const filtered = { ...opts, cacheMs: 0, filter: { name: { $ne: 'Colubridae' } } }
    const overview = await groupsOverview(payload, filtered)
    const snakes = overview.find((g) => g.name === 'Snakes')!
    expect.soft(snakes.rule.include).toEqual([])
    const lizards = overview.find((g) => g.name === 'Lizards')!
    const page = await browseGroup(payload, filtered, lizards.id)
    expect.soft(lizards.rule.exclude).not.toContain('reptilia/squamata/colubridae')
    expect.soft(JSON.stringify([overview, page])).not.toContain('colubridae')
    expect.soft((await groupCheck(payload, filtered, 'reptilia/squamata')).none).toContain('reptilia/squamata/colubridae/pantherophis/guttatus')
    expect.soft(lizards).toMatchObject({ leaves: 2, hiddenLeaves: 1 })
    expect(page!.children.reduce((n, c) => n + c.leaves, 0)).toBe(lizards.leaves)
    expect(page!.children.reduce((n, c) => n + (c.hiddenLeaves ?? 0), 0)).toBe(lizards.hiddenLeaves)
    expect.soft(await browseGroup(payload, filtered, snakes.id)).toMatchObject({ group: { rule: { include: [] } }, children: [] })
  })

  it('counts leaves and lists children once for overlapping includes', async () => {
    const family = 'reptilia/squamata/agamidae'
    const paths = [family, family + '/pogona', family]
    const docs = [{ id: 'overlap', include: paths.map((path) => ({ id: ids[path], path })) }]
    const find = vi.spyOn(payload, 'find').mockResolvedValue({ docs } as unknown as Awaited<ReturnType<Payload['find']>>)
    const options = { ...opts, cacheMs: 0 }
    try {
      const overview = (await groupsOverview(payload, options))[0]!
      expect.soft(overview.leaves).toBe(2)
      const children = (await browseGroup(payload, options, 'overlap'))?.children ?? []
      expect.soft(children.map((c) => c.name)).toEqual(['Pogona'])
      expect(children.reduce((n, c) => n + c.leaves, 0)).toBe(overview.leaves)
    } finally {
      find.mockRestore()
    }
  })

  it('makes saved groups public to read and denies writes unless the site provides a rule', async () => {
    const config = { collections: [{ slug: 'taxa', fields: [] }] } as unknown as Config
    const rules = { create: () => true, update: () => true, delete: () => true }
    const defaults = (await nestedDocsBrowser({ ...opts, groups: {} })(config)).collections!.find((c) => c.slug === 'nested-groups')!.access!
    expect(await defaults.read!({} as never)).toBe(true)
    for (const action of ['create', 'update', 'delete'] as const) expect(await defaults[action]!({} as never), action).toBe(false)

    const configured = (await nestedDocsBrowser({ ...opts, groups: { access: rules } })(config)).collections!.find((c) => c.slug === 'nested-groups')!.access!
    for (const action of ['create', 'update', 'delete'] as const) expect(configured[action], action).toBe(rules[action])
  })

  it('refuses empty curator queries, invalid nested constraints and unknown operators', async () => {
    const find = vi.spyOn(payload, 'find')
    try {
      for (const query of [{}, { and: [{ name: { equals: 'Snakes' } }, {}] }, { name: { unknownOperator: 'Snakes' } }]) {
        const config = await nestedDocsBrowser({ ...opts, groups: { access: { update: () => query as never } } })({} as unknown as Config)
        const check = config.endpoints!.find((e) => e.path.endsWith('groups-check'))!
        const response = await check.handler({ url: 'http://x/api', payload } as never)
        expect(response.status, JSON.stringify(query)).toBe(403)
        expect(find, JSON.stringify(query)).not.toHaveBeenCalled()
      }
    } finally {
      find.mockRestore()
    }
  })

  it('excludes filtered taxa from levels, counts, group children and curator results', async () => {
    const only = { ...opts, cacheMs: 0, filter: { name: { $nin: ['Squamata', 'Dibamidae', 'Dibamus novaeguineae', 'Pogona barbata', 'Gekko'] } } }
    try {
      const parent = await browse(payload, only, 'reptilia')
      expect(parent.children.map((c) => c.name)).toEqual(['Testudines'])
      const family = await browse(payload, only, 'reptilia/squamata/agamidae')
      expect(family.ancestors.map((a) => a.name)).toEqual(['Reptilia'])
      expect(family.children).toEqual([expect.objectContaining({ name: 'Pogona', leaves: 1 })])
      expect(await browse(payload, only, 'reptilia/squamata')).toEqual({ node: null, ancestors: [], children: [] })

      const overview = await groupsOverview(payload, only)
      expect(overview.find((g) => g.name === 'Lizards')?.leaves).toBe(0)
      const geckos = overview.find((g) => g.name === 'Geckos')!
      expect((await browseGroup(payload, only, geckos.id))?.children).toEqual([])

      const result = await groupCheck(payload, only, 'reptilia/squamata')
      expect(result.checked).toBe(4)
      expect(result.none.sort()).toEqual([
        'reptilia/squamata/agamidae/pogona/vitticeps',
        'reptilia/squamata/mosasauridae/mosasaurus/hoffmannii',
      ])
    } finally {
      clearBrowseCache()
    }
  })

  it('counts all children of a level in one MongoDB aggregation', async () => {
    const db = payload.db as unknown as { collections: { taxa: { aggregate: (...args: unknown[]) => unknown } } }
    const aggregate = vi.spyOn(db.collections.taxa, 'aggregate')
    try {
      const result = await browse(payload, { ...opts, cacheMs: 0 }, 'reptilia/squamata')
      expect(result.children).toHaveLength(6)
      expect(aggregate).toHaveBeenCalledTimes(1)
    } finally {
      aggregate.mockRestore()
      clearBrowseCache()
    }
  })

  it('refuses to browse when the MongoDB collection is unavailable', async () => {
    clearBrowseCache()
    try {
      await expect(browse({ db: {} } as unknown as Payload, opts, 'reptilia')).rejects.toThrow('needs the MongoDB adapter and a collection "taxa"')
    } finally {
      clearBrowseCache()
    }
  })

  it('copies cached browse results for each caller', async () => {
    const first = await browse(payload, opts, 'reptilia')
    const original = structuredClone(first)
    first.children.splice(0, 1)
    const next = await browse(payload, opts, 'reptilia')
    expect(next).not.toBe(first)
    expect(next).toEqual(original)
  })

  it('reuses cached data for five minutes and refreshes it at expiry', async () => {
    clearBrowseCache()
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
    const describe = vi.fn(opts.describe)
    const options = { ...opts, describe }
    try {
      const first = await browse(payload, options, 'reptilia')
      expect(describe).toHaveBeenCalled()
      describe.mockClear()
      now.mockReturnValue(300_999)
      expect(await browse(payload, options, 'reptilia')).toEqual(first)
      expect(describe).not.toHaveBeenCalled()
      now.mockReturnValue(301_000)
      expect(await browse(payload, options, 'reptilia')).toEqual(first)
      expect(describe).toHaveBeenCalled()
    } finally {
      now.mockRestore()
      clearBrowseCache()
    }
  })

  it('returns 404 when the group endpoint cannot find the requested group', async () => {
    const endpoint = payload.config.endpoints.find((e) => e.path.endsWith('/groups/:id'))!
    const response = await endpoint.handler({ payload, routeParams: { id: 'no-such-group' } } as never)
    expect(response.status).toBe(404)
  })
})
