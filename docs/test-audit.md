# Test audit

## 2026-12-13: after 0.3.1 (filtered excludes and uncopyable results)

- Promises from 0.3.1: visitors see only excluded paths that pass the filter, while the curator check counts every excluded branch; a result that can't be copied is returned but never cached, so two callers never share one object.
- Covered already: the filtered excludes and the curator count, by `test/plugin.test.ts` (the Colubridae assertions added with the fix).
- Gaps added: the uncopyable result, now covered by `test/plugin.test.ts`, "returns a result that cannot be copied without caching it, so callers never share it", with a copyable control that is cached. It fails when an uncopyable result is cached. 67 tests pass and the typecheck is clean. The test was drafted by Codex, and a session read the diff.
- Gaps skipped: none.

## 2026-12-12: second round

- Added coverage for anonymous curator requests when `access` refuses or allows access, with both a query and `true` from the group update rule.
- Checked that mutating a browse result leaves the next cached result intact and that cache hits return separate objects. The expiry test checks when browse recomputes the result.
- Checked that a filtered-out exclusion still removes its descendants from group totals, that nested includes list and count each leaf once, and that the browser counts overlapping branches and leaves once with fossils off or on.

## 2026-12-12: periodic audit (14 days)

- Promises: README and decisions cover adaptive layouts and thresholds, every record reachable, the hidden-record switch, live MongoDB counts, cache limits and refresh, saved groups and curator checks, direct-read filters and access rules, translation, links, themes and styling, accessible images, and collapsible breadcrumbs. The newest changelog entry is 0.3.0 on 2026-11-15, the date of the prior audit. It adds folding, narrow trails, full structured data, level metadata, and standalone breadcrumb exports. Code also refuses unsupported databases and returns 404 for missing nodes and groups. No money or children's safety features were found.
- Covered:
  - Layouts and thresholds by **test/core.test.ts**: “gallery for a few groups, cards for a moderate level, sections or an index for a big one, species cards at the bottom”. It checks all five choices and a custom threshold.
  - No records lost in the layout plan by **test/core.test.ts**: “puts every child in exactly one place: first, behind Show all, empty, or hidden by default”, “shows the largest first, lists empty records in their own fold, and hides fossils until asked”, and “a big index keeps all 519 genera reachable: 283 with species, 236 empty”. These check the full ID set, order, counts and folds. “skips levels with a single child, but never past a level of leaves” checks the standalone helper.
  - Index, letter list, fossil switch, cards and sections by **test/client.test.tsx**: “a big level gets the index: the largest dozen, how many are shown, and Show all reveals every one”, “the A–Z bar opens one letter in place”, “fossil-only children sit behind a switch that says how many”, “a moderate level gets cards, a small one a gallery, and leaves get cards with no counts”, and “curated sections each show their children, with every child still in Show all at the end”. The cards test checks the summary, gallery links and leaf names. It leaves card-grid expansion and the absence of leaf counts unasserted. The index test counts rows and samples a link. The sections test samples the last child. **test/core.test.ts**: “builds the A–Z bar with unusual first letters grouped under #” checks the buckets.
  - Node, ancestor, child and fossil data by **test/plugin.test.ts**: “lists the children with live counts from one aggregation, the breadcrumb and everyday names”, “marks species as leaves, a fossil species as hidden, and answers the top and unknown paths”, and “hides everything without the value, including unknown and missing, and counts it apart”. The first checks counts and labels. The last changes one species to unknown and checks that living descendants keep their branches visible. A missing leaf status is absent from the fixture.
  - Public browse routes, missing-node 404 and tree change refresh by **test/plugin.test.ts**: “answers a level, a missing level, the groups and a group” and “refuses the curator check without permission, and refreshes counts when the tree changes”. The latter seeds a leaf and checks the count increases. Cache cap and missed paths and groups by “never caches a miss, and holds at most CACHE_MAX entries”. It checks that the newest entry survives the cap. It leaves the oldest entry's eviction unasserted.
  - Browse access by **test/plugin.test.ts**: “opens the browse endpoints only when access answers exactly true, and refuses a throw with 403”. All three handlers get truthy non-booleans, throws and rejections, then a true result. Curator access by “refuses the curator check without permission, and refreshes counts when the tree changes” and “refuses the curator check on a truthy or failing update rule, and limits it to the groups a query matches”. They check 403 for missing permission, errors, truthy non-booleans, malformed and unrunnable queries, one-group results for a valid query, and all-group results for true.
  - Groups include and exclude whole branches by **test/core.test.ts**: “includes a branch minus excluded branches, matching whole path segments only” and “lists paths in no group and paths in two, for a curator”. The latter checks scope and overlap. **test/plugin.test.ts**: “counts each group live: included branches minus excluded ones, fossils counted apart”, “shows a group's children without the excluded branches”, and “lists species in no group and species in two, for curators” check counts, excluded children and ungrouped paths. The plugin fixture has zero overlaps.
  - Copy, styling and images by **test/client.test.tsx**: “every word can be replaced, for translation” checks three labels. “gives every part a stable class and puts state in data attributes” and “adds a site’s classes per element, and leaves everything to the site when unstyled” check sample classes, state, a theme fallback and working unstyled controls. “draws a mask in the theme’s image color, announced by its alt text, or decorative without one” and “unstyled, a mask falls back to a plain picture with its alt text” check image output.
  - Breadcrumb rules by **test/crumbs.test.ts**: “reads the way the site config was agreed: the index page, the first real level, then class, order, family and genus”, “a shorter rule for phones keeps family and genus”, “never loses a level: every crumb is drawn once or sits in exactly one fold”, “a gap of exactly one level shows that level instead of a ‘…’”, “hide mode leaves hidden levels out with no marker”, “picks levels by position or by a function, and matches level names without regard to case”, “always shows the current page when the trail ends with it”, “without a rule, every level shows as before”, and “without index pages, the first crumb is the first real level and always shows”. The tests compare the whole trail or all input positions.
  - Breadcrumb controls by **test/crumbs-client.test.tsx**: “folds hidden levels into a real button that says how many it hides, and lists them as links when opened”, “Escape closes the popover and puts focus back on its button”, “a click outside closes the popover”, “expand mode opens the hidden levels in place and moves focus to the first one”, “hide mode draws no marker at all”, “a narrow rule draws a second, shorter trail for small screens”, and “puts the index page first and folds the levels the site left out; without settings every ancestor shows as before”. They render the standalone export and the embedded trail, inspect wide and narrow markup, and check focus.
  - Full structured data and script safety by **test/crumbs.test.ts**: “lists every level in order, hidden ones included, with absolute links when given an origin” and “a crumb without a link is listed by name only, and a name cannot close the script tag”. **test/crumbs-client.test.tsx**: “structured data lists the full path, hidden levels and the current page included” also checks the rendered script. **test/plugin.test.ts**: “sends each ancestor and the node with its level when levelField is set, and nothing extra when it is not” checks the local API. HTTP uses the same result.
- Gaps added:
  - Public group reads, default write refusals and wiring of site rules now covered by **test/plugin.test.ts**: “makes saved groups public to read and denies writes unless the site provides a rule”.
  - Refusal of empty queries, malformed nested clauses and unknown operators before reading groups now covered by **test/plugin.test.ts**: “refuses empty curator queries, invalid nested constraints and unknown operators”.
  - A taxon name filter on node, ancestry, child, count, group child and curator reads now covered by **test/plugin.test.ts**: “excludes filtered taxa from levels, counts, group children and curator results”.
  - Query count, unsupported database refusal and cache expiry now covered by **test/plugin.test.ts**: “counts all children of a level in one MongoDB aggregation”, “refuses to browse when the MongoDB collection is unavailable”, and “reuses a cached result for five minutes and refreshes it at expiry”.
  - Missing-group 404 now covered by **test/plugin.test.ts**: “returns 404 when the group endpoint cannot find the requested group”.
  - Compact list sorting, custom links, style nonce and external style mode now covered by **test/client.test.tsx**: “sorts the compact list largest first and switches to alphabetical order” and “uses the site link component and supports a stylesheet nonce or an external stylesheet”.
- Gaps skipped (and why): Payload enforces its own CRUD rules after the plugin supplies them. React handles native button activation. MongoDB and Payload own server startup and teardown internals. Trivial getters are covered through their callers. Core overlap uses a positive case, so repeating the same group math in the handler adds little. Layout and text tests sample shared components and tokens. Historical package, license, taxonomy timings and axe results are release or manual records. The design draft's database fallback was superseded by the MongoDB-only decision.
- Cleanup: Core tests create no files or servers. React cleanup unmounts only test renders, including after a failed assertion. The plugin suite owns its replica set and test database. It stops the replica set even if Payload teardown fails, and clears its in-memory cache. Existing fixture edits can last until suite teardown if a test fails. The new spies restore in finally blocks. The MongoDB binary cache may persist across runs. No runtime leftovers could be checked because dependencies were absent.
- Bigger gaps for the lead:
  - Add end-to-end coverage for tenant filters, group writes through Payload, group relationship changes after a rename, and cache refresh on group changes and deletes. Add a missing-status leaf fixture. Check the shared compact list from the card-grid trigger and verify leaf cards omit counts. Check section truncation summaries and complete theme hooks in a real browser.
  - Overlapping group includes can double-count leaves or duplicate children. The `#` index omits empty records with unusual initials, though Show all still lists them.
  - Source review also raised findings that went to the maintainer privately; they are not listed here.

## 2026-11-15: collapsible breadcrumbs

Suite: 29 tests before, 49 after (`npx vitest run`).

| Promise | Test |
| --- | --- |
| The agreed reading for the first site (index page, first real level, class, order, family, genus) and the phone rule | crumbs: "reads the way the site config was agreed…", "a shorter rule for phones…" |
| Nothing lost: every level is drawn once or sits in exactly one fold | crumbs: "never loses a level" |
| A one-level gap shows that level; hide mode draws no marker | crumbs: "a gap of exactly one level…", "hide mode…" |
| Rules by position, by function, by value without regard to case; current page always shows; no rule means no change | crumbs: four tests |
| Structured data: full path in order, absolute links, a name can't close the script tag | crumbs: two tests |
| The … is a real button named with its count, with aria-expanded; the popover lists the hidden links; Escape returns focus; a click outside closes; expand moves focus to the first revealed level | crumbs-client: five tests |
| Narrow trail rendered and hidden by the stylesheet on wide screens; JSON-LD includes hidden levels and the current page | crumbs-client: two tests |
| Inside the browser: leading index page and folding; unchanged without settings | crumbs-client: "the browser with collapsible breadcrumbs…" |
| `levelField` puts `level` on the node and every ancestor, and nothing extra without it | plugin: "levels for collapsible breadcrumbs" |

- **Gaps.** Not yet tried in a real browser: the popover's position, hover opening and the 40rem switch are checked only in jsdom. No screen reader run.
- **Skipped.** Re-testing React's event handling.

## 2026-11-11: only an exact `true`, or a query that is applied

Suite: 27 tests before, 29 after (`npx vitest run`; `plugin.test.ts` against real Payload 3.92 and in-memory MongoDB). From an access sweep.

- **The change.** `src/access.ts`: `exactlyTrue` (only `true` passes; a throw or rejection is a no), `isWhere` (a well-formed, non-empty query of `and`/`or` lists and known operators) and `trueOrWhere`. The browse endpoints read MongoDB directly, so `access` is their only gate: it now needs an exact `true`. The curator check asked the groups' `update` rule and let any truthy answer through, a query included, so a curator limited to some groups got the check over every group. Now `true` checks every group, a query is applied to the groups (the response adds `groups`, how many were checked), and anything else is 403. Payload quietly skips a malformed constraint such as `{ name: false }`, which matched all four groups when tried, so a malformed or empty query is refused rather than applied; a query on a missing field is refused by Payload and answered 403.
- **Tests.** "opens the browse endpoints only when access answers exactly true…": the level, groups and group endpoints each refuse `1`, `'yes'`, an object, a resolved object, a throw and a rejection with 403, and answer 200 for `true`. "refuses the curator check on a truthy or failing update rule…": the same six answers, `{ name: false }`, `{ or: [] }` and an unknown field get 403; `{ name: { equals: 'Snakes' } }` checks one group; `true` checks all four.
- **Mutation checks.** 11 mutations, each a Python string replace restored byte for byte (SHA-256 checked). All 11 fail the suite: truthy passing in `exactlyTrue`; errors rethrown in `exactlyTrue` and `trueOrWhere`; the old truthy endpoint gate; `isWhere` taking any object; a query passed as `true`; the query not handed to the check; `groups()` ignoring it; the unrunnable-query catch removed; the old truthy curator gate.
- **Skipped.** The browse reads still bypass Payload's access by design (README, "What it shows, and to whom"): `filter` and `access` are the controls. The groups collection's own `access` is Payload's to enforce.

## 2026-11-10: first build

22 tests: `core.test.ts` (8), `plugin.test.ts` (8, real Payload 3.92 and in-memory MongoDB), `client.test.tsx` (6, jsdom).

| Promise | Test |
| --- | --- |
| Layout from what's shown: gallery, cards, index or sections, leaves; thresholds change it | core: "choosing a layout" |
| Never hidden: every child in exactly one of first, rest, empty, hidden | core: "puts every child in exactly one place" |
| Largest first; empty records folded; fossils hidden until the switch, then counted | core: "shows the largest first…" |
| 519-genus level keeps all reachable | core: "a big index keeps all 519…" |
| Single-child levels skipped, never past leaves | core: "skips levels with a single child" |
| Group rules: include minus exclude, whole path segments only; no-group and two-group lists | core: "everyday groups" |
| Live counts from one aggregation, breadcrumb, everyday names, fossil and empty children | plugin: "lists the children with live counts…" |
| Leaves, fossil leaves, the top of the tree, unknown paths | plugin: "marks species as leaves…" |
| Group counts and group children without excluded branches | plugin: "everyday groups" |
| Curator check, and its refusal without permission | plugin: "lists species in no group…", "refuses the curator check…" |
| Endpoints answer; cache refreshes when the tree changes | plugin: "the endpoints and the cache" |
| `notEquals`: unknown and missing hidden; branches with shown leaves never hidden | plugin: "showing only what is confirmed" |
| Views: Show all reveals every child, the A–Z bar, the fossils switch, sections, translation | client: six tests |
| Styling hooks: stable classes, data attributes, variables falling back to theme tokens; per-element classes; unstyled mode still works | client: "styling hooks" (2) |

Checked outside the tests: a real taxonomy read-only (timings), and a real browser at 1280 and 375 px with axe (clean, lists open).

Gaps:
- **Screen reader:** not tried. The views use native buttons, `aria-expanded`, `aria-pressed` and labeled navs.
- **Inside a site:** not tried until the first site wires it in.
- **Databases other than MongoDB:** not supported yet, and the README says so.

Skipped as overkill: re-testing Payload's own relationship and access machinery.
