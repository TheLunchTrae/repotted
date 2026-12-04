# Agent guide

[CONTEXT.md](CONTEXT.md) defines the domain vocabulary. Read it, and the docs
that own a change, before you change architecture or domain language, and
name things in its terms.

## Project

Repotted captures, plans, and applies GitHub repository setups: repository
settings, merge methods, Actions policy, rulesets, environments, labels, and
the other sections CONTEXT.md lists.

- `packages/core` is the engine: the profile schema, one adapter per section,
  and the plan engine. It also runs in the web app's page.
- `packages/cli` is the published `repotted` package: the CLI and the MCP
  server over the engine.
- `packages/web` is the web app at repotted.dev: a Cloudflare Worker and its
  page. State lives in `src/app/` classes that the tests drive, and
  `src/views/` draws it; see [the web app](docs/developer/web-app.md).
- `docs/user/` explains how to use Repotted, with no implementation detail:
  no source paths, internal names, or design rationale. `docs/developer/`
  explains how it works and why; [its index](docs/developer/README.md) lists
  the pages, among them [architecture](docs/developer/architecture.md) and
  [state machines](docs/developer/state-machines.md). A change that affects
  both updates both.

Apply writes only what a reviewed plan lists. It plans again and refuses when
the new plan differs from the reviewed one; finishing an apply that was cut
off refuses a new plan that holds a change the reviewed one doesn't list. It
never executes requests read from a saved plan. Keep that property when you
change the plan format or the engine, as
[Plans](docs/developer/architecture.md#plans) explains. Tests run on the
in-memory GitHub in `packages/core/tests/support/fake-github.ts`.

## Safety

Each of these needs the owner's explicit yes for that repository, plan,
release, or package:

- Running `apply` against a real repository, or changing a real repository's
  settings, rulesets, or branch protection.
- Running Release CLI, publishing to npm, pushing a tag, or publishing a
  release.
- Running Deploy Web or `wrangler deploy`, or changing the Worker's secrets
  or domain.
- Letting a package run install scripts through `allowBuilds` in
  `pnpm-workspace.yaml`, or exempting one from its `minimumReleaseAge` hold.

## Checks

`mise run standards:check` is the CI gate; run it before handoff.
`mise run standards` applies the autofixes, and `mise tasks` lists the
narrower checks. Lints, type checks, and `scripts/check-*.mjs` enforce the
mechanical rules, and their messages say how to fix a finding.

## Judgment

The gate can't check these.

- Complexity is the enemy; see [grugbrain.dev](https://grugbrain.dev/). Write
  boring, obvious code with local state, explicit side effects, and direct
  data flow. Small duplication beats premature indirection. Judge each tool,
  rule, test, abstraction, and doc by the defects or manual work it removes,
  against its runtime and upkeep.
- Build deep modules with small interfaces. Split a module that holds more
  than one responsibility, fold shallow wrappers into their callers, and
  change a feature's behavior, state, and tests together.
- Understand why code exists before you remove it; once it serves no current
  contract, delete it.
- The project makes no compatibility promise: no shims, aliases,
  deprecations, dual code paths, or format migrations. Rename and replace in
  place, and remove what a change makes obsolete: old readers, their fixtures
  and tests, config keys, docs, and the scaffolding that built a feature.
- Prefer a descriptive name to a comment. Comment only what the code can't
  say: a non-obvious reason, a GitHub API quirk, or an invariant or trust
  boundary the types don't enforce. Delete comments that narrate steps or
  restate a signature.
- Repair the cause of a failure; a retry doesn't explain a divergence. Fix
  wrong generated output at its source and regenerate. Optimize only what a
  measurement shows matters.
- Shipped code has no test-only branches or alternate rules; pass the
  dependency in instead.
- Run project workflows through `mise run`, and extend a task before you add
  one. A lint suppression covers the smallest item, and its reason names the
  invariant and why restructuring loses. Justify any relaxation of the lint,
  type, or task config.

### Tests

- A test earns its place by defending behavior, an invariant, a failure
  mode, or a trust boundary that types and the gate don't already cover. Don't
  test getters, constructors, framework behavior, or copied config.
- A behavior change needs a test that fails without it. Reproduce a bug with
  a failing test before the fix when practical; otherwise inject a fault to
  show the assertion can fail.
- Choose expected results independently of the code under test. Prefer one
  focused test at the narrowest stable interface, with setup smaller than the
  behavior it protects. Delete a feature's tests with the feature.
- Back each lasting claim with a check in the gate. A one-off diagnostic
  leaves with its question, and its result goes in the commit message. Don't
  add checks that repeat what the gate or toolchain already guarantees.

### Docs

- Docs describe current behavior in the present tense, with no dates or
  history. Update the owning page in the same change, state each policy once
  and link to it, and point at executable config rather than restating it.
- Quote a web app label in bold, as written in the app. Follow the
  [Google developer documentation style guide](https://developers.google.com/style).
- [State machines](docs/developer/state-machines.md) has a table for each flow
  whose state no type names. A change to a state or transition updates its
  table in the same change and tests each transition, failures included, at
  the narrowest interface; overlapping work gets a test that holds it open. A
  known defect keeps a **Failure:** note that links its issue, and its fix
  starts with a failing test.

### Commits and handoff

- Write [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/):
  a lowercase, imperative subject of at most 72 characters with no ending
  period, and a body, wrapped at 72, only when the problem or reason needs
  explaining.
- Keep task notes in `.scratch/` and run output in `artifacts/`.
- Get an independent, read-only review of the diff for non-trivial behavior
  or architecture changes, and verify its findings before you act on them.
- Hand off with the revision checked, the behavior proved, the commands run
  and their results, skipped checks and why, open findings, and any tree
  growth from `mise run hygiene` that the change doesn't explain. Bots
  advise, gates block, and humans merge.
