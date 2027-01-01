# Repotted

Capture a GitHub repository's setup as a YAML profile, plan the changes a
profile needs, and apply a reviewed plan. Repotted covers repository settings,
merge methods, Actions and security settings, custom properties, GitHub Pages,
autolinks, Actions policies, rulesets, deployment environments, variables, the
names of secrets, and labels, from the command line, an agent over MCP, or the
web app at [repotted.dev](https://repotted.dev).

```sh
npx repotted login
npx repotted capture octo-org/app --output app.yaml
npx repotted plan octo-org/app --profile app.yaml --out plan.json
npx repotted apply plan.json
```

- [The command line](https://docs.repotted.dev/command-line): every command, with examples.
- [Use Repotted with an AI agent](https://docs.repotted.dev/agents): set up the MCP server.
- [User guide](https://docs.repotted.dev): what Repotted is for, profiles, and the web app.
- [Developer guide](https://github.com/TheLunchTrae/repotted/blob/main/docs/developer/README.md): how Repotted works and why, and
  how to build, test, and release it.

Code is under the [MIT License](https://github.com/TheLunchTrae/repotted/blob/main/LICENSE).
