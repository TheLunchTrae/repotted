# Agent guide

Repotted captures, plans, and applies GitHub repository setups.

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

## Documentation

A change updates its documentation in the same pull request:

- User documentation is the guide at repotted.dev/guide. Its pages are TSX in
  `packages/web/src/guide/pages`, and they cover the web app, the CLI, the MCP
  server, and the profile file. Don't add user documentation in Markdown.
- Developer documentation is Markdown in `docs/developer`.
  [The guide](docs/developer/web-app.md#the-guide) there says how the user
  guide is built.

## Checks

`mise run standards:check` is the CI gate; run it before handoff.
`mise run standards` applies the autofixes, and `mise tasks` lists the
narrower checks. Lints, type checks, and `scripts/check-*.mjs` enforce the
mechanical rules, and their messages say how to fix a finding.
