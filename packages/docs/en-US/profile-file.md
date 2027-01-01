---
title: The profile file
summary: >-
  The YAML format of a profile, for editing it by hand or using the command
  line.
---

You don't need this page to use the web app, which writes these files for you.
It helps when you edit one in your config repository, set something the editor
doesn't show, or work with [the command line](command-line.md).

## A short profile

A profile is a YAML file with a section for each part of a repository's
configuration. Every section is optional. The file can be at most 1 MB.

```yaml
repository:
  delete_branch_on_merge: true
merge:
  allow_merge_commit: false
  allow_squash_merge: true
rulesets:
  - name: main
    conditions:
      ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] }
    rules:
      - type: deletion
      - type: non_fast_forward
```

Repositories that use it delete a branch once it's merged, allow squash merges
and not merge commits, and protect their default branch from being deleted or
force pushed. Everything else on them stays as it is.

Repotted's own repository has a longer example, in two files: [a shared
profile](https://github.com/TheLunchTrae/repotted/blob/main/examples/base.yaml),
and [what one repository adds to
it](https://github.com/TheLunchTrae/repotted/blob/main/examples/repotted.yaml).

## What each section holds

Keys have the names that [GitHub's REST API](https://docs.github.com/en/rest)
gives them, so GitHub's documentation describes each one. Some hold an object
with the fields of that part of the API, such as
`artifact_and_log_retention: { days: 30 }`.

- `repository`: `description`, `homepage`, `visibility`, `default_branch`,
  `topics`, `is_template`, `allow_forking`, `has_issues`, `has_projects`,
  `has_wiki`, `has_discussions`, `has_pull_requests`,
  `pull_request_creation_policy`, `pull_request_creation_cap`,
  `allow_auto_merge`, `allow_update_branch`, `delete_branch_on_merge`,
  `web_commit_signoff_required`, `immutable_releases`
- `merge`: `allow_merge_commit`, `allow_squash_merge`, `allow_rebase_merge`,
  `merge_commit_title`, `merge_commit_message`, `squash_merge_commit_title`,
  `squash_merge_commit_message`
- `actions`: `enabled`, `allowed_actions`, `selected_actions`,
  `sha_pinning_required`, `default_workflow_permissions`,
  `can_approve_pull_request_reviews`, `access_level`, `approval_policy`,
  `fork_pr_workflows_private_repos`, `artifact_and_log_retention`,
  `max_cache_retention_days`, `max_cache_size_gb`, `oidc_customization_sub`
- `security`: `security_and_analysis`, `vulnerability_alerts`,
  `automated_security_fixes`, `private_vulnerability_reporting`,
  `code_scanning_default_setup`, `code_scanning_ai_scan`, `code_quality_setup`,
  `dependabot_runner_settings`
- `custom_properties`: The organization's custom properties, by name, each with
  the repository's value.
- `pages`: The GitHub Pages site: `build_type`, `source`, `cname`,
  `https_enforced`, `public`
- `autolinks`: A list: `key_prefix`, `url_template`, `is_alphanumeric`
- `actions_policies`: A list: `name`, `enforcement`, `conditions`, `rules`
- `rulesets`: A list: `name`, `target`, `enforcement`, `bypass_actors`,
  `conditions`, `rules`
- `environments`: A list: `name`, `wait_timer`, `prevent_self_review`,
  `can_admins_bypass`, `reviewers`, `deployment_branch_policy`,
  `branch_policies`, `variables`, `secrets`
- `variables`: A list: `name`, `value`
- `secrets`: A list: `name`. Never a value.
- `labels`: A list: `name`, `color`, `description`, and Repotted's own
  `renamed_from`

Take care with `visibility`. Making a repository public shows its history and
its issues to everyone. Making it private detaches its public forks, and drops
the stars and watchers of people who can't see it anymore.

An editor can complete keys and mark mistakes as you type: [set up
completion](command-line.md#get-completion-in-your-editor).

Repotted can't set everything on GitHub's settings pages, since GitHub's API
lacks a few options. [Settings with no
API](https://github.com/TheLunchTrae/repotted/blob/main/docs/developer/settings-coverage.md#settings-with-no-api)
lists them. It also doesn't rename or archive a repository.

### Keys that Repotted doesn't know

A misspelled key, such as `rulset`, sets nothing. What happens to it depends on
where you use the file:

- The command line and the [MCP server](agents.md) refuse the file. The message
  names the file and the key, and often the key you may have meant.
- The web app skips the key, and the review has a note about it. Saving the
  profile in the editor removes it. With [full section
  ownership](#full-section-ownership), the web app refuses the apply if the key
  could be meant for a section you own, since the apply could delete what the
  key was meant to list. A single setting in another section, such as
  `has_wikii: true` under `repository`, doesn't stop it.

Both refuse a key they don't know in [a secret](#secrets) and in
[references](#reusable-definitions).

The keys inside a rule's `parameters` and a ruleset's `conditions` go to GitHub
as you write them, so check those in the plan.

An older version of the command refuses keys that profiles gained after it.
Update it if it doesn't know a key that's on this page.

## What it leaves out stays

A setting that the profile doesn't name keeps the value each repository has. A
ruleset, environment, variable, label, or autolink that it doesn't list stays
too. So you can start small and add to it later.

The same goes inside a ruleset, environment, or label: a key you leave out keeps
its value on GitHub. A list that you do write, such as a ruleset's `rules` or an
environment's `reviewers`, replaces the whole list there.

A name can't hold a control or invisible character, such as a zero-width space,
except the ones that join emoji or spell words. An environment or a label can't
be named `.` or `..`, since GitHub's API has no address for it. A capture leaves
out an entry with such a name, and says so.

## Delete something from the repository

Taking an entry out of the file leaves it on GitHub. To delete it there, keep
the entry and say that it should be absent:

```yaml
rulesets:
  - name: Old protection
    absent: true
variables:
  - name: OLD_TEAM_ID
    absent: true
autolinks:
  - key_prefix: JIRA-
    absent: true
pages:
  absent: true
```

Environments, Actions policies, and labels work the same way. Deleting an
environment also deletes its secrets and variables, and deleting a label takes
it off its issues and pull requests. To clear a custom property, set it to
`null`. A secret can't be deleted this way.

## Rulesets

A ruleset is found by its exact name. A new one protects branches and is active,
with nobody on its bypass list, unless the file says otherwise with `target`,
`enforcement`, and `bypass_actors`.

When you list `rules`, rules that aren't in the list are removed. A rule you do
list keeps the parameters you leave out. New `pull_request`,
`required_status_checks`, and `update` rules get GitHub's defaults, and the
review shows each value. Other rules need their required parameters in the file.

In `ref_name`, branch patterns start with `refs/heads/`, and tag patterns with
`refs/tags/`, as in `refs/heads/release/*`. `~DEFAULT_BRANCH` and `~ALL` have no
such prefix.

`enforcement: disabled` isn't a [draft](#drafts). GitHub gets a disabled
ruleset, turned off. A draft isn't sent at all.

## Environments

```yaml
environments:
  - name: production
    wait_timer: 15
    prevent_self_review: true
    reviewers:
      - { type: User, id: 123 }
    deployment_branch_policy:
      protected_branches: false
      custom_branch_policies: true
    branch_policies:
      - { name: 'v*', type: tag }
```

- `name` matches in any case, so `production` updates an existing `Production`.
- `reviewers` are users and teams by their ID, not their name.
- `branch_policies` are the branches and tags that may deploy, and `type` is
  `branch` unless you set it. They need the `deployment_branch_policy` shown
  here. Ones that aren't in the list are removed.
- `prevent_self_review: true` needs at least one reviewer.
- `can_admins_bypass: false` makes administrators wait like everyone else.

A new environment has no wait timer and no reviewers, lets every branch deploy,
and lets administrators bypass its rules, unless the file says otherwise.

## Variables

```yaml
variables:
  - name: APPLE_TEAM_ID
    value: A1B2C3D4E5
  - name: BUILD_NUMBER
    value: '42'
environments:
  - name: app-store
    variables:
      - name: ASC_KEY_ID
        value: K1L2M3N4P5
```

A name is letters, digits, and underscores. It can't start with a digit or with
`GITHUB_`, and case doesn't matter. A value is text of up to 48 KB. Put quotes
around a number, `true`, or `false`, since YAML doesn't read those as text.

Don't put a secret in a variable. Anyone who can read the file can read it, and
Git keeps it after you change it.

## Secrets

```yaml
secrets:
  - name: NPM_TOKEN
environments:
  - name: app-store
    secrets:
      - name: ASC_API_KEY
```

Only names go here, by the same rules as a variable's. If there's a value beside
one, Repotted refuses the file, and never repeats what was written.

A review then says which secrets are missing. You can [enter their
values](secrets.md#when-you-enter-the-values) there in the web app, or
set them with the GitHub CLI, which asks for the value:

```sh
gh secret set NPM_TOKEN --repo octo-org/app
gh secret set ASC_API_KEY --repo octo-org/app --env app-store
```

## Labels

```yaml
labels:
  - name: 'type: feature'
    color: 'a2eeef'
    description: New feature or request
    renamed_from: [enhancement]
  - name: 'priority: high'
    color: 'b60205'
  - name: wontfix
    absent: true
```

Names match in any case. `color` is six hex digits. Quote it, because YAML reads
`000000` as a number. `description: ''` clears a description.

`renamed_from` lists a label's old names. Where a repository has the old one and
not the new one, Repotted renames it, so its issues keep it. Where it has both,
the new one is updated and the old one stays. An old name can't be a label that
the profile lists too.

## Actions policies

An Actions policy says who or what may start a workflow. On GitHub, they're in a
repository's **Settings**, under **Actions** and then **Policies**.

```yaml
actions_policies:
  - name: Release
    enforcement: active
    conditions:
      workflow_path:
        include: ['.github/workflows/release.yml']
        exclude: []
    rules:
      - type: restrict_action_events
        parameters:
          allowed_events: [release, workflow_dispatch]
```

- `enforcement` is `active`, `disabled`, or `evaluate`, which needs GitHub
  Enterprise.
- Without `conditions`, a new policy covers every workflow. `include: ['~ALL']`
  says so outright.
- `restrict_action_events` takes `allowed_events`, and `restrict_actions_actors`
  takes `allowed_actors`, each with an `id` and a `type`. [GitHub's
  documentation](https://docs.github.com/en/rest/actions/policies) lists the
  types.

## Autolinks and Pages

An autolink is found by its `key_prefix`. GitHub can't change one, so a
different one is deleted and made again, and the review shows both. Leaving out
`is_alphanumeric` means `true`.

A `pages` section makes the site if the repository has none. A site built from a
branch needs `source.branch`. GitHub may refuse HTTPS until a new site has its
certificate, so you may have to apply once more later.

## Security settings

`vulnerability_alerts` is Dependabot alerts, and `automated_security_fixes` is
Dependabot security updates, which need the alerts.

`security_and_analysis` holds GitHub's Advanced Security features, most of them
as `{ status: enabled }` or `{ status: disabled }`.

`code_scanning_default_setup` and `code_quality_setup` run on standard runners
unless you name another `runner_type`. A `runner_label` works only with labeled
runners.

## Settings that need another one

Some settings do nothing while another has a certain value. With
`allow_merge_commit: false`, for example, the merge commit title and message
don't matter. Repotted leaves such settings out of an apply, and takes them out
of the file when it saves it. What counts is the profile's value, or the
repository's when the profile doesn't set it.

A setting also has to fit the repository. When Repotted can tell that the
repository's plan or owner doesn't have it, the apply skips it, and the review
says why. Otherwise GitHub refuses it, and the apply stops there.

Two rules hold for merge settings. At least one merge method stays on, and each
pair of commit title and message is one that GitHub's settings page offers.

## Drafts

A draft is saved with the profile and never applied. An entry in a list is a
draft when it has `draft: true`. Settings go under `drafts`:

```yaml
repository:
  has_wiki: false
  has_projects: true
drafts:
  repository:
    has_wiki: true
  unset:
    - repository.has_projects
rulesets:
  - name: Tags
    draft: true
    target: tag
```

For now, this keeps the wiki off and projects on, and there's no `Tags` ruleset.
Finishing the draft turns the wiki on, stops managing projects, and adds the
ruleset. `unset` lists what the profile should stop managing: a setting such as
`repository.has_wiki`, or an entry such as `rulesets/Legacy`.

A draft can be unfinished. Only its name has to be valid, or an autolink's
prefix. To finish it, click **Save** in the web app. By hand, move the settings
out of `drafts`, remove `draft: true` from entries, and take out what `unset`
names, along with its line there.

## Several profiles on one repository

A profile can't build on another profile. Keep what every repository needs in
one, keep what differs in others, and give a repository both. They apply in
order, and a later one changes only what it sets:

- Settings merge key by key, and so do the keys inside an object such as
  `selected_actions`.
- A ruleset, environment, Actions policy, variable, label, or autolink replaces
  an earlier one of the same name as a whole. An environment brings its own
  variables and secret names, and none of the earlier one's.

Repotted warns when a later profile deletes, with `absent: true`, what an
earlier one adds. A file that has `extends`, which older profiles could, doesn't
load until you remove that line.

## A repository's own settings

Settings for a single repository don't need a profile. They go in a file that
names the repository, at `repositories/octo-org/app.yaml` among your profiles:

```yaml
kind: repository
apply_to: octo-org/app
actions:
  selected_actions:
    additional_patterns_allowed: [octo-org/build@*]
```

The file can hold what a profile can, except drafts. It comes after every
profile the repository uses, so it wins. For the web app, it has to be at that
path: when the file there is for another repository, or can't be read, nothing
applies to the repository until you fix it. If the repository's name starts with
a dot, put a `+` before it, as in `repositories/octo-org/+.github.yaml`.

`additional_patterns_allowed` works only here and in one-off edits. It adds to
the allowed action patterns that the profiles set, or that GitHub has if they
set none. `patterns_allowed` replaces the whole list.

## Reusable definitions

A [reusable](profiles.md#reusable-definitions) ruleset, environment, Actions policy, or
variable is a file of its own that holds exactly one of them, and says so with
`kind`:

```yaml
kind: ruleset
rulesets:
  - name: Main
    target: branch
    conditions:
      ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] }
    rules: [{ type: deletion }, { type: non_fast_forward }]
```

The other kinds are `environment`, `actions-policy`, and `variable`. A profile
lists the files it uses by their path from its own folder:

```yaml
references:
  rulesets: [main-ruleset.yaml]
  environments: [production.yaml]
  actions_policies: [release.yaml]
  variables: [APPLE_TEAM_ID.yaml]
```

An environment can list shared variables too, under its own `references`, with
`variables` alone.

- An entry written in the profile itself wins over a reusable one of the same
  name.
- A path is relative, with forward slashes on Windows too, such as
  `../shared/main-ruleset.yaml`. One that starts with a slash or a drive letter
  is refused.
- Two references in one profile can't bring the same name.
- If a file is missing or invalid, the profile can't be used until you fix it.
- Removing a reference leaves the ruleset, or whatever it was, on GitHub. To
  delete it there, write
  [`absent: true`](#delete-something-from-the-repository).

The `name` inside is what it's called on GitHub, and the file's name is what
it's called in Repotted. Changing `name` makes a new one on GitHub and leaves
the old one.

## Owner type

`owner_type: user` makes a profile for repositories of personal accounts, and
`owner_type: organization` for those of organizations. Without it, the profile
is for any owner, and GitHub refuses what an owner doesn't have when you apply.

Repotted refuses a `user` profile that has something only organizations have,
such as a team or a push ruleset. It never applies a profile to the other kind
of owner, or together with a profile of the other kind. If a reusable definition
has an owner type, a profile that uses it and has none takes that one. [What
only some owners
have](https://github.com/TheLunchTrae/repotted/blob/main/docs/developer/settings-coverage.md#owners)
lists the differences.

## Full section ownership

Full section ownership isn't part of a profile. You choose it for a repository,
or for one apply. In the sections you choose, an apply of all the repository's
profiles deletes every entry on GitHub that they don't list. If you turn it on
for an apply of a single profile, that apply deletes too. It works for
`actions_policies`, `rulesets`, `environments`, `variables`, and `labels`, and
from the command line or an agent for `autolinks` too. [Full section
ownership](repositories.md#full-section-ownership) says how to turn it
on in the web app, and [the command
line](command-line.md#delete-what-a-profile-doesnt-list) has an option for it.

> If you own a section and no profile lists anything in it, the apply deletes
> everything there. The review shows each removal. **Leave out** keeps an entry.

- An entry that's kept still keeps the values you leave out.
- A draft doesn't protect the entry on GitHub. Leave it out of the apply to keep
  it.
- Rulesets and policies that an organization sets for its repositories are never
  touched.
- Owning `variables` covers the repository's variables, not those of its
  environments. Secrets can't be owned.

## The order changes are written in

An apply writes the sections in this order:

1. repository and merge settings
2. security settings
3. Actions settings
4. custom properties, Pages, and autolinks
5. Actions policies
6. rulesets
7. environments with their variables, then the repository's variables
8. labels
9. the values you entered for secrets in the web app

Within a section, the repository stays protected throughout: a new ruleset
exists before an old one is deleted. A setting that needs another one comes
after it, so Actions is turned on before code scanning is set up.
