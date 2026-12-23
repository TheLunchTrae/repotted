# Settings coverage

Repotted aims to manage every repository setting that GitHub's REST API can
both read and set. This page explains how a profile's settings reach
GitHub's API and which GitHub App permissions they need, what Repotted
leaves out on purpose, and the options on GitHub's settings pages that have
no API at all.

The inventory was made from GitHub's OpenAPI descriptions for api.github.com
and GitHub Enterprise Cloud, in
[github/rest-api-description](https://github.com/github/rest-api-description),
and GitHub's docs. When GitHub adds a setting, add it to
`schema.ts`, the adapter for its section, `permissions.ts` when it needs a
permission other than Administration, the web app's
`packages/web/src/app/profile-editor/setting-fields.ts` (or, for a setting the app leaves to
the YAML, the list of those in its `profile-editor.test.ts`), and this page.

## How a setting is wired

Most repository settings are fields of `GET` and `PATCH /repos/{owner}/{repo}`.
The rest each live at an endpoint of their own under the repository.
`packages/core/src/plan/endpoints.ts` describes those endpoints once, as data, and
reads and plans them all the same way:

- A `toggle` is on while a `GET` finds it on. `PUT` turns it on and `DELETE`
  turns it off. A `presence` toggle, `vulnerability_alerts`, is on whenever
  a `GET` finds it, so a `404` reads as off. The others say so in their
  `enabled` field. GitHub answers `404` while `immutable_releases` is off,
  and `automated_security_fixes` while Dependabot alerts are off, so those
  read a `404` as off too (`missingIsOff`). For the rest, a `404` means the
  repository doesn't have the feature.
- A `field` is one field of an endpoint, kept in the profile under its name.
  A field GitHub leaves out of its answer is unset, so a plan sets it.
- An `object` is several fields of an endpoint, kept together in the profile
  under the endpoint's key, such as `code_scanning_default_setup`. Its
  `schema` is its object in `schema.ts`, which names its fields. GitHub sends
  `null` for a field it leaves unset, so a `null` reads as unset unless the
  schema takes `null` there. A write sends the fields the profile names, plus
  the `carries` fields from the live value: every field for a `PUT`, which
  replaces what it's sent, and none for a `PATCH`, unless the endpoint lists
  its own. A carried `null` stays out. Three optional hooks keep a plan in
  line with what GitHub keeps:
  `fromGitHub` puts what GitHub reports in the form a write takes, `adjust`
  fills in fields GitHub ties to the ones a profile names and leaves out,
  with a warning, fields GitHub drops with the option chosen, and
  `identifying` names fields that a capture leaves out.

These hooks are why a plan settles after one apply:

- Dependabot runner labels and a runner group are dropped with standard
  runners, except the empty ones GitHub reports there, and labeled runners
  without exactly one label are skipped. An empty runner group stays out of
  a write.
- A code scanning or code quality runner label is dropped with standard
  runners, which a configured setup uses when no runner type is set, and a
  labeled runner type or a `null` label that would leave labeled runners
  without a label is skipped. A profile that sets the setup to not
  configured leaves out a runner type or label without a warning, so it can
  turn off an earlier profile's setup. One that names a runner for a setup the
  repository leaves not configured gets a warning. GitHub's docs don't
  describe this: it follows how GitHub reports these settings, which reads
  `null` for the label with standard runners and for both fields while not
  configured, and the fake GitHub models it.
- Code quality can report `rust`, which its write doesn't take, so a profile
  that names code quality `languages` on such a repository keeps showing the
  difference.
- Naming `include_claim_keys` for the OIDC subject claim sets
  `use_default: false`, and claim keys alongside `use_default: true` are
  dropped, because GitHub ignores them then.
- Code scanning reports `javascript` and `typescript` apart but takes
  `javascript-typescript`, so the two read as the one. `languages` describe
  one repository's code, so `capture` leaves them out of code scanning and
  code quality.

A setting the repository doesn't have, because of its plan, its owner or its
visibility, reads as unavailable. A plan skips it with a warning that gives
GitHub's reason, and `capture` leaves it out silently. A setting GitHub
refuses to show, with a `403`, is skipped with a warning in both, and the
warning names the permission it needs. A billed setting that GitHub answers
with a `402` while the account has no payment method on file, as it can for
the Actions cache limits, is skipped the same way, and its warning says a
payment method is missing. A `403` on a write stops apply, and
`describeFailure` names the permission too. Both come from
`requiredPermission` in `packages/core/src/github/permissions.ts`, which records the
permission GitHub's docs give for each endpoint that needs more than
Administration. The same tables let `lockChanges` mark a planned change the
App's installation wasn't granted, so a new endpoint that needs another
permission gets its row there.

## What a profile covers

`schema.ts` holds every key a profile takes, and
[Profiles](../user/profiles.md#sections) lists them by section. The
repository and merge settings are fields of `PATCH /repos/{owner}/{repo}`,
except those at endpoints of their own, which `repositoryEndpoints` in
`packages/core/src/plan/sections/repository.ts` lists with their paths.
`securityEndpoints` in `security.ts` lists the security settings outside
`security_and_analysis`, and `actionsEndpoints` in `actions.ts` the Actions
settings outside the permissions endpoints. The adapters in that folder read and write the
rest: Actions permissions (`/actions/permissions`, its `/selected-actions`
list and `/workflow` token permissions), topics, custom properties, Pages,
autolinks, Actions policies (`/actions/policies`), rulesets, environments and labels. `permissions.ts` gives the permission
each endpoint needs. The notes below are what the code doesn't say.

### `repository` and `merge`

`capture` leaves out `description`, `homepage`, `visibility` and `topics`,
because they describe one repository. It keeps `default_branch`, so a
captured profile applied to a repository without that branch fails there
with GitHub's `422`. A plan that changes `visibility` warns what the change
does beyond the setting.

### `actions`

`access_level` and `fork_pr_workflows_private_repos` apply to private
repositories only. `selected_actions.additional_patterns_allowed` isn't a
field of GitHub's: a plan joins it to `patterns_allowed`.

### `actions_policies`

Policies use the repository Actions policies API, not Actions permissions.
Reads and writes need Administration write permission. Organization and
enterprise policies are inherited and remain outside repository management.
Evaluation enforcement needs GitHub Enterprise.

### `security`

`security_and_analysis` is a field of the repository, which GitHub reports
to admins only. Its `secret_scanning_validity_checks` exists on GitHub
Enterprise Cloud only. GitHub reports
`security_and_analysis.dependabot_security_updates` too, but sets it only
through `automated_security_fixes`, so the profile has only the latter.
Security updates need Dependabot alerts: a plan skips the updates setting
while the alerts are off, including when the profile turns them off. In
`code_scanning_default_setup` and `code_quality_setup`,
`runner_label` goes with labeled runners, and `null` is no label, as GitHub
reports it; the schema takes no empty label. Dependabot's `runner_group` is a
string, and GitHub's `null` group reads as `""`.

### `custom_properties`, `pages`, `autolinks`

Custom properties are defined by the organization, so a profile can set any
property name, and a personal repository has none. Pages `public` exists only
on GitHub Enterprise Cloud. `capture` leaves out the custom domain and `public`,
which follow one repository. A new site built from a branch needs
`source.branch`; a plan skips one without it. A new site has no certificate
at first, so GitHub may refuse `https_enforced` in the update that follows
the create, and a second apply sets it. GitHub can't change an autolink, so
the plan deletes and makes again one that differs.

### `rulesets` and `environments`

Rulesets cover branch, tag and push protection. Environments include their
deployment branch policies. GitHub's REST description leaves out an
environment's `can_admins_bypass`, but its list and update endpoints read
and write it, and an update that leaves it out turns it back on, so every
environment write sends it.

### `labels`

`/labels` lists, creates, renames and deletes the repository's issue and pull
request labels, by name. A rename is a `PATCH` with `new_name`, which keeps the
label on its issues; `renamed_from` in a profile is how Repotted knows to make
one. GitHub can't merge two labels, so where a repository has the new name and
an old one, the plan leaves the old one and warns.

## Settings that depend on another

On GitHub's settings pages some options only show, or only take a change,
while the setting above them has a certain value. The web app's editor
does the same, so a profile reads like the page it sets. Core's
`profiles/setting-dependencies.ts` owns these conditions, which
`setting-fields.ts` uses for each field:

- **Hidden**: GitHub leaves the option off the page. The tab leaves the row
  out, and search and the filters don't find it.
- **Off**: GitHub shows the option greyed out. The row stays in place and
  can't be changed, and it names the setting and the value that turn it off.

A setting that turns others off lists those the profile still names, and a
value that would turn off settings with a value asks first.
The engine uses the same conditions to omit inactive settings from captures
and saved edits, and to ignore them with a `not_applicable` warning during
planning. [Setting dependencies](architecture.md#setting-dependencies) explains
how it resolves the conditions against profiles and live state.

| Setting                                                                                                                          | Depends on                              | While               | Shown  |
| -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ------------------- | ------ |
| `pull_request_creation_policy`, `pull_request_creation_cap.enabled`                                                              | `has_pull_requests`                     | `false`             | Hidden |
| `pull_request_creation_cap.max_open_pull_requests`, `.include_drafts`                                                            | `pull_request_creation_cap.enabled`     | `false`             | Hidden |
| `merge_commit_title`, `merge_commit_message`                                                                                     | `allow_merge_commit`                    | `false`             | Hidden |
| `squash_merge_commit_title`, `squash_merge_commit_message`                                                                       | `allow_squash_merge`                    | `false`             | Hidden |
| `actions.allowed_actions`, `actions.sha_pinning_required`                                                                        | `actions.enabled`                       | `false`             | Hidden |
| `actions.selected_actions.*`, the allowed action patterns among them                                                             | `actions.allowed_actions`               | `all`, `local_only` | Hidden |
| The three options under fork pull request workflows in private repositories                                                      | `run_workflows_from_fork_pull_requests` | `false`             | Off    |
| `automated_security_fixes`                                                                                                       | `vulnerability_alerts`                  | `false`             | Off    |
| Dependabot's `runner_group`, code scanning's and code quality's `runner_label`                                                   | their `runner_type`                     | `standard`          | Off    |
| Code scanning's `query_suite`, `threat_model`, `runner_type`                                                                     | `code_scanning_default_setup.state`     | `not-configured`    | Hidden |
| Code quality's `ai_findings_option`, `runner_type`                                                                               | `code_quality_setup.state`              | `not-configured`    | Hidden |
| Secret scanning's push protection, validity checks, non-provider patterns, AI detection and delegated bypass and alert dismissal | `security_and_analysis.secret_scanning` | `disabled`          | Off    |
| `pages.source.branch`, `pages.source.path`                                                                                       | `pages.build_type`                      | `workflow`          | Hidden |

A dependency carries down: a row under a hidden row is hidden too, whatever
its own setting's value, and a row under an off row is off, unless its own
setting hides it. Each field names only the one setting just above it, and
`ProfileEditor` follows the chain up, so an off row names the highest
setting that turns it off, and the highest visible setting that hides a row
lists it among the ones the profile still names. With **Actions**
off, for example, **Actions by GitHub** is hidden even while **Allowed actions**
holds **Selected**.

GitHub's docs describe what each setting needs but rarely whether the page
hides or greys an option, so the hide or off choice follows GitHub's settings
pages as Primer builds them: options that open under a checkbox or a choice
are hidden, and options that stay listed beside a parent that is off are
greyed. The fork pull request options and secret scanning's features are
the least certain; if GitHub's page treats one differently, change its
`hiddenRatherThanGreyedOut` in `setting-dependencies.ts` and this table.

With Actions turned off, only the options on the same card of GitHub's page
are hidden. Workflow permissions, access, fork pull requests, artifacts and
caches, and OpenID Connect stay editable, since GitHub's API still reads and sets
them while Actions is off, and they apply as soon as it is turned back on.

`actions.selected_actions.patterns_allowed` is a list in the editor, one
pattern a line; GitHub takes at most 1000. An empty list allows no patterns.
The editor checks each line against GitHub and searches for actions to add,
through `repotted check-actions` and `repotted find-actions`.

## Owners

Some settings exist only for repositories that organizations own, and a few
only for organizations on GitHub Enterprise Cloud. A profile's
[owner type](../user/profiles.md#owner-type) refuses them on a personal
profile, and the web app hides them there. `settingRules` and the sets
under it in `packages/core/src/profiles/owner.ts` list them, and the web app reads
them from there.

| What                                                                           | Who has it                        | GitHub's docs                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------ | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `repository.allow_forking`                                                     | Organizations                     | [Forking policy](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/managing-the-forking-policy-for-your-repository)                                 |
| `actions.access_level: user`                                                   | Personal accounts                 | [Actions settings](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository)                    |
| `actions.access_level: organization`                                           | Organizations                     | Same page                                                                                                                                                                                                              |
| `actions.fork_pr_workflows_private_repos`                                      | Organizations                     | Same page                                                                                                                                                                                                              |
| `security_and_analysis.advanced_security`, `code_security`                     | Organizations                     | [Security features](https://docs.github.com/en/enterprise-cloud@latest/code-security/getting-started/github-security-features)                                                                                         |
| `secret_scanning_ai_detection`                                                 | Organizations                     | [AI detection](https://docs.github.com/en/code-security/secret-scanning/copilot-secret-scanning/enabling-ai-powered-generic-secret-detection)                                                                          |
| `secret_scanning_non_provider_patterns`                                        | Organizations                     | [Non-provider patterns](https://docs.github.com/en/code-security/secret-scanning/using-advanced-secret-scanning-and-push-protection-features/non-provider-patterns/enabling-secret-scanning-for-non-provider-patterns) |
| `secret_scanning_delegated_alert_dismissal`                                    | Organizations                     | [Delegated alert dismissal](https://docs.github.com/en/code-security/how-tos/manage-security-alerts/manage-secret-scanning-alerts/enabling-delegated-alert-dismissal-for-secret-scanning)                              |
| `secret_scanning_delegated_bypass`, `secret_scanning_delegated_bypass_options` | Organizations                     | [Delegated bypass](https://docs.github.com/en/code-security/concepts/secret-security/delegated-bypass)                                                                                                                 |
| `secret_scanning_validity_checks`                                              | Organizations on Enterprise Cloud | [Validity checks](https://docs.github.com/en/code-security/concepts/secret-security/validity-checks); the field is only in the Enterprise Cloud OpenAPI description                                                    |
| `security.code_quality_setup`                                                  | Organizations                     | [Code Quality](https://docs.github.com/en/code-security/how-tos/maintain-quality-code/enable-code-quality)                                                                                                             |
| `custom_properties`                                                            | Organizations                     | [Custom properties](https://docs.github.com/en/organizations/managing-organization-settings/managing-custom-properties-for-repositories-in-your-organization)                                                          |
| `pages.public`                                                                 | Organizations on Enterprise Cloud | [Pages visibility](https://docs.github.com/en/enterprise-cloud@latest/pages/getting-started-with-github-pages/changing-the-visibility-of-your-github-pages-site)                                                       |
| Ruleset `target: push`                                                         | Organizations                     | [About rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets)                                                                          |
| `merge_queue` rule                                                             | Organizations                     | [Merge queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue)                                                       |
| `code_quality` rule                                                            | Organizations                     | [Available rules](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)                                                           |
| Bypass actors `OrganizationAdmin`, `Team`                                      | Organizations                     | [Creating rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository); a personal account has no teams                  |
| Bypass actors `EnterpriseOwner`, `EnterpriseRole`                              | Organizations on Enterprise Cloud | Only in the Enterprise Cloud OpenAPI description                                                                                                                                                                       |
| Environment reviewers of type `Team`                                           | Organizations                     | [Deployments and environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments); a personal account has no teams                                                       |

An organization profile takes the Enterprise Cloud settings too, since
whether an organization is on Enterprise Cloud is a plan, not a kind of
owner: GitHub refuses them on another plan when the plan applies, as it does
any setting a plan doesn't have.

Some limits aren't checked, because GitHub's docs don't settle them or they
turn on more than the owner:

- Dependabot's `runner_group` needs an organization's runner groups, but its
  `""` means no group, so a personal profile can still set it.
- The commit metadata rules, such as `commit_message_pattern`, are Enterprise
  plan rules for organization rulesets; the docs don't say whether a
  repository ruleset takes them.
- `visibility: internal` and `actions.access_level: enterprise` are
  Enterprise Cloud only, and the schema doesn't take them.
- `code_scanning_ai_scan` follows visibility as well as the owner.
- Several security settings, such as secret scanning on a private repository,
  depend on the repository's visibility and the owner's plan, so GitHub
  refuses them when the plan applies.

## Permissions the Repotted App needs

The Repotted App asks for Administration read and write, which most settings
need, Metadata read, which GitHub requires, and the permissions below, which
[The GitHub App](github-app.md) also lists. A setting that needs a
permission the App doesn't have yet needs it added to the App and to
`permissions.ts`, and the owner of each installation must accept it:

- Actions: read, to list environments, read the cache storage limit, and read
  the OIDC subject claim; write, to set the OIDC subject claim.
- Contents: read and write, to sync profiles with a config repository.
- Pages: read and write.
- Custom properties: read and write.
- Code scanning alerts: read, to read the code scanning AI Scan setting.
- Issues: read and write, for labels. GitHub also takes Pull requests for the
  labels endpoints, but Issues is the one `permissions.ts` names.

Without one, Repotted still plans everything else, and says which permission
the skipped setting needs. `listRepositories` names each installation that
hasn't accepted all of them, from `permissionsTheRepottedAppAsksFor`, and the
web app's one-off editor turns off each setting whose endpoint needs one,
through `permissionsMissingForProfilePart` in `plan/part-permissions.ts`.

## Left out on purpose

These have an API, but don't fit a profile:

- `name`: renaming moves the repository, so it belongs to one repository.
- `archived`: an archived repository takes no other change, so archiving
  belongs to one moment, not a description a plan keeps in line.
- `use_squash_pr_title_as_default`: GitHub is closing it down in favour of
  `squash_merge_commit_title`.
- Interaction limits (`/interaction-limits`): temporary by design, with an
  expiry.
- The pull request creation cap's bypass list: GitHub documents no way to read
  it back.
- Collaborators, team access, deploy keys, webhooks, secrets, variables,
  runners and labels: access, credentials and content rather than settings,
  and some hold secrets a profile file must never carry.
- Classic branch protection: rulesets cover it and can do more.
- Copilot code review settings: GitHub doesn't offer that endpoint to GitHub
  Apps or fine-grained tokens.
- Check suite preferences: kept per GitHub App, not per repository.
- The repository subscription: kept per user.
- Git LFS on or off (`PUT` and `DELETE /lfs`, Enterprise Cloud only): GitHub
  offers no way to read it, so Repotted can't plan it.

A list that a later change could add: secret scanning custom patterns, whose delete removes their alerts unless told otherwise.

## Settings with no API

These options appear on a repository's settings pages, but no REST endpoint
at the repository's level sets them, so no profile can. In the web app,
each one that belongs to a setting the app shows is a note under that
setting, not a control. "Config only" means
they can be set only through an organization's or enterprise's code security
configurations. "Read only" means the API reports them but can't set them.

General:

- Social preview image.
- Wikis: **Restrict editing to collaborators only**, under `has_wiki`.
- Issues: **Collaborators only**, under `has_issues`. Pull requests have
  `pull_request_creation_policy`, but issues have nothing like it.
- **Sponsorships**. The button's content comes from `.github/FUNDING.yml`.
- **Preserve this repository**, for the GitHub Archive Program.
- **Auto-close issues with merged linked pull requests**.
- **Include Git LFS objects in archives**.
- Pushes: **Limit how many branches and tags can be updated in a single push**.
- **Leave fork network**.
- **Enable anonymous Git read access**, GitHub Enterprise Server only: read
  only.

Moderation:

- Code review limits: **Limit to users explicitly granted read or higher
  access**.
- Reported content: read only, as a yes or no in the community profile.
- Pull request limits: the exemptions by account age and by merged pull
  requests, under `pull_request_creation_cap`.

Rulesets:

- The ruleset rule **Require secret scanning alerts are resolved**, in public
  preview.

Code security:

- Config only: **Dependency graph**, **Automatic dependency submission**,
  **Reachability analysis**, Dependabot's and code scanning's **Prevent direct
  alert dismissals**, **Extended metadata**, **Push protection for AI-detected
  secrets**, and on api.github.com **Validity checks**.
- No API: **Dependabot malware alerts**, **Dependabot rules**, **Grouped
  security updates** (use `groups` in `dependabot.yml`), **Copilot Autofix**,
  **Agentic Autofix**, and **Access to alerts**.
- Kept in files rather than settings: Dependabot version updates
  (`.github/dependabot.yml`) and secret scanning `paths-ignore`
  (`.github/secret_scanning.yml`).

Copilot:

- Code review: **Maximum review effort**, the auto-approval options, **Block
  reviews requested with an external Copilot license**, and the internet
  access allowlist.
- Cloud agent settings: read only, through a preview endpoint.
- Content exclusion: set per organization only.
- The cloud agent's plugins, runner and setup steps, kept in files under
  `.github/`.

Other pages:

- Planning: **Agent suggestions for issues**.
- Codespaces: prebuild configurations.
- Email notifications.
