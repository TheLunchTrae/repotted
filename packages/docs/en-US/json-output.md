---
title: JSON output
summary: >-
  What each command prints with --json, member by member, for scripts and other
  programs.
---

Add `--json` to a [command](command-line.md), and it prints one JSON document on
stdout instead of text. Only `login` prints two, one per line.

## Commands and exit codes

This script says how many changes a repository needs, or why it couldn't find
out:

```sh
if npx repotted plan octo-org/app --profile app.yaml --json > plan.json; then
  jq '.changes | length' plan.json
else
  jq -r '.error.message' plan.json
fi
```

| Exit code | Meaning                                                                                                                |
| --------- | ---------------------------------------------------------------------------------------------------------------------- |
| `0`       | It worked.                                                                                                             |
| `1`       | It failed, and the document is a [failure](#failures). Or it ran and something is left for you, as listed below.       |
| `2`       | The command was written wrong, such as an unknown command or option, a missing one, or options that don't go together. |

These also exit 1, with their usual document:

- `plan` of a batch, when a repository couldn't be planned
- `apply` of a batch, when a repository didn't finish
- `stage --everywhere`, when a repository kept its staged apply as it was
- `sync`, when a file is in conflict or was kept from GitHub
- `check-actions`, when a pattern is invalid, names something GitHub doesn't
  have, or couldn't be checked
- `status`, when you're signed out
- `login`, when the sign-in fails after the code

Repotted itself writes nothing to stderr with `--json`. What does appear there,
such as a deprecation notice from the GitHub client, isn't a failure.

Every command takes `--json` except `mcp`. `--help` and `--version` always print
text. `schema` prints the same document with and without it: a JSON schema
(Draft 7) of a profile file. With `--json`, it's on one line. An editor can use
it for [completion](command-line.md#get-completion-in-your-editor).

> Where a table says that a member is there only in some case, the document
> leaves it out otherwise. A member that can be `null` says so.

## Capture

`capture` prints a repository's configuration as a profile. With `--output`, it
also writes the YAML to that file.

```json
{
  "repository": "octo-org/app",
  "profile": {
    "owner_type": "organization",
    "repository": { "has_wiki": true }
  },
  "warnings": []
}
```

| Member       | What it holds                                                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `repository` | The repository it captured.                                                                                                         |
| `profile`    | The profile, with the same members as the [YAML](profile-file.md). With `--kind`, it's one reusable definition, and has `kind` too. |
| `warnings`   | What it left out, as [warnings](#warnings).                                                                                         |

Variables and the names of secrets are left out without a warning.
`--kind variable` captures one variable.

## Plan

`plan` prints what would bring a repository in line with a profile. `--out`
saves the same document, for `apply`.

```json
{
  "repository": "octo-org/app",
  "desired": {
    "repository": { "has_wiki": false },
    "secrets": [{ "name": "NPM_TOKEN" }]
  },
  "changes": [
    {
      "section": "repository",
      "action": "update",
      "target": "repository settings",
      "fields": [{ "field": "has_wiki", "from": true, "to": false }],
      "request": {
        "method": "PATCH",
        "path": "/repos/octo-org/app",
        "body": { "has_wiki": false }
      }
    }
  ],
  "secrets": [{ "name": "NPM_TOKEN", "state": "missing" }],
  "skipped": [],
  "warnings": [],
  "source": { "profile": "/home/me/profiles/app.yaml" },
  "access": { "role": "admin", "app": { "status": "unknown" } },
  "locks": []
}
```

| Member          | What it holds                                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `repository`    | The repository it's for.                                                                                                          |
| `desired`       | The profile that the plan brings it to, without drafts.                                                                           |
| `changes`       | Each [change](#changes), in the order that `apply` writes them. Empty when the repository already matches.                        |
| `secrets`       | Each [secret](#secrets) that the profile names. A missing one isn't a change.                                                     |
| `skipped`       | The profile's [drafts](#skipped-drafts), which the plan leaves out.                                                               |
| `warnings`      | What the plan left out, and what a change does beyond its fields, as [warnings](#warnings).                                       |
| `source`        | An object with the absolute path of what was planned: `profile` for a profile or definition file, or `staged` for a staged apply. |
| `access`        | Your role and the App's [access](#access-and-locks).                                                                              |
| `locks`         | The changes that this access [doesn't allow](#access-and-locks).                                                                  |
| `authoritative` | The sections it owns. There only with [full section ownership](profile-file.md#full-section-ownership).                           |
| `exclude`       | The keys of what it leaves alone. There only for a staged apply that leaves something out.                                        |
| `one_time`      | The `renames` and `deleted_secrets` of a staged apply, which a profile can't hold. There only for one that has some.              |

`apply` reads the source and its references again. If you move or delete one,
make a new plan.

### Changes

| Member         | What it holds                                                                                                                                                                                                                          |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `section`      | The section of the profile, such as `merge` or `rulesets`.                                                                                                                                                                             |
| `action`       | `create`, `update`, or `delete`.                                                                                                                                                                                                       |
| `target`       | What it writes, for people to read. Two targets can read the same, so find a list's entry by `entry`.                                                                                                                                  |
| `entry`        | The entry of a list that it acts on. There only for an autolink, Actions policy, ruleset, environment, variable, label, or secret.                                                                                                     |
| `fields`       | What it changes, each with `field`, `from`, and `to`. A side with no value is left out. A `create` lists what the new entry or site holds. The list is empty for a delete, except of a variable, and for a new label with only a name. |
| `request`      | The write to GitHub: `method`, `path`, and, when it sends one, `body`.                                                                                                                                                                 |
| `also_deletes` | The names of the `variables` and `secrets` that go with an environment. There only for its delete. A list that GitHub wouldn't show is left out, and a warning says so.                                                                |

`entry.name` is the name as the profile writes it, or an autolink's key prefix.
A change to part of an environment names the environment there, and the part
beside it:

```json
{ "name": "production", "branch_policy": { "name": "main", "type": "branch" } }
{ "name": "production", "variable": { "name": "REGION" } }
{ "name": "production", "secret": { "name": "NPM_TOKEN" } }
```

A branch policy's `type` is `branch` or `tag`.

GitHub can't edit an autolink. A plan changes one with a `delete` and a `create`
of the same `entry`, and the `fields` of the `create` say what differs.

### Secrets

| Member        | What it holds                                                      |
| ------------- | ------------------------------------------------------------------ |
| `name`        | The secret's name, as the profile writes it.                       |
| `environment` | The environment's name. There only for a secret of an environment. |
| `state`       | `set` or `missing`.                                                |
| `updated_at`  | When it was last set. There only for one that is set.              |

No value is ever in it. Secrets that GitHub wouldn't list aren't here, and a
warning says so. See [secrets in the profile file](profile-file.md#secrets).

### Skipped drafts

| Member    | What it holds                                                            |
| --------- | ------------------------------------------------------------------------ |
| `section` | The section of the profile.                                              |
| `target`  | A setting's key, an autolink's key prefix, or an entry's name.           |
| `unset`   | `true` for one that `drafts.unset` stops managing. There only for those. |

See [drafts](profile-file.md#drafts).

### Access and locks

| Member of access   | What it holds                                                                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `role`             | Your role on the repository: `admin`, `maintain`, `write`, `triage`, or `read`. `null` when GitHub doesn't say.                                        |
| `app.status`       | `installed` or `not_installed`, for the Repotted App on this repository. `unknown` with a token that can't read installations, such as `GITHUB_TOKEN`. |
| `app.permissions`  | The permissions that the installation was granted, by GitHub's key, such as `administration`. There only when installed.                               |
| `app.settings_url` | The installation's settings page. There only when installed.                                                                                           |

Each of `locks` has `change`, an index into `changes`, and `reason`, which says
what the change needs, such as `Needs Pages write`. A role other than `admin`
locks every change, and so does `not_installed`. What the access leaves unknown
locks nothing.

`apply` ignores both for a single repository, and tries every change. In a
[batch](#batches), it skips a repository that has locks.

### The plan of a staged apply

With `--staged`, the document also has these three. The file that `--out` saves
leaves them out.

| Member       | What it holds                                                                              |
| ------------ | ------------------------------------------------------------------------------------------ |
| `staged`     | The staged apply's `file`, `repository`, `profiles`, and `exclude`, as in [stage](#stage). |
| `exclusions` | How to leave each change out of the staged apply.                                          |
| `overridden` | What one of its profiles sets and a later one overrides.                                   |

Each of `exclusions` has:

| Member   | What it holds                                                                                                           |
| -------- | ----------------------------------------------------------------------------------------------------------------------- |
| `change` | The change's index in `changes`.                                                                                        |
| `field`  | The field that it leaves out. `null` for a whole entry of a list, or the Pages site.                                    |
| `key`    | What `stage --exclude` takes. A field inside an object of settings gives the whole object, which GitHub writes at once. |
| `edited` | `true` when the value is a one-off edit. Undo the edit rather than exclude it.                                          |

Each of `overridden` has:

| Member          | What it holds                                                                                                                                                                                                                                       |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `key`           | What is overridden, as `stage --exclude` takes it, such as `repository.has_wiki` or `rulesets/Main`. A field inside an object of settings has its own key here. Environments and labels are in lower case, and variables and secrets in upper case. |
| `value`         | What the earlier profile sets.                                                                                                                                                                                                                      |
| `profile`       | The earlier profile's file.                                                                                                                                                                                                                         |
| `overridden_by` | The later profile's file.                                                                                                                                                                                                                           |

## Apply

`apply` writes a saved plan and prints the changes it made. With `--json` it
needs `--yes`, since a program has no terminal to confirm in.

| Member       | What it holds                                                                  |
| ------------ | ------------------------------------------------------------------------------ |
| `repository` | The repository.                                                                |
| `applied`    | The [changes](#changes) it made, as in the plan. Empty when the plan had none. |

If the repository or its profile changed since the plan, or GitHub refuses a
write, you get a [failure](#failures) of kind `stale_plan` or `apply_failed`.

## Profile

`profile` prints a profile file with everything it references resolved. When you
give it edits, it saves them first and prints the result.

| Member                | What it holds                                                                                                                                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chain`               | The profile file, then each reusable definition that it or one of its environments references. Real paths, with links resolved.                                                                                                             |
| `profile`             | What a plan applies: the resolved profile, without its drafts.                                                                                                                                                                              |
| `drafts`              | Its [drafts](#drafts).                                                                                                                                                                                                                      |
| `warnings`            | Sentences, not objects: what stops a draft from applying as it stands, and which variables look like secrets.                                                                                                                               |
| `sources`             | The [file that sets each value](#sources).                                                                                                                                                                                                  |
| `owner_source`        | The file in `chain` that sets the [owner type](profile-file.md#owner-type), which is `profile.owner_type`. `null` for a profile for any owner.                                                                                              |
| `owner_changes`       | What a [change of owner type](#owner-changes) would stop managing.                                                                                                                                                                          |
| `kind`                | `actions-policy`, `ruleset`, `environment`, or `variable` for a reusable definition, or `repository` for a repository's [own settings](profile-file.md#a-repositorys-own-settings). There only for those.                                   |
| `references`          | The [definitions it references](profile-file.md#reusable-definitions), as the file lists them. There only when it has any.                                                                                                                  |
| `linked_environments` | Each environment that references variables, by its name in lower case, with its `references` as the first file would write them. In `profile`, the same environment has the variables themselves. There only when an environment does this. |

With `--preview`, it saves nothing and prints only `before` and `after`: what
the profile applies before and after the edits, each as a string of profile
YAML.

### Drafts

| Member                                                                            | What it holds                                                    |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `repository, merge, actions, security, custom_properties, pages`                  | An object of draft settings each.                                |
| `autolinks, actions_policies, rulesets, environments, variables, secrets, labels` | A list of draft entries each, with `draft: true` on every entry. |
| `unset`                                                                           | The keys that finishing the draft stops managing.                |

A member with no drafts is left out.

### Sources

```json
{
  "actions": {
    "enabled": "/home/me/profiles/app.yaml",
    "selected_actions.verified_allowed": "/home/me/profiles/app.yaml"
  },
  "rulesets": { "Main": "/home/me/profiles/rulesets/main.yaml" }
}
```

It has every section, even one with nothing set. Settings go by key, and a key
inside an object of settings is `object.key`. Autolinks go by key prefix, and
the entries of the other lists by name. `drafts` holds the same for drafts, and
its `unset` goes by each key it lists.

A value whose file is the first of `chain` is set in the profile itself.

### Owner changes

`owner_changes` has two lists, `user` and `organization`. Each names what the
first file would no longer manage if you changed it to that type:

- settings by path, such as `repository.allow_forking`
- rulesets and environments by name, such as `rulesets/Main`
- drafts with `drafts.` in front, such as `drafts.pages.public` or
  `drafts.rulesets/Main`

## Stage

`stage` with a file prints a [staged
apply](command-line.md#change-something-for-one-apply-only), after any edits you
give it. With a folder, it prints a [batch](#batches).

| Member                       | What it holds                                                                                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `file`                       | The staged apply's real path. It's also the first of `chain`.                                                                                               |
| `repository`                 | The repository it applies to.                                                                                                                               |
| `authoritative`              | The sections it fully owns, or an empty list.                                                                                                               |
| `profiles`                   | The real paths of the profiles it starts from, in the order they apply. Empty when it starts from the repository as it is.                                  |
| `exclude`                    | What it leaves out, as the file holds it.                                                                                                                   |
| `one_time`                   | Its `renames` and `deleted_secrets`, as in the [plan](#plan). There only when it has some.                                                                  |
| `profile`                    | What its plan brings the repository to: the profiles with the one-off edits over them, without what it excludes.                                            |
| `drafts`                     | The drafts of the profiles it starts from, which its plan leaves out. A staged apply has none of its own.                                                   |
| `warnings`                   | Sentences, as for [profile](#profile). They also name each exclusion that leaves nothing out, and each later profile that removes what an earlier one adds. |
| `sources`                    | As for [profile](#sources), without the excluded values. A value whose file is the first of `chain` is a one-off edit.                                      |
| `chain, linked_environments` | As for [profile](#profile).                                                                                                                                 |

With `--discard`, it prints only `discarded`, the file's path.

## Batches

`stage`, `plan`, and `apply` print other documents for a
[batch](command-line.md#apply-to-several-repositories), one apply to several
repositories.

### Stage a batch

| Member     | What it holds                                                                             |
| ---------- | ----------------------------------------------------------------------------------------- |
| `folder`   | The batch folder's real path.                                                             |
| `id`       | Tells the batch from one started again in the same folder.                                |
| `profiles` | The profiles that new repositories start from, in the order they apply, or an empty list. |
| `members`  | The repositories in it.                                                                   |

Each of `members` has:

| Member       | What it holds                                                                                  |
| ------------ | ---------------------------------------------------------------------------------------------- |
| `repository` | The repository.                                                                                |
| `file`       | Its staged apply.                                                                              |
| `left_out`   | `true` when it's left out of plans and applies.                                                |
| `joined`     | `true` for a staged apply that joined the batch as it was.                                     |
| `profiles`   | The profiles it started from, when they are its own rather than the batch's. Otherwise `null`. |

Some options change what is printed:

| With               | It prints                                                                                                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--everywhere`     | The batch, with `changed`, the repositories whose staged apply changed, and `refused`, those that kept theirs, each with `repository` and `message`. A repository with nothing to change is in neither. |
| `--repo`           | That repository's staged apply, as for [stage](#stage).                                                                                                                                                 |
| `--repo --discard` | `repository`, `file`, `kept`, and `batch`. `kept` is `true` for a staged apply that joined the batch, which stays. `batch` is the batch as it is now, or `null` when it ended.                          |
| `--discard`        | `discarded`, the folder's path, and `warnings`, each with `repository`, `file`, and `message`.                                                                                                          |

The warnings of `--discard` are about files that Repotted can't verify as that
repository's staged apply. They stay where they are, and the batch still ends. A
staged apply that joined the batch stays too, without a warning.

### Plan a batch

The same document goes to stdout and to the file that `--out` saves.

| Member         | What it holds                                                                     |
| -------------- | --------------------------------------------------------------------------------- |
| `batch`        | The batch folder's real path.                                                     |
| `id, profiles` | As above.                                                                         |
| `plans`        | One plan for each repository that could be planned.                               |
| `left_out`     | Each repository left out of the batch, with `repository` and `file`.              |
| `failures`     | Each repository that couldn't be planned, with `repository`, `file`, and `error`. |

Each of `plans` is the [plan of a staged apply](#the-plan-of-a-staged-apply),
and also has:

| Member           | What it holds                                                                                                                            |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `file`           | Its staged apply.                                                                                                                        |
| `digest`         | That file's SHA-256 when it was planned.                                                                                                 |
| `batch_profiles` | The profiles that the batch starts this repository from. `staged.profiles` can differ, when the staged apply joined the batch as it was. |

An `error` has:

| Member    | What it holds                                                                                                                                |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `kind`    | `signed_out`, `owner_mismatch`, or `error`, as for any [failure](#failures).                                                                 |
| `message` | What went wrong.                                                                                                                             |
| `status`  | The HTTP status that GitHub answered with, or 500 when GitHub couldn't be reached. `null` when the failure had nothing to do with a request. |

### Apply a batch

| Member    | What it holds                                                   |
| --------- | --------------------------------------------------------------- |
| `batch`   | The batch folder's path.                                        |
| `results` | One result for each repository it was asked to apply, in order. |

Each result has `repository`, `status`, and `ended`, which is `true` when the
repository's staged apply ended and it left the batch. The status says what else
it has:

| Status         | Meaning and members                                                                                                                                        |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `applied`      | Done. `applied` has the changes made.                                                                                                                      |
| `in_line`      | The plan had no changes, and planning again found none either.                                                                                             |
| `left_out`     | Not tried. The batch no longer holds it as you reviewed it: it was left out or taken out, or the batch ended or started again.                             |
| `locked`       | Not tried. `locks` says why, as in the plan.                                                                                                               |
| `changed`      | Not tried. Its staged apply changed after the review.                                                                                                      |
| `stopped`      | Not tried. With `--stop-on-failure`, an earlier one was `stale`, `apply_failed`, or `failed`.                                                              |
| `stale`        | The repository or its profiles changed since the plan. Has `message` and `current`, as for `stale_plan`.                                                   |
| `apply_failed` | A write failed partway. Has `message`, `applied`, `failed`, `reason`, and, for a rate limit, `rate_limited`, as for the [failure](#failures) of that kind. |
| `failed`       | Something else went wrong. `error` is as in the plan's [failures](#plan-a-batch).                                                                          |

`apply` exits 0 only when every status is `applied`, `in_line`, or `left_out`.

## Profiles

`profiles` lists the `.yaml` and `.yml` files in a folder and its subfolders. It
exits 0 even when some have problems.

```json
{
  "profiles": [
    {
      "name": "web",
      "folder": "team/apps",
      "file": "/home/me/profiles/team/apps/web.yaml",
      "problem": null,
      "owner_type": "organization"
    }
  ]
}
```

| Member           | What it holds                                                                                                          |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `name`           | The file name without its extension.                                                                                   |
| `folder`         | The subfolder, with `/` between its parts, or an empty string for the folder itself.                                   |
| `file`           | The absolute path. For a file without a problem, links are resolved.                                                   |
| `problem`        | Why the file can't be used, or `null`.                                                                                 |
| `owner_type`     | `user` or `organization`. `null` for any owner, or a file with a problem.                                              |
| `kind`           | As for [profile](#profile). There only for a reusable definition or a repository's own settings.                       |
| `repository`     | The `owner/name` that the own settings are for. There only for those.                                                  |
| `ruleset_target` | `branch`, `tag`, or `push`. There only for a reusable ruleset whose file sets its `target`.                            |
| `variable`       | The variable's `name` and `value`. There only for a reusable variable.                                                 |
| `references`     | The absolute paths of the definitions that it and its environments reference, in one list. There only when it has any. |

`ruleset_target` and `variable` are there even for a file with a problem, when
they can be read, but not for one that only removes the ruleset or variable.

A folder's own files come first, by file name, then each subfolder's, by name.
Subfolders whose names start with a dot, and links to folders, are left out.

## Sync

`sync` prints what it [moved between a folder and
GitHub](command-line.md#sync-profiles-with-github). It exits 1 when `conflicts`
or `refused` isn't empty.

| Member           | What it holds                                                                                                                                                         |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `repository`     | The config repository.                                                                                                                                                |
| `path`           | The folder in that repository, or an empty string for its root.                                                                                                       |
| `branch`         | The branch it synced with.                                                                                                                                            |
| `commit`         | The branch's commit after the sync, or `null` for an empty repository.                                                                                                |
| `pulled, pushed` | The files it took from GitHub, and those it sent, deletes included.                                                                                                   |
| `conflicts`      | The files that changed on both sides.                                                                                                                                 |
| `refused`        | The files it left as they are on both sides, each with `file` and `reason`: those over 1 MB, and those kept from GitHub because their `secrets` hold more than names. |

Files go by their path in the folder.

## Repositories

`repos` lists the repositories that your account administers.

| Member                  | What it holds                                                                                                           |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `source`                | `installations` or `admin`, which says how the list was made.                                                           |
| `repositories`          | The repositories, by name.                                                                                              |
| `missing_permissions`   | The installations of the App that haven't accepted every permission it asks for.                                        |
| `refused_installations` | The installations whose repositories GitHub won't list, such as a suspended one. Their repositories aren't in the list. |

With a Repotted App sign-in, `source` is `installations`, and the list has only
repositories that the App is installed on. Any [other
token](command-line.md#use-a-token-instead) gets `admin` and every repository
that the account administers, though the token itself may not be allowed to
change them. The last two members are then empty.

| Member of a repository | What it holds                                                              |
| ---------------------- | -------------------------------------------------------------------------- |
| `full_name`            | The repository, as `owner/name`.                                           |
| `private, archived`    | `true` or `false`.                                                         |
| `owner_type`           | What owns it: `user` or `organization`, or `null` when GitHub doesn't say. |
| `topics`               | A list of its topics.                                                      |
| `pushed_at`            | When it was last pushed to, or `null` when GitHub doesn't say.             |

| Member of an installation | What it holds                                                                                                    |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `owner`                   | The account that the App is installed on.                                                                        |
| `permissions`             | In `missing_permissions`: the permissions to accept, by their names on the App's settings page.                  |
| `reason`                  | In `refused_installations`: GitHub's own words.                                                                  |
| `settings_url`            | The installation's settings page, where an owner can [accept permissions](applying.md#changes-that-need-access). |

`missing_permissions` names only installations that hold a listed repository.

## Check actions

`check-actions` looks up what each [allowed action
pattern](command-line.md#check-allowed-actions) names. It exits 0 only when
every status is `match`, `owner`, or `unchecked`.

```json
{
  "checks": [
    {
      "pattern": "actions/checkout@v6",
      "blocks": false,
      "status": "match",
      "repository": "actions/checkout",
      "archived": false,
      "ref": "v6",
      "ref_kind": "tag"
    }
  ]
}
```

There is one check for each pattern, in order. Each has `pattern` and `status`.
Every one but `invalid` has `blocks`, which is `true` for a pattern that starts
with `!`.

| Status         | Meaning and members                                                                                                                                                    |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `match`        | The repository exists. `repository` is its name as GitHub spells it, which follows a rename, and `archived` says whether it's archived.                                |
| `owner`        | The owner exists, and the repository part has a wildcard. Has `owner`, `owner_type` (`organization` or `user`), and `all_repositories`, which is `true` for `owner/*`. |
| `unchecked`    | There's nothing to look up. `why` is `everything` for `*` alone, or `wildcard_owner` for an owner with a wildcard.                                                     |
| `invalid`      | The text isn't a pattern. `message` says why in words, and `reason` is one of those below.                                                                             |
| `not_found`    | GitHub has none that your sign-in can see. `missing` is `owner` or `repository`, and `name` is what it looked for.                                                     |
| `missing_ref`  | The `repository` exists, but not the `ref`.                                                                                                                            |
| `missing_path` | The `repository` exists, but not the `path`.                                                                                                                           |
| `error`        | The lookup failed. Has `message` and `rate_limited`.                                                                                                                   |

A `match` has two more pairs of members, each there only when the pattern names
that part without a wildcard:

- `ref`, and `ref_kind`: `tag`, `branch`, or `commit`
- `path`, and `path_kind`: `folder` or `file`. It's looked for at that ref, or
  on the default branch without one.

The `reason` of an `invalid` pattern is `empty`, `space`, `several_refs`,
`empty_ref`, `empty_name`, `missing_repository`, or `invalid_characters`.

Once GitHub's rate limit stops one lookup, no more requests are sent. Every
pattern whose lookup isn't finished gets `error`, with `rate_limited` as `true`.

## Find actions

`find-actions` searches GitHub for repositories to allow. It prints `results`,
at most ten, most starred first.

| Member        | What it holds                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------- |
| `repository`  | The repository, as `owner/name`.                                                                              |
| `description` | Its description, or `null`.                                                                                   |
| `stars`       | How many stars it has.                                                                                        |
| `action_file` | `action.yml` or `action.yaml`. `null` when the top of the repository has neither, or GitHub couldn't list it. |

## Login, status, and logout

### Login

`login` prints one document per line. The first has the code to enter on GitHub,
and the second comes once that's done:

```json
{"event":"code","verification_uri":"https://github.com/login/device","user_code":"ABCD-1234","expires_at":"2026-01-01T12:15:00.000Z"}
{"event":"signed_in","install_url":"https://github.com/apps/repotted-app/installations/new","token_variable":null}
```

`install_url` and `token_variable` are as for `status`.

If the sign-in fails after the code, such as when the code expires, the second
line has the `event` `error`, and an `error` with `kind` and `message`. If it
fails before the code, the only line is an ordinary [failure](#failures), with
no `event`.

### Status

`status` says which account Repotted uses. It exits 1 when you're signed out, or
GitHub rejects the token.

| Member           | What it holds                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `signed_in`      | `true` or `false`.                                                                                                              |
| `login, name`    | The account's login, and its name or `null`. There only when signed in.                                                         |
| `reason`         | `not_signed_in` or `rejected`. There only when signed out, as are the next two.                                                 |
| `message`        | The same in words.                                                                                                              |
| `problems`       | A list of reasons why a sign-in couldn't be used, such as a keychain that can't be read or a sign-in that expired. Often empty. |
| `token_variable` | `GITHUB_TOKEN` or `GH_TOKEN`, when one is set and so used before the sign-in. Otherwise `null`.                                 |
| `install_url`    | The Repotted App's install page. `null` when `REPOTTED_GITHUB_CLIENT_ID` names another App.                                     |

When `signed_in` is `false` and `token_variable` isn't `null`, the rejected
token is the one in that variable.

### Logout

`logout` prints `removed`, which is `false` when there was no sign-in to remove.
It removes only the sign-in made by `repotted login`, not a token variable or
the GitHub CLI's sign-in.

## Warnings

`capture` and `plan` give each warning as an object. Here a profile sets which
actions are allowed, but Actions is off:

```json
{
  "section": "actions",
  "key": "allowed_actions",
  "cause": "not_applicable",
  "message": "it only applies while Actions is enabled"
}
```

Without `--json`, the same warning is a line of text:
`Skipped actions.allowed_actions: it only applies while Actions is enabled`.

| Member           | What it holds                                                                                                                                                               |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `message`        | The reason, in words. It's the only member that every warning has.                                                                                                          |
| `cause`          | Why something was left out. A warning without it leaves nothing out.                                                                                                        |
| `section`        | The section it's about.                                                                                                                                                     |
| `key`            | The setting's key, or the entry's name.                                                                                                                                     |
| `field`          | The one field of that setting or entry that it's about.                                                                                                                     |
| `remedy`         | What would lift a refusal. There only with the cause `refused`, when Repotted knows.                                                                                        |
| `inactive_while` | The `key` of another setting in the same section, and the `values` of it that turn this one off. There only with the cause `not_applicable`, when that is the whole reason. |
| `exclusion`      | In the plan of a staged apply: an exclusion that leaves nothing out, as the staged apply lists it.                                                                          |

| Cause            | Meaning                                                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `refused`        | GitHub refused to show it, for want of a permission, the admin role, or a payment method on file.                                                      |
| `unavailable`    | The repository doesn't offer it, as on a GitHub plan without the feature. Only in `plan`: `capture` leaves these out without a warning.                |
| `not_applicable` | It doesn't apply with the [other settings](profile-file.md#settings-that-need-another-one). Only in `plan`.                                            |
| `unloadable`     | A profile can't hold what GitHub reports, such as an option newer than Repotted, or a setting that this type of owner doesn't have. Only in `capture`. |

| Kind of remedy   | What it needs                                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `permission`     | The Repotted App permission in `permission`, by its name on the App's settings page, such as `Code scanning alerts read`. |
| `admin_role`     | The admin role on the repository.                                                                                         |
| `payment_method` | A payment method on the account.                                                                                          |

A warning without a `cause` says what else to know, such as what changing the
visibility does, that a variable looks like a secret, or that a later profile
removes a ruleset that an earlier one adds.

> The `warnings` of [profile](#profile) and [stage](#stage) are plain strings,
> not these objects.

## Failures

A command that fails prints an `error` in place of its document, and exits 1, or
2 for misuse:

```json
{
  "error": {
    "kind": "signed_out",
    "message": "Not signed in to GitHub. Run repotted login, or set GITHUB_TOKEN."
  }
}
```

| Kind             | Meaning                                                                                                               |
| ---------------- | --------------------------------------------------------------------------------------------------------------------- |
| `usage`          | The command was written wrong. The only kind that exits 2.                                                            |
| `signed_out`     | There's no sign-in, or GitHub rejects the sign-in or token. [status](#status) says which.                             |
| `owner_mismatch` | The profile is for the other [owner type](profile-file.md#owner-type) than the repository's. From `plan` and `apply`. |
| `stale_plan`     | The repository or its profile changed since the plan, and nothing was written. From `apply`.                          |
| `apply_failed`   | A write failed partway. The changes before it stay, and nothing after it was tried. From `apply`.                     |
| `error`          | Anything else, such as an invalid profile, a network error, or a keychain that wouldn't open.                         |

Beside `kind` and `message`, an error can have:

| Member         | What it holds                                                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rate_limited` | `true` when it was GitHub's rate limit. Try again later. There only then.                                                                         |
| `current`      | For `stale_plan`: the [plan](#plan) that the repository needs now, without `access` and `locks`, and without `source` unless it's a staged apply. |
| `applied`      | For `apply_failed`: the changes already made.                                                                                                     |
| `failed`       | For `apply_failed`: the change that failed.                                                                                                       |
| `reason`       | For `apply_failed`: why GitHub refused it.                                                                                                        |

`reason` says something when GitHub refused the change for good, with a `402`,
`403`, or `422`. It names the missing permission, or gives GitHub's words, such
as for a plan that doesn't support the setting. It's `null` otherwise, as for a
rate limit.
