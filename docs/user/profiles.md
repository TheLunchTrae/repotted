# Profiles

A profile is a YAML file that describes how a repository should be set up.
Repotted compares repositories with it and plans the changes that bring them
in line. This page describes what a profile can hold and how Repotted treats
each part.

## Sections

A profile has these sections, each optional. Keys are the field names of the
[GitHub REST API](https://docs.github.com/rest), so GitHub's REST docs
describe each one. Repotted ignores keys it doesn't know when loading and
removes them when saving edits, except in [a secret](#secrets), which it
refuses with any key but its name. A rule's
`parameters` and a ruleset's `conditions` are open records, which Repotted
passes to GitHub as they are. Known fields still need valid values before
a profile can be planned or applied.

| Section             | Keys                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `repository`        | `description`, `homepage`, `visibility`, `default_branch`, `topics`, `is_template`, `allow_forking`, `has_issues`, `has_projects`, `has_wiki`, `has_discussions`, `has_pull_requests`, `pull_request_creation_policy`, `pull_request_creation_cap`, `allow_auto_merge`, `allow_update_branch`, `delete_branch_on_merge`, `web_commit_signoff_required`, `immutable_releases` |
| `merge`             | `allow_merge_commit`, `allow_squash_merge`, `allow_rebase_merge`, and the merge and squash commit title and message settings                                                                                                                                                                                                                                                 |
| `actions`           | `enabled`, `allowed_actions`, `selected_actions`, `sha_pinning_required`, `default_workflow_permissions`, `can_approve_pull_request_reviews`, `access_level`, `approval_policy`, `fork_pr_workflows_private_repos`, `artifact_and_log_retention`, `max_cache_retention_days`, `max_cache_size_gb`, `oidc_customization_sub`                                                  |
| `security`          | `security_and_analysis`, `vulnerability_alerts`, `automated_security_fixes`, `private_vulnerability_reporting`, `code_scanning_default_setup`, `code_scanning_ai_scan`, `code_quality_setup`, `dependabot_runner_settings`                                                                                                                                                   |
| `custom_properties` | The organization's custom properties, by name, with the repository's value                                                                                                                                                                                                                                                                                                   |
| `pages`             | The GitHub Pages site: `build_type`, `source`, `cname`, `https_enforced`, `public`                                                                                                                                                                                                                                                                                           |
| `autolinks`         | A list of autolink references: `key_prefix`, `url_template`, `is_alphanumeric`                                                                                                                                                                                                                                                                                               |
| `actions_policies`  | Named workflow policies: `name`, `enforcement`, `conditions.workflow_path`, and `rules`                                                                                                                                                                                                                                                                                      |
| `rulesets`          | A list of repository rulesets, as the rulesets API describes them                                                                                                                                                                                                                                                                                                            |
| `environments`      | A list of deployment environments: `name`, `wait_timer`, `prevent_self_review`, `can_admins_bypass`, `reviewers`, `deployment_branch_policy`, `branch_policies`, `variables`, and `secrets`                                                                                                                                                                                  |
| `variables`         | A list of GitHub Actions variables for the whole repository: `name` and `value`                                                                                                                                                                                                                                                                                              |
| `secrets`           | The names of GitHub Actions secrets for the whole repository: `name` alone, never a value                                                                                                                                                                                                                                                                                    |
| `labels`            | A list of issue and pull request labels: `name`, `color`, `description`, and Repotted's own `renamed_from`                                                                                                                                                                                                                                                                   |

Most keys are settings GitHub keeps on the repository. The rest each have an
endpoint of their own, and a key whose value is an object, such as
`code_scanning_default_setup` or `oidc_customization_sub`, holds that
endpoint's fields. How Repotted reads and writes each section, and the
GitHub App permissions it needs, is in
[Settings coverage](../developer/settings-coverage.md).

Some settings depend on the repository's plan or owner. Code scanning, the
Actions access level for private repositories, and custom properties exist
only on some repositories, for example. A plan skips a setting the repository
doesn't have, with a warning that says why. When GitHub refuses to read or
change a setting because the Repotted App lacks a permission, the warning or
the error names the permission. When GitHub withholds a billed setting, such
as an Actions cache limit, because the account has no payment method on file,
a capture leaves it out and its warning says so.

A setting hidden or disabled by another setting is ignored when applying a
profile. For example, `allow_merge_commit: false` makes the merge commit title
and message settings inactive. Dependencies use the profile's values first,
then the repository's current values for settings the profile leaves out.
Captures leave inactive settings out. Saving edits removes them from the
edited YAML file, including settings disabled by a profile applied before it;
it leaves other files and drafts unchanged.

The profile editor checks conflicting active settings before **Save**. Code
scanning default setup and code quality setup cannot be configured while the
profile disables Actions, including through a profile applied before it. Fix the
conflict or use **Save as draft** to keep unfinished changes out of plans.
A setting the profile leaves unmanaged still depends on the target repository's setup.

Neither setup requires allowing all actions or all GitHub-owned actions.
Dependabot updates do not require the profile to enable Actions; GitHub lets
those jobs bypass Actions policy restrictions and disablement. See
[GitHub's Actions policy requirements](https://docs.github.com/en/enterprise-cloud@latest/admin/enforcing-policies/enforcing-policies-for-your-enterprise/enforcing-policies-for-github-actions-in-your-enterprise)
and [Dependabot on Actions](https://docs.github.com/en/code-security/concepts/supply-chain-security/dependabot-on-actions).

A few options on GitHub's settings pages have no API, such as wiki's
**Restrict editing to collaborators only**, so no profile can set them.
[Settings coverage](../developer/settings-coverage.md#settings-with-no-api)
lists them.

A short profile:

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

## Drafts

A draft is part of a profile that you've saved but don't want applied yet. It
can be unfinished or invalid. Plans leave every draft out, so a draft never
reaches GitHub, and a plan lists each draft it skipped.

- A ruleset, environment, variable, secret, label, or autolink becomes a draft with `draft: true`.
  Only its name, or an autolink's `key_prefix`, has to be valid.
- Draft settings go in a `drafts` section, which holds the same sections of
  settings as the profile: `repository`, `merge`, `actions`, `security`,
  `custom_properties`, and `pages`.
- `drafts.unset` lists what finishing the draft stops managing: a setting by
  its section and key, such as `repository.has_wiki`, or a ruleset,
  environment, variable, secret, label or autolink by its list and name, such as
  `rulesets/Legacy`. A key for something the file doesn't set changes
  nothing, and Repotted warns about it.

```yaml
repository:
  has_wiki: false
  has_projects: true
drafts:
  repository:
    has_wiki: true # turn on once the docs move
  unset:
    - repository.has_projects
rulesets:
  - name: Tags
    draft: true
    target: tag
```

Here the wiki stays off and projects stay on, and the `Tags` ruleset waits
until you finish it. Finishing the draft turns the wiki on and stops the
profile managing projects.

Repotted still reads every draft and checks it against the rules for its
setting or entry, and warns about what fails, such as a value GitHub doesn't
take. Rules that tie settings together, such as keeping one merge method on,
are checked only when you finish the draft. To finish a draft, move a setting
out of `drafts` into its section, remove an entry's `draft: true`, or remove
what `drafts.unset` names and its line there. From then on it's checked like
the rest of the profile. The web app finishes the whole draft at once when you
click **Save**.

Drafts never change what applies. A draft can share a name with an entry in
the same profile or in a profile applied before it, and a draft setting can sit beside the
same setting, which applies until you finish the draft. Two drafts in the same
list can't share a name or prefix. Unknown fields in drafts are ignored on
load and removed on save, while known fields can hold unfinished values. A
Pages draft with `absent: true` turns the site off; its other fields are
ignored and removed on save.

`draft: true` is separate from a ruleset's `enforcement: disabled`. A disabled
ruleset is a real state that Repotted applies: GitHub has the ruleset, turned
off. A draft ruleset isn't sent to GitHub at all.

## A profile manages only what it names

A setting the profile leaves out keeps its current value on each repository,
and a ruleset, environment, variable, autolink or custom property the profile doesn't
name, and a label it doesn't list, is left alone. So you can start with a few settings and add more later
without touching the rest.

To delete a ruleset, an environment, a variable, or a label, list it as
`{ name: <name>, absent: true }`. Deleting an environment also deletes its
secrets and variables. A profile can't delete a [secret](#secrets) by itself.
To delete an autolink, list it as
`{ key_prefix: <prefix>, absent: true }`, and to take down the Pages site, set
`pages: { absent: true }`. To clear a custom property, set it to `null`. A
custom property's name is 1 to 75 letters, digits, `_`, `-`, `$`, or `#`, as
GitHub allows.

Values that GitHub fills in on its own, and the profile doesn't name, don't
count as differences. Lists match as a whole, in any order.

## Rulesets

Rulesets match by name, and inside a ruleset the same rule holds: a key the
profile leaves out, such as `bypass_actors` or `enforcement`, keeps the value
the repository has.

When a ruleset lists `rules`, the profile manages that list. Rules on the
repository that the profile doesn't list are removed, and each listed rule
keeps the parameters the profile leaves out, including keys inside list items,
such as a status check's `integration_id`.

A new ruleset gets `target: branch`, `enforcement: active`, and no bypass
actors. New `pull_request`, `required_status_checks`, and `update` rules get
GitHub's documented defaults for the parameters it requires. The plan shows
each of these values. Other rule types need their required parameters in the
profile.

GitHub ignores the `actor_id` of an `OrganizationAdmin` or `EnterpriseOwner`
bypass actor and reads it back as `1`, and a `DeployKey` has no ID. So the
plan compares and sends `1` and `null` for these whatever the profile says,
and an ID written by hand never shows as a change. Saving the profile from the
web app or with `repotted profile` writes the same IDs into the file.

A rule's parameters are checked against the values GitHub documents for its
type, such as a `pull_request` rule's `allowed_merge_methods`, which needs at
least one of `merge`, `squash`, and `rebase`, and a `merge_queue` rule's
`merge_method`. Other parameters, and other rule types, are sent as written.

### Reusable rulesets

Keep a shared ruleset in its own YAML file:

```yaml
# main-ruleset.yaml
kind: ruleset
rulesets:
  - name: Main
    target: branch
    conditions:
      ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] }
    rules: [{ type: deletion }, { type: non_fast_forward }]
```

A definition describes one target name. It can keep an unfinished draft
beside the applying entry of that same name. Its filename identifies the
saved definition; `name` identifies the ruleset on GitHub. Applying it again
updates that ruleset instead of creating a second one. Changing `name`
creates or manages the new target and leaves the old target alone.

Use the file directly wherever you choose a profile to compare, stage, apply,
or assign. To share it with a profile, list its path relative to that profile:

```yaml
references:
  rulesets: [main-ruleset.yaml, release-ruleset.yaml]
```

[How references resolve](#how-references-resolve) says which entry wins, and
what changing or removing a definition does.

## Environments

Environments also match by name, without regard to case, as GitHub does. A
setting the profile leaves out keeps its current value. A new environment gets
no wait timer and no reviewers, lets every branch deploy, and lets
administrators bypass its protection rules.

- `reviewers` lists users and teams by ID, as `{ type: User, id: 123 }`, and
  replaces the repository's list whole.
- `branch_policies` lists the branch and tag name patterns that may deploy, as
  `{ name: 'v*', type: tag }`. `type` is `branch` unless you set it. It needs
  `deployment_branch_policy: { protected_branches: false, custom_branch_policies: true }`
  in the same entry. When a profile lists `branch_policies`, it manages the
  list: patterns it doesn't list are deleted, and each pattern may appear once.
- `prevent_self_review: true` needs at least one reviewer, because GitHub keeps
  it on the required-reviewers rule. The plan refuses it on an environment
  that would have no reviewers, and a profile that removes every reviewer turns
  it off.
- `can_admins_bypass` is GitHub's **Allow administrators to bypass configured
  protection rules**. Set it to `false` so that administrators wait for the
  wait timer and the required reviewers like everyone else.

- `variables` lists the environment's own GitHub Actions variables, as
  [Variables](#variables) describes. Variables the profile doesn't list stay as
  they are, and a new environment is created before its variables.
- `secrets` lists the names of the environment's own GitHub Actions secrets, as
  [Secrets](#secrets) describes.

`references: { variables: [<path>, ...] }` in an environment brings it shared
[variables](#share-a-variable), by paths from the file that holds the
environment. A variable listed in the entry wins over a shared one of the same
name.

## Variables

`variables` lists GitHub Actions variables for the whole repository. A
variable listed inside an environment is for jobs that use that environment,
where GitHub takes it over the repository's variable of the same name.

```yaml
variables:
  - name: APPLE_TEAM_ID
    value: A1B2C3D4E5
  - name: BUILD_NUMBER
    value: '42'
  - name: OLD_TEAM_ID
    absent: true
environments:
  - name: app-store
    variables:
      - name: ASC_KEY_ID
        value: K1L2M3N4P5
```

- A `name` is letters, digits, and underscores. It can't start with a digit or
  with `GITHUB_`. Names match without regard to case, and GitHub shows them in
  uppercase.
- A `value` is text of up to 48 KB. Put a number, `true`, or `false` in
  quotes, since YAML reads them as something other than text.
- `absent: true` deletes the variable. One that the profile doesn't list stays,
  unless an apply [fully owns](#full-section-ownership) `variables`.

**Don't put a secret in a variable.** GitHub shows variables in workflow logs,
anyone who can read your profiles can read the value, and Git keeps it after
you change it. Plans warn when a value looks like a well-known secret, such as
a GitHub token or a private key, but they don't stop you. The web app
[asks before it saves one](web-app.md#share-variables). Use a GitHub Actions
secret instead.

`capture` leaves a repository's variables out, those of its environments
included, since they often belong to that repository alone. To start a shared
variable from one a repository has, capture it by its name:

```sh
repotted capture octo-org/app --kind variable --name APPLE_TEAM_ID --output APPLE_TEAM_ID.yaml
```

The file has no owner type, so profiles for organizations and for personal
accounts can both use it.

### Share a variable

Keep a value that several repositories use in a file of its own, and change it
there once:

```yaml
# APPLE_TEAM_ID.yaml
kind: variable
variables:
  - name: APPLE_TEAM_ID
    value: A1B2C3D4E5
```

The file holds exactly one variable, with an optional draft of the same name
and an optional owner type. List its path under `references.variables` in a
profile to give it to each repository, or in an environment to give it to that
environment:

```yaml
references:
  variables: [APPLE_TEAM_ID.yaml]
environments:
  - name: app-store
    references:
      variables: [ASC_API_ISSUER_ID.yaml]
```

The web app keeps shared variables in
[a library of their own](web-app.md#share-variables).

You can also apply the file directly or assign it to a repository, as a
profile. [How references resolve](#how-references-resolve) says which value
wins, and what changing or removing the file does.

## Secrets

`secrets` lists the names of the GitHub Actions secrets a repository needs. A
name listed inside an environment is for jobs that use that environment. A
plan then says which of them GitHub has and which are missing:

```yaml
secrets:
  - name: NPM_TOKEN
environments:
  - name: app-store
    secrets:
      - name: ASC_API_KEY
```

- A `name` follows the same rule as a [variable's](#variables).
- An entry has no `value`. Repotted refuses a file with one, or with any other
  key it doesn't know there, and never repeats what was written.
- A name on its own can't be shared from a file as a variable can, but a
  [reusable environment](reusable-environments.md) brings its names to every
  repository that uses it.

**Never put a secret's value in a profile.** Anyone who can read your profiles
could read it, and Git would keep it. GitHub never gives out a secret's value
either, so Repotted can say that a secret is set, and when it was last
updated, but not what it holds. The web app
[asks for the value](web-app.md#enter-the-values-of-secrets) when you review an
apply. You can also set a missing one on GitHub, or with the GitHub CLI, which
asks for the value too:

```sh
gh secret set NPM_TOKEN --repo octo-org/app
gh secret set ASC_API_KEY --repo octo-org/app --env app-store
```

A missing secret is a note in the plan, not a change. A repository that lacks
one still matches its profile. Repotted sets a secret only when you enter its
value in the web app, or choose a
[filler value](web-app.md#use-a-filler-value) there for a missing one. It never
deletes one:
there is no `absent: true` for one, and taking a name out of a profile leaves
the secret on GitHub. Deleting a whole environment does delete its secrets.

`capture` leaves secret names out, and doesn't read them. In the web app, add
and remove names in the [**Secrets** tab](web-app.md#list-secrets) of a profile
or in an environment's form.

## Repository settings that name the repository

`description`, `homepage`, `visibility`, `topics`, the Pages `cname`, and the
`languages` of code scanning and code quality describe one repository, so
`capture` leaves them out and a profile that sets
them suits few repositories. A plan that changes `visibility` warns what the
change does beyond the setting: making a repository public shows its history
to everyone, and making it private detaches public forks.

Repotted doesn't manage a repository's name or whether it's archived. Renaming
moves the repository, and an archived repository takes no other changes, so
both belong to one repository at one moment rather than to a profile.

## Security settings

`security_and_analysis` turns GitHub Advanced Security features on and off,
each as `{ status: enabled }` or `{ status: disabled }`. GitHub reports it only
to repository admins, so a plan skips it with a warning otherwise.

`vulnerability_alerts` is Dependabot alerts, and `automated_security_fixes` is
Dependabot security updates, which need the alerts. A plan skips the updates
setting while the alerts are off, including when the profile turns them off.

Some settings only hold together. With standard Dependabot runners, GitHub
keeps no runner labels or group, so a plan skips them with a warning. Code
scanning and code quality use a `runner_label` only with labeled runners, and
`runner_label: null` means no label. A configured setup runs on standard
runners unless the profile names another type, so a label there is skipped
with a warning, as is a labeled runner type, or a `null` label, that would
leave labeled runners without a label. A setup that is not configured keeps no
runner or setup options. To move an earlier profile's labeled runners to
standard ones, set `runner_type: standard`; the earlier profile's label is
ignored. Naming OIDC
`include_claim_keys` stops using the default subject, and claim keys next to `use_default: true` are skipped, since GitHub
ignores them.

## Labels

Labels match by name, without regard to case, as GitHub does. A `color` or
`description` the profile leaves out keeps the repository's value, and
`description: ''` clears it. `color` is six hex digits, with or without `#`.
Quote it, because YAML reads `000000` as a number:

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

To rename a label, list its old names in `renamed_from`. On a repository that
has an old name and not the new one, Repotted renames the old label, so its
issues and pull requests keep it. Once it's renamed, the old name matches
nothing, so the same profile can roll the rename out to other repositories.
When a repository has both the new name and an old one, Repotted updates the
new label, leaves the old one as it is and warns: GitHub can't merge two
labels, and deleting the old one would take it off its issues. When it has
several old names, the first one listed is renamed and the plan warns about
the rest. An old name can't be a label the profile lists, including one it
gets from a profile applied before it, so rename that label in that profile. Two labels
can't claim the same old name. A draft label that another label renames from
gets a warning: the rename still applies, since drafts never change what
applies.

## Autolinks and Pages

Autolinks match by `key_prefix`. GitHub can't change an autolink, so one that
differs from the profile is deleted and made again; the plan shows both.

A `pages` section that describes a site the repository doesn't have creates
it, then sets the custom domain and HTTPS, which creating a site can't. A new
site built from a branch needs `source.branch`. GitHub may refuse HTTPS until
the new site has a certificate, so a second apply can be needed for it. A
`source` the profile names part of keeps the rest of the live source.

## Merge settings

Repotted checks merge settings against what GitHub accepts, first in the
profile alone and again when it plans, with the profile laid over the
repository's settings:

- At least one merge method stays on.
- Each commit title and message pair is one that the repository settings page
  offers. When planning, a pair is checked only when the profile names its
  title or its message, since Repotted sends neither otherwise.

A profile that breaks either rule stops at planning, before anything is
written.

## Apply several profiles

A profile stands on its own: it can't extend another profile. To share a
setup, keep what every repository has in one profile and what differs in
others, and apply them together, such as a shared `node` profile and an
`npm-package` profile. In the web app, assign profiles to a folder of
repositories and to a repository itself. A staged apply lists them in
`extends`, and they apply in that order, so later profiles override earlier
ones:

```yaml
apply_to: octo-org/app
extends: [node.yaml, npm-package.yaml]
```

A later profile changes only what it sets itself:

- Settings merge key by key, and so do the keys of an object of settings,
  such as `selected_actions` or `code_scanning_default_setup`.
- `pages: { absent: true }` replaces an earlier site, and a site replaces an
  earlier `absent`.
- A ruleset, environment, variable, secret, label, or autolink replaces the earlier entry
  of the same name or prefix whole, an environment with its variables and secret names. Entries with new names go after the earlier ones.
- Drafts merge the same way, but only with drafts: a draft replaces an earlier
  draft of the same key, name or prefix, and never an entry or setting that
  applies.

Repotted checks the profiles after it merges them, so an earlier profile may
leave out something that each profile applied after it adds.

Within each file, ruleset, environment, variable, secret, and label names and autolink prefixes
must be unique among entries that apply, and separately among drafts.
Environment, variable, secret, and label names match without regard to case. Repotted refuses
duplicates before merging and reports the file that contains them.

Repotted refuses a profile listed twice, and profiles for different
[owner types](#owner-type). When a later profile removes a ruleset,
environment, variable, label, autolink or Pages site that an earlier one adds, with
`absent: true`, Repotted warns, since that is easy to miss.

[`examples/base.yaml`](../../examples/base.yaml) is a shared setup, and
[`examples/repotted.yaml`](../../examples/repotted.yaml) is what one
repository adds to it; they apply in that order.

A profile file that names a profile in `extends` doesn't load, so it
never applies without what it named. Copy the settings it needs from that
profile into the file, or apply the two profiles together, then remove the
`extends` line. In the web app, **Remove invalid configuration** takes it out.

## A repository's own settings

Settings that only one repository needs don't have to be a profile. Keep
them as that repository's own settings, in a file that names it:

```yaml
kind: repository
apply_to: octo-org/app
actions:
  selected_actions:
    additional_patterns_allowed: [octo-org/build@*]
```

The file sets what a profile can set, except drafts. It merges as a later
profile does, and always comes last, so it wins over every profile the
repository uses. Repotted refuses to apply it to any other repository, to
apply a profile after it, or to reference it as a reusable definition.

`additional_patterns_allowed` adds to the allowed action patterns without
replacing them. The patterns join the list the repository's profiles set, or
the one GitHub has when no profile sets any. Only a repository's own settings
and the one-off edits of an apply can hold it. As in a profile,
`patterns_allowed` replaces the whole list. Any other list replaces an
earlier one too.

In the web app, a repository's own settings are
[edited from its panel](web-app.md#give-a-repository-its-own-settings), which
keeps them in `repositories/<owner>/<name>.yaml` in your profiles folder. A
name that starts with a dot gets a `+` before it, as in
`repositories/octo-org/+.github.yaml`, since a sync leaves hidden files out. They
have to stay there: a file anywhere else, or under another repository's name,
isn't taken for its settings, and no profile applies to that repository until the file is put right. With
the [command line](cli.md#stage-an-apply), name the file as the last
`--profile`.

## Owner type

GitHub has some settings for repositories that organizations own and not for
ones that personal accounts own, such as who can fork a private repository,
push rulesets, and teams. `owner_type` says which kind of owner a profile is
for:

```yaml
owner_type: user # or organization
```

- `user` is for repositories that personal accounts own. Repotted refuses a
  setting, value, ruleset target, rule, bypass actor, or environment reviewer
  that only organizations have.
- `organization` is for repositories that organizations own. It takes
  everything, including the settings only organizations on GitHub Enterprise
  Cloud have, such as Pages `public` and `secret_scanning_validity_checks`.
- Leaving it out makes the profile for any owner. It takes everything, and
  GitHub refuses what a repository's owner doesn't have when the plan applies.
  A profile that both kinds apply leaves it out.

[Settings coverage](../developer/settings-coverage.md#owners) lists what only
some owners have, with GitHub's docs for each. Repotted refuses a draft
setting the type doesn't have, and warns of a draft ruleset or environment
that has something the type doesn't, since a draft may be unfinished.

A reusable definition that names a type gives it to a profile that references
it and names none. Profiles applied together take the type of the last one
that names it, and they can't mix types: a personal profile can't be applied
with an organization one.

`plan`, `apply`, a batch and the web app refuse a repository whose owner is the
other kind, before they read anything else. To use a profile's settings for the
other kind, copy the profile and change the copy's type with
`profile <file> --owner-type user|organization|any`. The change leaves what the
new type doesn't have not managed: it removes those settings, drops a push
ruleset, and keeps a ruleset or environment without the rules, bypass actors,
or team reviewers it can't have. `--json` lists what each type change would
remove under `owner_changes` first, drafts included. A reusable definition the
profile references that sets something the new type doesn't have, which the
profile doesn't override, stops the change, and the message names the
definition, since only the definition can drop it.

`capture` writes the captured repository's owner type, and leaves out, with a
warning, anything GitHub reports that the owner doesn't have. When GitHub
refuses to show such a setting, the warning says the owner doesn't have it,
not that GitHub refused.

## How changes apply

A plan lists its changes in the order they apply: repository and merge
settings, then security settings, then Actions settings, custom properties,
Pages, and autolinks, then Actions policies, then rulesets, then environments with their variables, then the repository's variables, then labels. Within
each, Repotted orders the writes so the repository stays protected throughout.
For example, a new ruleset exists before a ruleset it replaces is deleted,
and labels are deleted, then renamed, then updated, then created.

Settings that need another setting apply after their prerequisites. For
example, if a profile enables Actions and configures code scanning default
setup or code quality setup, Repotted enables Actions first. If the profile
leaves Actions unmanaged and Actions is disabled, setup configuration is
skipped with a warning. Repotted does not enable unmanaged settings. A profile
that turns off a setup and Actions turns off the setup first.

[Plan and apply](cli.md#plan-and-apply) describes how to review and apply a
plan.

## Reusable Actions policies

An Actions policy is a named policy from GitHub's **Actions** > **Policies**
page. It governs workflow execution through its enforcement status, workflow
paths, and rules for allowed actors and events. A repository can have several
policies. General Actions settings, such as enabled Actions, allowed actions,
workflow permissions, retention, and cache limits, stay in `actions`.

A reusable definition holds exactly one policy name in `actions_policies`,
with an optional draft of the same name and an optional owner type. It cannot
manage other sections. Its file path identifies it.

```yaml
# release.yaml
kind: actions-policy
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

`enforcement` is `active`, `evaluate`, or `disabled`. Evaluation needs GitHub
Enterprise. Omitting workflow targeting on a new policy includes every workflow;
omitting it in an update preserves its live targeting. Use `include: ['~ALL']`
and `exclude: []` to explicitly target all workflows. Actor rules use
`restrict_actions_actors` with `parameters.allowed_actors`, a list of actor
`id` and `type` pairs. Event rules use `restrict_action_events` with
`parameters.allowed_events`. See [GitHub's policy API](https://docs.github.com/en/rest/actions/policies)
for rule parameters and actor types.

Use a definition directly wherever you choose a profile: compare, stage,
apply, or assign it to a repository. Inherited organization and enterprise
policies remain outside repository control. To share it with profiles, list
its path in each one, beside those of other policies:

```yaml
references:
  actions_policies: [publish.yaml, quality.yaml, release.yaml]
actions:
  default_workflow_permissions: read
```

## How references resolve

A profile references reusable [Actions policies](#reusable-actions-policies),
[rulesets](#reusable-rulesets), [environments](reusable-environments.md) and
[variables](#share-a-variable) under `references`, by paths that resolve from the file containing the
reference. Profiles applied before this one come first, then the definitions it
references, then its inline entries, then staged one-off edits. A policy,
ruleset, environment or variable replaces an earlier one of the same name whole. When
several profiles are applied together, each one's references apply at that
profile's position.

An environment's own `references.variables` are filled in first, wherever the
environment is defined. So an environment that replaces an earlier one brings
its own variables and none of the earlier one's.

Two references in one profile, or in one environment, cannot supply the same name. A missing or invalid
definition, or a reference to another kind of definition, blocks resolution.
The source display identifies the definition supplying each value, and editing
an inline value or saving the profile preserves its references.

Saving a shared definition changes every profile that uses it the next time
that profile is read; it does not write to GitHub. Repositories that the
definition or one of those profiles is assigned to show as changed. Apply reads
the sources again and refuses changed writes until you review a fresh plan.

Partial management applies to definitions too: the fields they omit, and
policies, rulesets, environments and variables they don't name, stay unchanged. Removing a
reference or deleting a definition leaves the live policy, ruleset,
environment or variable in place, unless an apply [fully owns](#full-section-ownership)
that section. To delete one, name it with `absent: true`.

Definitions sync, duplicate, and move with profiles. Moves update relative
references, those of environments included, and deletion refuses definitions
that a profile or another definition still references.
Update the profiles that use a shared definition before deleting it.

The web app keeps policies, rulesets, environments, and variables in libraries of their own; see
[Shared definitions](web-app.md#shared-definitions).

## Full section ownership

Partial management is the default. A profile or reusable definition manages
only the values it names. A staged apply can explicitly own the sections that
are lists of entries: autolinks, Actions policies, rulesets, environments,
variables, or labels. Select **Full section ownership** while editing a one-time apply, or
set `authoritative` on its staged file:

```yaml
apply_to: octo-org/service
extends: [base.yaml, service.yaml]
authoritative: [rulesets, environments]
```

Repotted resolves the entire ordered combination and its references and
one-off edits first. It then removes repository entries outside that final
desired set. An owned section omitted from the combination is an explicitly
empty desired set and removes every repository entry in that section. An
unselected section remains partially managed. Drafts are outside the effective
desired set and do not protect live entries from pruning; exclude an entry to
keep it while its definition is drafted. Ownership is an apply option;
it does not edit the source profiles or save an assignment.

Within a retained entry, omitted fields keep their live values. This includes
ruleset conditions, target, enforcement, rules, bypass actors and rule
parameters; environment wait timers, reviewers, self-review protection,
administrator bypass and deployment patterns; and label colors and
descriptions. Explicit lists replace lists, and an empty list clears them.
Names identify rulesets exactly; environment, variable, and label names match without
regard to case. A label's rename sources are kept until its rename applies.
Inherited organization rulesets remain outside repository control, and the plan
says so for a repository that an organization owns. Environment secrets,
variables and custom protection rules are outside this ownership model: owning
`variables` covers the repository's own, and a kept environment's secrets, and
the variables the profile doesn't list for it, remain untouched. `secrets` can't
be owned, so no apply deletes a secret for not being listed.

Deleting an environment also deletes its secrets and variables. Deleting a
label removes it from issues and pull requests. Every removal appears in the
review, with these consequences. **Leave out** protects an entry from both
updates and pruning for that apply. Excluding a whole section leaves it alone.
Exclusions never expand the set of entries removed.

Only these list sections support full ownership. Repository settings, merge
methods, Actions settings, security, custom properties and Pages are fixed
sets of settings, not lists of entries, so they cannot be selected.

Ownership requires complete reads of every selected section, including all
pages and retained environment deployment patterns. Missing sources, invalid
references, ambiguous live names, refused reads or unsupported endpoints stop
the plan. Apply enumerates again, and refuses a plan whose writes changed
since review, including newly added live entries.
