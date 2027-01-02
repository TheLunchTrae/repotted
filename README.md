# Repotted

Repotted is a GitHub repository configuration management tool. You create
reusable setups, including settings, rulesets, Actions policies, environments,
variables, and labels. You apply them to all of your repositories, and update
them all at once when a setup changes.

Each setup is a profile. Repotted can also capture a repository's configuration
as a profile: its settings, merge methods, Actions and security settings, Pages
site, custom properties, autolinks, Actions policies, rulesets, deployment
environments, and labels. A profile manages only what it defines, so it can
describe one repository or a standard that many share.

## Use it

Open [repotted.dev](https://repotted.dev) and sign in with GitHub. From there
you can:

- Choose the repositories the Repotted App can reach.
- Make profiles from scratch or by capturing a repository, then edit them.
- Keep profiles in the browser, in a GitHub repository so they follow you to
  any browser, or, where the browser allows it, in a folder on your computer.
- Compare a repository with a profile, review what would change, and apply it
  to one repository or several.

### Preview

[main.preview.repotted.dev](https://main.preview.repotted.dev) runs a build of
the `main` branch that may not be on repotted.dev yet. It's there to preview
changes while they're tested, so some features may be broken or not work as
expected. It still works on your real repositories, so review changes there as
carefully as on repotted.dev. It's a separate site: you sign in there on its
own, and profiles kept in the browser on repotted.dev don't show up there.

## Documentation

- [User guide](https://docs.repotted.dev): what Repotted is for, how it
  works, and each feature of the web app.
- [The command line](https://docs.repotted.dev/command-line): capture, plan, and
  apply profiles from a terminal, a script, or
  [an agent](https://docs.repotted.dev/agents).
- [The profile file](https://docs.repotted.dev/profile-file): what a profile can
  hold.
- [Developer guide](docs/developer/README.md): how Repotted works and why, and
  how to build, test, and release it.

## License

Code is under the [MIT License](LICENSE).
