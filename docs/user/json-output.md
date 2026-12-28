# JSON output

`--json` on `capture`, `plan`, `apply`, `profile`, `profiles`, `schema`, `stage`, `sync`,
`repos`, `check-actions`, `find-actions`, `status` and `logout` prints exactly one JSON
document on stdout, for scripts and other programs. Repotted writes nothing to stderr in this mode;
anything that appears there, such as a deprecation notice from the GitHub client, is
diagnostic and not a failure. `--help` and `--version` still print text.

- `capture` prints `{ repository, profile, warnings }`, where `profile` is the
  profile the YAML holds, and `warnings` lists what it left out, as
  [warnings](#warnings) describes. With `--output`, it also writes the YAML
  to that file.
- `plan` prints the plan, the same document `--out` saves:
  `{ repository, desired, changes, secrets, skipped, warnings, source, access, locks }`.
  With [full section ownership](profiles.md#full-section-ownership) it also has
  `authoritative`, the sections it owns. A staged plan that leaves anything out
  also has `exclude`, the keys of what it leaves alone.
  `source` is `{ profile }` for a profile or definition file and `{ staged }`
  for a staged apply, with an absolute path. Apply reads that source and its
  references again; moving or deleting a source requires a fresh plan.
  Each change is `{ section, action, target, fields, request }`: `action` is
  `create`, `update` or `delete`, `target` names what it writes for people to
  read, `fields` lists what it changes as `{ field, from, to }`, and `request`
  is the write it makes. A change to an autolink, Actions policy, ruleset,
  environment, variable or label also has `entry`, `{ name }`, the entry it acts on as
  the profile writes it: an autolink's key prefix, or the entry's name. A change to one
  of an environment's branch policies names the environment there, with
  `branch_policy` as `{ name, type }`, and one to a variable of an environment
  names the environment with `variable` as `{ name }`. Find a change's entry by `entry` rather
  than by `target`, since two targets can read the same. GitHub can't edit an
  autolink, so a plan changes one with a `delete` and a `create` of the same
  `entry`, and the `create`'s `fields` say what differs.
  `secrets` lists each [secret](profiles.md#secrets) the profile names, as
  `{ name, environment, state, updated_at }`, with the names as the profile
  writes them. `environment` is there for a secret of an environment, `state`
  is `set` or `missing`, and `updated_at` is there for one that is set. It
  leaves out those that GitHub refused to list, which have a warning. No value is
  ever in it, and a missing secret is no change, so a plan with nothing else
  has empty `changes`.
  `warnings` lists what the plan left out and what a change does beyond its
  fields, as [warnings](#warnings) describes. `skipped` lists the profile's
  drafts as `{ section, target, unset }`, where `target` is a draft setting's key,
  a draft autolink's key prefix, or a draft entry's name, and `unset` is
  `true` for one that `drafts.unset` stops managing. `access` is
  `{ role, app }`: `role` is your role on the
  repository (`admin`, `maintain`, `write`, `triage` or `read`), or null when
  GitHub doesn't say. `app` is `{ status: installed, permissions,
  settings_url }` when the Repotted App is installed on the repository, with
  the permissions its installation was granted, by GitHub's key, and the
  installation's settings page, or null when GitHub gives none;
  `{ status: not_installed }` when it isn't;
  and `{ status: unknown }` with a token that can't read installations, such
  as `GITHUB_TOKEN`. `locks` lists `{ change, reason }`, where `change` is an
  index into `changes` and `reason` says what the change needs, such as
  `Needs Pages write`. Unknown access locks nothing. `apply` ignores `access`
  and `locks`.
  With `--staged`, the document also has `staged`, as
  `{ file, repository, profiles, exclude }` from `stage` below, and
  `exclusions`, which says what leaves each change out of the staged apply.
  Each exclusion is `{ change, field, key, edited }`: `change` is the
  change's index in `changes`, `field` is the field it leaves out, or
  null for a whole Actions policy, ruleset, environment, variable, label, autolink or
  Pages site, and `key`
  is what `stage --exclude` takes. A field inside an object of settings gives
  the whole object, which GitHub writes at once. `edited` is true when the
  value is a one-off edit, which you undo rather than exclude. It also has
  `overridden`, as `{ key, value, profile, overridden_by }`, for what one of
  the staged apply's profiles sets and a later one overrides: `key` is as in
  `exclusions`, `value` what the earlier `profile` sets, and `overridden_by`
  the later file. The file `--out` saves leaves `staged`, `exclusions` and
  `overridden` out.
  With `--staged` and a batch folder, `plan` prints
  `{ batch, id, profiles, plans, left_out, failures }`, the same document
  `--out` saves. `batch` is the folder's real path, `id` tells the batch from
  one started again in the same folder, and `profiles` lists the profiles new
  repositories start from, in the order they apply, or is empty. Each of `plans` is one repository's
  staged plan, as above, with `file`, its staged apply, `digest`, that
  file's SHA-256 when it was planned, and `batch_profiles`, the profiles the
  batch starts that repository from, which its `staged.profiles` differs from
  when it joined the batch as it was. `left_out` lists `{ repository, file }`
  for each repository left out of the batch, and `failures` lists
  `{ repository, file, error }` for each one that could not be planned, where
  `error` is `{ kind, message, status }`: `kind` as for any failure below,
  and `status` the HTTP status GitHub answered with, or null. `plan` exits 1
  when any repository could not be planned, and still prints and saves the
  rest.
- `apply` needs `--yes`, since a program has no terminal to confirm in, and
  prints `{ repository, applied }` with the changes it made.
  For a batch's plan, it prints `{ batch, results }`, one result for each
  repository it was asked to apply, in order, as `{ repository, status,
  ended }`. `ended` is true when the repository's staged apply ended and it
  left the batch. `status` is `applied`, with `applied`, the changes made;
  `in_line`, when the plan had no changes and planning again still finds
  none; `locked`, with `locks`, not tried; `left_out`, when the batch no
  longer holds it as reviewed, since it was left out or taken out, or the
  batch ended or started again, not tried; `changed`, when its staged apply
  changed after the review, not tried;
  `stopped`, after an earlier failure with `--stop-on-failure`, not tried;
  `stale`, with `message` and `current`, as for a stale plan; `apply_failed`,
  with `message`, `applied`, `failed`, `reason` and, for a rate limit,
  `rate_limited`, as for a write that fails partway; or `failed`, with `error` as in a batch plan's `failures`. It exits
  1 when any repository is `locked`, `changed`, `stopped`, `stale`,
  `apply_failed` or `failed`.
- `profile` prints
  `{ chain, profile, drafts, warnings, sources, owner_source, owner_changes }`,
  with `kind` for a reusable definition or a repository's own settings
  (`actions-policy`, `ruleset`, `environment`, `variable` or `repository`), and
  `references`, the definitions it references as the file lists them, when it
  has any. `chain` is the profile file, then each reusable definition it
  or one of its environments references, as real paths, with links resolved. `profile` is the resolved profile without its
  [drafts](profiles.md#drafts): what a plan applies. `drafts` holds them, as
  `repository`, `merge`, `actions`, `security`, `custom_properties` and
  `pages` objects of draft settings and `autolinks`, `actions_policies`,
  `rulesets`, `environments`, `variables`, `secrets` and `labels` lists of draft entries, each with
  `draft: true`,
  and an `unset` list of what finishing the draft stops managing; a member
  with no drafts is left out. `warnings` says what stops each draft from
  applying as it stands, and which variables look like secrets. An environment
  in `profile` has the variables it references in its `variables`, and
  `linked_environments`, there when any does, has each such environment by its
  name in lower case, with its `references` as the first file would write them. `sources` names the file that sets each value:
  `repository`, `merge`, `actions`, `security`, `custom_properties` and
  `pages` by key, with the keys inside an object of settings as
  `<object>.<key>`, such as `selected_actions.verified_allowed` under
  `actions`, `autolinks` by key prefix, `actions_policies`, `rulesets`,
  `environments`, `variables`, `secrets` and `labels` by name, and `drafts` the same way for drafts,
  with `unset` by
  each key it lists. A value whose file is `chain[0]` is set in the profile
  itself. `profile.owner_type` is the chain's [owner type](profiles.md#owner-type),
  and `owner_source` the file in `chain` that names it, or null for a profile
  for any owner. `owner_changes` has a `user` and an `organization` list: what
  changing `chain[0]` to that type would leave not managed there, as settings
  by path, such as `repository.allow_forking` or `drafts.pages.public`, and
  rulesets and environments as `rulesets/<name>` and `environments/<name>`, or
  `drafts.rulesets/<name>` and `drafts.environments/<name>` for drafts. With
  `--preview`, `profile` prints `{ before, after }` instead: what the profile
  applies before and after the edits, each as profile YAML, and saves nothing.
- `stage` prints
  `{ file, repository, authoritative, profiles, exclude, chain, profile, drafts, warnings, sources }`.
  `file` is the staged apply's real path, first in `chain`, and `repository`
  is the one it applies to. `authoritative` lists the sections it fully owns,
  or is empty. `profiles` lists the real paths of the profiles it
  starts from, in the order they apply, and is empty when it starts from the
  repository as it is. `exclude` lists
  what it leaves out, as the file holds it. `profile` is what its plan brings
  the repository to: the profile with the one-off edits laid over it and the
  excluded values left out. `drafts` and `warnings` are the drafts of the
  profile it starts from, which its plan leaves out, as in `profile`; a
  staged apply holds no drafts of its own. `linked_environments` is there as in
  `profile`. `warnings` also names each
  exclusion that leaves nothing out, as when the profile stops setting what
  it names, and a staged plan's `warnings` do too, each with `exclusion`.
  With several profiles, `warnings` and a staged plan's `warnings` also name
  each later profile that removes what an earlier one adds.
  `sources` is as in `profile`, without the excluded values, so a value
  whose file is `chain[0]` is a one-off edit. With `--discard`, it prints
  `{ discarded }`, the file's path.
  On a batch folder, `stage` prints `{ folder, id, profiles, members }`:
  `folder` is the batch's real path, `id` as in its plan, `profiles` the
  profiles its new repositories start from, in order, or empty, and each member is `{ repository, file, left_out, joined, profiles }`,
  where `joined` is true for a staged apply that joined the batch as it was,
  and `profiles` lists the profiles the repository started from when they are
  its own rather than the batch's, or is null.
  With `--everywhere`, the document also has `changed`, the repositories whose
  staged apply changed, and `refused`, as `{ repository, message }`, those
  that kept theirs. With `--repo`, it prints that repository's staged apply,
  as above; with `--repo` and `--discard`,
  `{ repository, file, kept, batch }`, where `kept` is true for a staged
  apply that joined the batch, which stays, and `batch` is the batch as it is now, or
  null when it ended; and with `--discard` alone, `{ discarded, warnings }`,
  where `discarded` is the folder's path and `warnings` lists
  `{ repository, file, message }` for each file Repotted can't verify as its
  member's staged apply. Those files stay where they are, and the batch
  ends. A staged apply that joined the batch stays without a warning.
- `profiles` prints `{ profiles }`, each as `{ name, folder, file, problem, owner_type }`,
  for the `.yaml` and `.yml` files in the folder and its subfolders: a folder's
  own profiles by file name, then each subfolder's, by name. Subfolders whose
  names start with a dot, and links to folders, are left out. `folder` is the
  subfolder, with `/` separators, such as `team/apps`, or `""` for the folder itself.
  `file` is a real path, with links resolved, as in `profile`'s `chain`.
  `problem` says why the profile cannot be used, or is null. `owner_type` is
  the profile's owner type, `user` or `organization`, or null for any owner or
  a profile with a problem. A reusable definition also has `kind`,
  `actions-policy`, `ruleset`, `environment` or `variable`, and a ruleset whose file sets
  its `target` has it as `ruleset_target`, `branch`, `tag` or `push`, even when
  the file has a problem, unless the file only removes the ruleset. A variable's has `variable`, `{ name, value }`,
  in the same way. A file with references has
  `references`, their absolute paths, those of its environments included. A repository's
  [own settings](profiles.md#a-repositorys-own-settings) have
  `kind: repository`, and `repository` with the `owner/name` they are for.
- `schema` prints the JSON Schema of a profile file, in Draft 7: the same
  document as without `--json`, on one line.
  [The command line](cli.md#edit-profiles-with-completion) says how an editor
  uses it.
- `sync` prints `{ repository, path, branch, commit, pulled, pushed,
  conflicts, refused }`. `pulled`, `pushed` and `conflicts` list files by their
  path in the folder, and `commit` is the branch's commit after the sync, or
  null for an empty repository. `refused` lists `{ file, reason }` for each file
  kept from GitHub because its `secrets` hold more than names. It exits 1 when
  `conflicts` or `refused` is not empty.
- `repos` prints `{ source, repositories, missing_permissions,
  refused_installations }`, each repository as
  `{ full_name, private, archived, topics, pushed_at }`, sorted by name: the
  repositories your account administers. `pushed_at` is the time of the last
  push, or null when GitHub gives none. With a Repotted App sign-in,
  `source` is `installations` and the list holds those the App is installed
  on. GitHub refuses the installation list to any other token, which gets
  `admin` and every repository the account administers; the token itself may
  not be allowed to change them (see
  [Sign in](sign-in.md#use-a-token-instead)). `missing_permissions` lists,
  by owner, each installation that holds a listed repository and hasn't
  accepted every permission the Repotted App asks for, as
  `{ owner, permissions, settings_url }`: `permissions` by the names the
  App's settings page gives them, and `settings_url` the installation's
  settings page, where an owner accepts them, or null. It is empty for
  `admin`. `refused_installations` lists each installation whose repositories
  GitHub won't list, such as a suspended one, as
  `{ owner, reason, settings_url }`, with GitHub's own words as the `reason`,
  and leaves its repositories out of `repositories`. Without `--json`, `repos`
  writes a line to stderr for each installation in either list.
- `check-actions` prints `{ checks }`, one check for each pattern, in order,
  and exits 1 unless every status is `match`, `owner` or `unchecked`. Each has `pattern` and `status`, and every one but `invalid` has `blocks`,
  which is true for a pattern that starts with `!`. A member that doesn't
  apply is left out. `status` is:
  - `invalid`, with `reason` and `message`, for text that is not a pattern.
    `reason` is `empty`, `space`, `several_refs`, `empty_ref`, `empty_name`,
    `missing_repository` or `invalid_characters`, and `message` says it in
    words, such as `a name can't have a space`.
  - `unchecked`, with `why`: `everything` for `*` alone, or `wildcard_owner`
    for an owner with a wildcard, which names nothing to look up.
  - `owner`, with `owner`, `owner_type`, `organization` or `user`, and
    `all_repositories`, for an owner that exists and a wildcard for its
    repositories. `all_repositories` is true for `owner/*`.
  - `match`, with `repository` and `archived`, for a repository that exists.
    `repository` is its name as GitHub spells it, which follows a rename.
    When the pattern names a ref exactly, the check has `ref` and
    `ref_kind`: `tag`, `branch` or `commit`. When it names a path exactly, it
    has `path` and `path_kind`: `folder` or `file`. The path is looked for at
    that ref, or on the default branch without one.
  - `missing_ref`, with `repository` and `ref`, and `missing_path`, with
    `repository` and `path`, when the repository exists and that part
    doesn't.
  - `not_found`, with `missing`, `owner` or `repository`, and `name`, when
    GitHub has none that the sign-in can see.
  - `error`, with `message` and `rate_limited`, when the lookup failed. Once
    one lookup is rate limited, no more requests are sent, and every pattern
    whose lookup isn't finished has this status too, with `rate_limited` true.
- `find-actions` prints `{ results }`, at most ten repositories, most
  starred first, each as `{ repository, description, stars, action_file }`.
  `description` may be null, and `action_file` is `action.yml` or
  `action.yaml`, or null when the top of the repository has neither, or
  GitHub could not list it.
- `status` prints `{ signed_in: true, login, name, token_variable,
  install_url }`, where `token_variable` names `GITHUB_TOKEN` or `GH_TOKEN`
  when one is set and used before the sign-in, and is null otherwise, and
  `install_url` is the Repotted App's install page, or null when another App's
  client ID is in use. Signed out, or with a token GitHub rejects, it prints
  `{ signed_in: false, reason, message, problems, token_variable, install_url }`
  and exits 1. `reason` is `not_signed_in` or `rejected`; a rejected token
  that came from a variable is the only case where `token_variable` is set
  while signed out. `problems` says why a sign-in could not be used, such as
  an unreadable keychain or an expired sign-in that could not be refreshed.
- `login` prints JSON Lines, one document per line: first
  `{ event: code, verification_uri, user_code, expires_at }` for the user to
  enter, then `{ event: signed_in, install_url, token_variable }` once they
  have. `install_url` is null when another App's client ID is in use. If the
  sign-in fails after the code, such as when the code expires, the second line
  is `{ event: error, error: { kind, message } }` and `login` exits 1.
- `logout` prints `{ removed }`, which is false when there was no sign-in to
  remove. It removes only the `repotted login` sign-in, not a token variable
  or the GitHub CLI's sign-in.

## Warnings

`capture` and `plan` give each warning as an object. A warning that left
something out has `section`, `key` when it is about a setting or an entry,
by the setting's key or the entry's name, `field` when it is about one
field of that setting, and `cause`, which says why:

- `refused`: GitHub refused to show it, as for want of a permission, of
  the admin role, or, for a billed feature, of a payment method on file.
- `unavailable`: the repository doesn't offer it, as on a GitHub plan
  without the feature. `capture` leaves these out without a warning.
- `not_applicable`: it doesn't apply with the other settings, such as
  selected actions while Actions is off. When the reason is only that another
  setting in the same section has a value that turns it off, the warning also
  has `inactive_while: { key, values }`, that setting's key and those values.
- `unloadable`: in `capture` only, a profile can't hold the value GitHub
  reports, such as an option newer than Repotted.

A `refused` warning also has `remedy` when Repotted knows what would lift
the refusal: `{ kind: permission, permission }`, with the Repotted App
permission as its settings page names it, such as `Code scanning alerts
read`; `{ kind: admin_role }`; or `{ kind: payment_method }`.

Its `message` gives the reason in words. A warning without `cause` leaves
nothing out, such as one about what changing visibility does, and its
`message` is the whole warning; it has `section` and `key` when it is about
one setting or entry, such as a later profile removing a ruleset an earlier
one adds (`section` alone for the Pages site), or, in a staged plan,
`exclusion`, an exclusion that leaves nothing out, as the staged apply lists
it. A member that doesn't apply is left out. Text output prints each warning as a line, such as this
one for a warning with `section: actions`, `key: allowed_actions` and
`cause: not_applicable`:

```text
Skipped actions.allowed_actions: it only applies while Actions is enabled
```

## Failures

A failure prints `{ error: { kind, message } }` and exits 1, or 2 for misuse,
which has `kind: usage`. A stale plan has `kind: stale_plan` and `current`, the
plan the repository needs now. A write that fails partway has
`kind: apply_failed`, with the changes in `applied` and the one in `failed`,
and `reason`: what GitHub refused it for, when GitHub refused it for good with
a `402`, `403` or `422`, such as `Needs Pages write`, the repository's plan
not supporting the setting or the account having no payment method on file,
and null otherwise, as for a rate limit.
A plan for a repository whose owner is the other kind from the profile's
[owner type](profiles.md#owner-type) has `kind: owner_mismatch`, in `plan`,
`apply` and a batch member's `error` alike.
A command that finds no sign-in, or whose sign-in or token GitHub rejects,
has `kind: signed_out`; `status` says which. Anything else, such as an invalid
profile, a network error, or a keychain that would not open, has
`kind: error`. A failure that is GitHub's rate limit also has
`rate_limited: true`; trying again later passes it.
