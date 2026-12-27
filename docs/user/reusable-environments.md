# Reusable environments

A reusable environment keeps one deployment environment's protection settings,
variables, and secret names in its own YAML file. Several profiles can reference it, or you can compare
and apply it directly. It lives beside profiles in browser storage, a config
repository, or a supported local folder, and uses the same sync and [import and export](web-app.md#import-and-export)
flows.

For example, save this as `production.yaml`:

```yaml
kind: environment
environments:
  - name: production
    wait_timer: 15
    reviewers:
      - type: User
        id: 123
    prevent_self_review: true
    deployment_branch_policy:
      protected_branches: false
      custom_branch_policies: true
    branch_policies:
      - name: release/*
        type: branch
```

The file contains exactly one environment. Its `name` identifies the target
on GitHub; the filename identifies the reusable definition. Environment names
match without regard to case, so `production` updates an existing `Production`
environment instead of creating another one. Changing the target name starts
managing the new target; it does not delete the old environment.

## Reference an environment

Add relative paths under `references.environments`:

```yaml
references:
  environments:
    - ./production.yaml
    - ./release.yaml
repository:
  delete_branch_on_merge: true
```

An inline environment with the same name, in any case, replaces the whole
referenced one. [How references resolve](profiles.md#how-references-resolve)
describes the full order, and what changing or removing a definition does. A
personal-account profile cannot use a referenced environment with team
reviewers.

## Give it variables

An environment can list its own [variables](profiles.md#variables), and take
shared ones by their paths from this file:

```yaml
kind: environment
environments:
  - name: production
    references:
      variables:
        - ../variable/APPLE_TEAM_ID.yaml
    variables:
      - name: RELEASE_TRACK
        value: stable
```

Every repository that uses the environment gets both. A variable listed here
wins over a shared one of the same name, and changing the shared file changes
it for every environment that references it. In the web app, use the
**Variables** part of the environment's form; see
[Share variables](web-app.md#share-variables).

## Name its secrets

List the names of the [secrets](profiles.md#secrets) its jobs need, and each
plan says which of them a repository's environment lacks:

```yaml
kind: environment
environments:
  - name: production
    secrets:
      - name: ASC_API_KEY
```

The definition holds names alone. Repotted refuses one with a value, and GitHub
never gives a value out. In the web app, use the **Secrets** part of the
environment's form; see [List secrets](web-app.md#list-secrets).

## Apply and maintain the definition

Capture one environment from a repository with the CLI:

```sh
repotted capture lunch/service --kind environment --name production --output production.yaml
```

The target name is required. A missing target or unreadable protection settings
fails the capture instead of saving an empty definition. The MCP `capture` tool
takes the same choice as `kind: environment` and `name: production`. In the web
app, open **Environments**, choose **New environment**, and enter the
**Target name** when creating or capturing a definition. Its editor uses the existing environment
controls.

Use the definition wherever you choose a profile for a one-time staged apply or
a saved repository assignment. Compare, review changes, and apply as usual.

Omitted protection settings keep their live values. Specifying `reviewers`
replaces that list; specifying `branch_policies` manages the whole pattern
list. See [Environments](profiles.md#environments) for these fields.
The values of its secrets are never part of a definition, and capturing one
leaves out its variables and the names of its secrets. Secrets stay untouched, listed or not,
but for those you [enter a value for](web-app.md#enter-the-values-of-secrets) in the web app, as do
variables the definition doesn't list, unless you delete the live environment with `absent: true`: GitHub then
deletes them too.
