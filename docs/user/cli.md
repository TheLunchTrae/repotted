# The command line

The `repotted` command captures repositories as profiles, plans the changes a
profile needs, and applies a plan once you have reviewed it. It also runs the
MCP server that lets an AI agent do the same.

## Install

Repotted needs [Node.js](https://nodejs.org/) 22 or later. Run the latest
published version with `npx`:

```sh
npx repotted --help
```

Or install it once:

```sh
npm install --global repotted
repotted --help
```

The examples on this page use `npx repotted`.

## Sign in

```sh
npx repotted login
npx repotted status
```

`login` prints a code to enter on GitHub. `status` shows which GitHub account
Repotted uses, and `logout` signs out. [Sign in](sign-in.md) has the details,
including how to use a token in CI.

`npx repotted repos` lists the repositories Repotted can manage: those the
Repotted App is installed on and that you administer. With a token instead of
the App, it lists every repository your account administers.

## Capture a repository

```sh
npx repotted capture octo-org/app --output app.yaml
```

`capture` reads every section of a repository, from its settings and merge
methods to its rulesets, environments and labels, and writes them as a profile. It
leaves out settings that name the repository, such as its description and
topics, so the profile suits other repositories too. When GitHub reports a
value that a profile can't hold, such as an option newer than Repotted, the
capture leaves that value out and warns about it, so the profile always
loads. It also warns about each setting or section that GitHub refuses to
show it, and leaves out without a warning what the repository doesn't have,
such as rulesets on a GitHub plan that lacks them. Without `--output`, it
prints the profile. It leaves out
[variables](profiles.md#variables), which `--kind variable --name <name>`
captures one at a time, and the names of [secrets](profiles.md#secrets).
Capturing only reads from GitHub.

Edit the profile so it names only what you want Repotted to manage, then use
it for any number of repositories. [Profiles](profiles.md) describes what a
profile can hold.

## Plan and apply

```sh
npx repotted plan octo-org/app --profile app.yaml --out plan.json
npx repotted apply plan.json
```

`plan` compares a repository with a profile and lists every change that would
bring it in line, with every value each change writes. Planning only reads
from GitHub. `--out` saves the plan to a file.

When the profile lists [secrets](profiles.md#secrets) that GitHub doesn't have,
the plan names them with the `gh secret set` command that sets each one. They
aren't changes: a plan with nothing else says that the repository matches, and
`apply` leaves them alone. No Repotted command takes a secret's value, because
your shell's history or an agent's transcript would keep it.

`apply` shows the saved plan and asks before it writes; `--yes` skips the
question. Before it writes anything, it plans again from the same profile. It
makes the changes only when the repository still needs exactly the changes you
reviewed. If the repository changed since you planned, `apply` writes nothing:
plan again and review the new changes.

If a write fails partway through, `apply` stops and lists the changes it
already made. Plan again to see where the repository stands.

If the repository doesn't have a setting the profile names, such as rulesets
on a GitHub plan that lacks them, `plan` warns you and still plans the rest.
When GitHub refuses to read or change a setting, the warning or error names
the GitHub App permission it needs. Once GitHub's rate limit is reached,
`plan`, `capture` and `apply` stop with GitHub's message instead of leaving
anything out. When GitHub links a failure to a page of its docs, the CLI
prints that link on a line of its own after the error.

`plan` also marks each change Repotted can't make, as in
`(locked: Needs Pages write)`. With a Repotted App sign-in, it checks the
permissions the App's installation was granted and your role on the
repository. Repotted treats every change as needing admin on the repository.
Another token, such as the GitHub CLI's or Actions' `GITHUB_TOKEN`, can't see
the App, so `plan` marks only what your role rules out. Limits of the repository's GitHub plan or its
owner's policies show only when `apply` fails. `apply` still tries every
change; the marks only tell you ahead of time.

## Stage an apply

A staged apply is one apply to one repository, prepared in a file of its own.
It starts from a profile, or from the repository as it is, and holds one-off
edits for this apply only, such as issues turned off while you set a
repository up. The profile stays as it is.

```sh
npx repotted stage setup.yaml --new octo-org/app --profile app.yaml
npx repotted stage setup.yaml --set repository.has_issues=false
npx repotted stage setup.yaml --exclude repository.has_wiki
npx repotted plan --staged setup.yaml --out plan.json
npx repotted apply plan.json
```

`stage <file> --new owner/repo` starts a staged apply in a new file. With
`--profile`, it starts from that profile; without it, from the repository as
it is, so its plan holds only your edits. Give `--profile` more than once to
start from several profiles, which apply in the order you give them, later
ones overriding earlier ones, as
[Apply several profiles](profiles.md#apply-several-profiles) describes.
A repository's [own settings](profiles.md#a-repositorys-own-settings) go last,
as `--profile repositories/octo-org/app.yaml`; the CLI doesn't look for them
itself. It never replaces a file that
exists, and when edits given with `--new` fail, it leaves no file behind.

`stage <file>` prints the profile the staged apply brings the repository to.
It takes the editing options of `profile`, described below, for one-off edits.
A ruleset, environment, variable or label you edit replaces the profile's entry of that name
for this apply, so give the whole entry. It also takes:

- `--exclude key` leaves a value of the profile out of this apply, so the
  repository keeps what it has: a section, as `pages`; a setting or a group
  of settings, as `repository.has_wiki` or `actions.selected_actions`; or one
  entry of a list, as `rulesets/Main`, `environments/production`,
  `variables/APPLE_TEAM_ID`, `secrets/NPM_TOKEN`, `labels/bug`, or `autolinks/JIRA-`. `--include key` takes it back. A value can't be both
  excluded and edited, and an exclusion has to name something the profile
  sets, so a mistyped name is refused, as is one already left out by a wider
  exclusion, or one the profile no longer sets. In a section the apply fully
  owns, any entry can be excluded, which keeps one the profile doesn't have
  from being deleted. An environment's, a variable's, a secret's or a label's
  name matches in any case, as GitHub's does; a ruleset's name and an autolink's prefix
  match as written. The profile is checked once the exclusions are out, so an edit
  that only fits without an excluded value is fine.
- `--save-to-profile` writes the one-off edits into the profile the staged
  apply starts from and clears them from the staged apply, which then
  resolves the same. A staged apply that starts from several profiles has no
  one profile to save to, so copy the edits into the profile they belong in.
  Shared variables don't count as profiles here: one profile with shared
  variables beside it gets the edits, and a staged apply that starts from
  shared variables alone has no profile to save to. An edit that one of them
  would override is refused. Exclusions stay, since they only say what this apply leaves
  out. It refuses, and changes neither file, when the edits hold autolinks or
  turn a Pages site into no site, or the reverse; make those changes in the
  profile file itself.
- `--discard` removes the staged apply file. The profile stays as it is.

The profile's [drafts](profiles.md#drafts) stay out of a staged apply, as they
stay out of any plan, and `stage` lists them. A staged apply holds no drafts of
its own, since everything in it is for this apply.

`plan --staged <file>` plans the staged apply for the repository it names, and
`apply` applies that plan as it does any other: it writes only the reviewed
changes, and nothing if the repository changed since you planned. A staged
apply that starts from a profile reads the profile each time it resolves, so
apply reads those sources again and refuses when changed sources or live state
produce different writes. Missing sources block apply too. With `--json`, the plan also says which `--exclude` key leaves out
each change, as [JSON output](json-output.md) describes.

## Apply a profile to several repositories

A batch applies profiles to several repositories, through a staged apply
for each. You review, edit and apply each repository as you would one staged
apply, and the profile stays as it is.

```sh
npx repotted stage rollout --batch --new octo-org/app --new octo-org/web --profile app.yaml
npx repotted stage rollout --exclude rulesets/Main --everywhere
npx repotted stage rollout --repo octo-org/web --set repository.has_wiki=true
npx repotted plan --staged rollout --out plans.json
npx repotted apply plans.json
```

`stage <folder> --batch` starts a batch in a folder, which it makes if it is
missing. Each `--new owner/repo` gets a staged apply at
`<folder>/<owner>/<name>.yaml`, or under `--staged-dir`, from `--profile`,
given more than once for several, or from the repository as it is without one. A repository that already has a
staged apply there is refused, so it never has two at once; `--join file` adds
that staged apply to the batch as it is instead. The folder's `batch.yaml`
lists the repositories. When a start fails, it leaves no file or folder behind.

`stage <folder>` lists the batch's repositories, and with these options
changes it:

- `--new owner/repo` and `--join file` add repositories, from the batch's
  profile.
- `--leave-out owner/repo` keeps a repository in the batch but out of its
  plans and applies; `--put-back owner/repo` takes it back.
- `--repo owner/repo` with any option of `stage <file>` above shows or edits
  that repository's staged apply, and `--repo owner/repo --discard` takes it
  out of the batch and discards its staged apply, unless it joined the batch,
  when it stays as it was.
- `--exclude key --everywhere` leaves a value out of every repository whose
  profile sets it, or renames a label from it, or whose apply fully owns the section it is an entry of, and `--include key --everywhere` takes it back in each. A
  repository whose own one-off edits set that value keeps its staged apply as
  it is, and `stage` names it and exits 1.
- `--discard` ends the batch. It discards the staged applies the batch
  started; one that joined stays as it was. A file Repotted can't verify as
  that repository's staged apply stays where it is, with a warning naming
  it, and the batch still ends. Inspect or move that file before starting a
  staged apply at the same path.

`plan --staged <folder>` plans every repository of the batch that isn't left
out, a few at a time. A repository that can't be planned, such as one the
Repotted App isn't installed on, is reported on its own, and the rest are
planned all the same, and `plan` exits 1.

`apply` applies a batch's saved plan one repository at a time, in the batch's
order, after you confirm all of them at once. Each repository is applied as
one plan is: planned again first, and written only when its changes are the
ones you reviewed. It skips a repository whose changes are locked, one whose
staged apply you edited since the review, and one you left out of the batch
or took out of it since the review. A repository that fails doesn't stop
the rest unless you pass `--stop-on-failure`; `--only owner/repo` applies only
the repositories it names. Each repository that is applied, or still
matches when planned again, ends its staged apply and leaves the batch. The
batch ends with its last repository. `apply` exits 1 when any repository
didn't finish; plan the batch again to review what is left.

## Work with profiles

`npx repotted profiles <folder>` lists the profiles in a folder and its
subfolders, with each one's owner type, and says why any of them can't be
used. A profile in a subfolder prints with its folder, such as `team/oss`.
Hidden subfolders, such as `.git`, and
linked ones are left out, as a sync leaves them out.

`npx repotted profile <file>` prints a profile with everything it gets from the
reusable definitions it references. With these options, it edits the file instead:

- `--set section.key=value` sets one setting of the `repository`, `merge`,
  `actions`, `security`, `custom_properties`, or `pages` section, such as
  `--set repository.has_wiki=false`,
  `--set actions.selected_actions.github_owned_allowed=true`, or
  `--set custom_properties.team=platform`. A key inside an object of
  settings takes its own path, as `security.code_scanning_default_setup.state`.
  The value is JSON, or a bare word as a string.
- `--unset section.key` removes a setting from the file, so the repository
  keeps its own.
- `--ruleset json`, `--environment json`, `--variable json` and `--label json`
  write one ruleset, environment, variable or label, given as a JSON object with a `name`. It replaces the file's own entry of
  that name, or goes after the others when the file has none.
  An environment is given with its variables and secret names. The profile's own
  list of secret names has no option of its own: edit it in the file.
- `--drop-ruleset name`, `--drop-environment name`, `--drop-variable name` and
  `--drop-label name`
  remove the file's own
  entry, so an entry of that name in a reusable definition it references
  applies again.
- `--set drafts.section.key=value` and `--unset drafts.section.key` set and
  remove a [draft](profiles.md#drafts) setting. A draft value is saved even
  when it wouldn't apply, and its problems print as warnings.
- `--ruleset`, `--environment`, `--variable` or `--label` with `"draft": true` in the JSON
  writes a draft, and `--drop-draft-ruleset name`,
  `--drop-draft-environment name`, `--drop-draft-variable name` and
  `--drop-draft-label name` remove one.
- `--set drafts.unset=json` sets the list of what finishing the draft stops
  managing, such as `["repository.has_wiki","rulesets/Legacy"]`, and
  `--unset drafts.unset` empties it.
- `--preview` makes the edits without saving them, and prints what the
  profile applies before and after them.

- `--owner-type user`, `--owner-type organization` and `--owner-type any`
  change the profile's [owner type](profiles.md#owner-type), and leave what
  the new type doesn't have not managed. It takes no other edit option, but
  takes `--json`.

You can give several options at once; they apply in order. A write right after
a drop from the same list renames the dropped entry in place, which can also
change only the case of an environment's, a variable's or a label's name. Dropping a draft and then
writing the entry without `"draft": true` finishes the draft in place.
GitHub knows rulesets, environments and variables by name, so applying a renamed entry
creates a new one and leaves the old one on the repository, unless an
`absent: true` entry removes it. A label keeps its issues through a rename
only when its old name is in [`renamed_from`](profiles.md#labels).

An edit changes only what differs and keeps the rest of the file, including
comments, line endings, and indentation, though YAML quoting may change. One
layout isn't kept: in a file indented by other than two spaces, lists that
start in the column of their key are indented under it. It
removes a section the edit leaves empty, along with any comment above it. It
writes nothing when the result would not be a valid profile, and it refuses to
edit a list, or a setting, that shares parts with another through YAML anchors
and aliases.

## Check allowed action patterns

A profile's `actions.selected_actions.patterns_allowed` lists the actions and
reusable workflows a repository may use, as
[GitHub's patterns](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository#allowing-select-actions-and-reusable-workflows-to-run):
`owner/repository@ref`, with a path before the `@` for an action in a folder
or a reusable workflow, `*` as a wildcard, and a leading `!` to block.
GitHub saves a pattern that matches nothing, so a typo allows nothing and
says nothing.

```sh
npx repotted check-actions 'actions/*' 'docker/build-push-action@v6' '!octo-org/old-deploy@*'
```

`check-actions` looks up what each pattern names exactly and prints a line
for each:

```text
actions/*: any repository from actions, an organization
docker/build-push-action@v6: docker/build-push-action, tag v6
!octo-org/old-deploy@*: blocks octo-org/old-deploy, archived
```

It names the repository as GitHub spells it, and says when the repository has
no such tag, branch or commit, or no such folder or file, or when GitHub has
no such owner or repository that you can see: a private repository your
sign-in can't read looks the same as one that doesn't exist. A part with a
wildcard is not looked up, and neither is a pattern whose owner has one. It
exits 1 when a pattern is not a pattern, names something GitHub doesn't have,
or could not be checked. Once GitHub's rate limit is reached, nothing more is
asked, and each pattern whose lookup isn't finished says so. Quote the patterns, since a shell expands `*` and
`!`.

`npx repotted find-actions <words>` searches GitHub for repositories to
allow, most starred first, and says which have an `action.yml` or
`action.yaml` at the top. GitHub has no search of its Marketplace's actions,
so a result is a repository, not necessarily an action. GitHub allows 30
searches a minute.

## Edit profiles with completion

`npx repotted schema` prints the JSON Schema of a profile file. Save it next
to your profiles:

```sh
npx repotted schema > profile.schema.json
```

An editor that uses the YAML language server, such as Visual Studio Code with
the Red Hat YAML extension, then completes keys and values in a profile and
marks the ones Repotted rejects. Point a profile at the schema with a comment
on its first line, as a path from the profile's folder, and a blank line after
it:

```yaml
# yaml-language-server: $schema=profile.schema.json

repository:
  delete_branch_on_merge: true
```

The blank line keeps the comment apart from the first section, so it stays
when an edit removes that section, as it would a comment above it.

The schema checks each key and its values, but not the rules that span keys,
such as the commit title and message pairs GitHub allows or two rulesets with
the same name; Repotted reports those when it reads the profile. Save the
schema again after you update Repotted. `sync` leaves the schema file out,
since only `.yaml` and `.yml` files sync, so save it on each machine.

## Sync profiles with a GitHub repository

A folder of profiles can live in a GitHub repository, the **config
repository**, so it follows you between machines and keeps its history.
`npx repotted sync <folder> --repository owner/name` brings a local folder in line
with the repository's default branch; `--path` names a folder in the
repository instead of its root. The folder records the repository, the branch
and what both sides last agreed on in `.repotted-sync.json`, so later syncs
need only the folder.

- A file that changed on one side since the last sync takes that side's
  version, deletes included.
- Local changes go to the branch as one commit, which only fast-forwards it.
  When another commit lands first, the sync reads the branch again and builds
  on it. The commit message names what changed, such as
  `Create profile: web/base` or `Rename profile: app to web`; `--message`
  sets your own instead. A ruleset or branch protection
  that requires pull requests on that branch refuses the commit unless you or
  the Repotted App can bypass it, and the sync says so.
- A file that changed on both sides is left as it is on each and reported as
  a conflict, and `sync` exits 1, until `--prefer local` or `--prefer remote`
  settles it; `--only file`, given once per file, limits `--prefer` to those
  files. A file edited here while the sync runs is kept and reported the same
  way.
- A folder's first sync deletes nothing on either side, and treats a file that
  exists on both sides with different content as a conflict. So does a sync
  whose branch no longer holds the commit the folder last synced at, such as
  after the repository was made again under the same name, emptied, force
  pushed, or switched to a default branch without that commit. A renamed
  default branch keeps its history, so the sync carries on from it.
- Only `.yaml` and `.yml` files sync, in the folder and the folders under it.
  Hidden files and folders, such as `.github`, links, and anything else stay
  out of it on both sides. A sync never reads or writes through a link, so it
  never reaches a file outside the folder: a pull into a linked folder stops
  the sync with an error. Two names that differ only in case also stop it,
  since macOS and Windows cannot keep both.
- A file whose `secrets` hold anything but names, such as a value typed there
  by mistake, stays on this computer. `sync` names the file, says why without
  repeating the value, exits 1, and still syncs the others. It looks only at
  `secrets`, in a file that is valid YAML, so never put a secret's value
  anywhere in a profile.
- An empty repository starts with the folder's profiles.

Syncing needs the Contents permission on the config repository, read to pull
and write to push (see [Sign in](sign-in.md#give-the-app-your-repositories)).

## Use Repotted from an agent

`repotted mcp` runs an MCP server that gives an AI agent these tools:

- `capture` returns a repository's profile as YAML, or, given a `kind`
  (`actions-policy`, `ruleset`, `environment`, or `variable`) and a `name`, that one item
  as a reusable definition.
- `plan` compares a repository with a profile, given as YAML or a file path,
  and returns the plan with a `plan_id`. It writes nothing. For a profile that
  lists [secrets](profiles.md#secrets), it also returns `secrets`, which says
  which are set and which are missing, as in [JSON output](json-output.md).
  No tool takes a secret's value, since the agent's transcript would keep it.
- `apply` applies one plan from `plan`, by its `plan_id`, with the same check
  as `repotted apply`. An agent can only apply changes it has already shown as
  a plan, and each plan applies once.
- `check_actions` says what allowed action patterns match on GitHub, and
  `find_actions` searches GitHub for repositories with an action, as
  [`check-actions` and `find-actions`](#check-allowed-action-patterns) do.
  They write nothing.

To add Repotted to an MCP client:

```json
{
  "mcpServers": {
    "repotted": { "command": "npx", "args": ["-y", "repotted", "mcp"] }
  }
}
```

Add `"--read-only"` after `"mcp"` to leave out the `apply` tool, so the agent
can read but never change a repository. File paths and references
resolve from the folder the server starts in.

If you haven't signed in, the agent's first tool call replies with a code to
enter on GitHub. Once you have entered it, the agent's next call works.

## Output for scripts

`--json` makes `capture`, `plan`, `apply`, `profile`, `profiles`, `sync`,
`repos`, `check-actions`, `find-actions`, and `status` print one JSON document instead of text, and `schema`
print its schema on one line. The [JSON output reference](json-output.md)
describes each document.

## Reusable Actions policies

Capture an independent policy with:

```sh
repotted capture octo-org/app --kind actions-policy --name Release --output release.yaml
repotted stage apply.yaml --new octo-org/service --profile release.yaml
repotted plan --staged apply.yaml --out plan.json
repotted apply plan.json
```

To change the policy, edit `release.yaml`. `profile --set actions_policies=json`
replaces the whole list, so give the complete entry; what you leave out is gone
from the file.

Create a definition by writing `kind: actions-policy` and exactly one named
entry in `actions_policies` in a YAML file. List and sync it with `profiles`
and `sync`, just like profiles.
`profile --set references.actions_policies='["release.yaml"]'` adds a reference
to an existing profile; `--unset references.actions_policies` removes it
without changing GitHub. See
[How references resolve](profiles.md#how-references-resolve) for precedence.

## Reusable rulesets

Capture one repository-owned ruleset by its exact GitHub name:

```sh
repotted capture octo-org/app --kind ruleset --name Main --output main-ruleset.yaml
repotted profile service.yaml --set references.rulesets='["main-ruleset.yaml"]'
repotted stage apply.yaml --new octo-org/service --profile main-ruleset.yaml
```

`--name` is required for a ruleset capture. A missing or ambiguous target fails
without writing an output file. A ruleset definition uses `kind: ruleset` and
one named target in `rulesets`. Its capture reads only repository metadata and
repository-owned rulesets; it does not copy organization rulesets.

To change the shared definition, edit its file, or give `profile --ruleset` the
complete ruleset, since it replaces the whole entry. Use
`--set references.rulesets` to replace a profile's list of references. Inline
rulesets remain editable with the same options, and editing them preserves
references. See [reusable rulesets](profiles.md#reusable-rulesets) for target
identity, and [How references resolve](profiles.md#how-references-resolve) for
precedence.

### Choose full section ownership

Use `--authoritative` once per section for a one-time profile plan:

```sh
repotted plan octo-org/service --profile service.yaml --authoritative rulesets --out plan.json
repotted stage apply.yaml --new octo-org/service --profile base.yaml --profile service.yaml --authoritative rulesets --authoritative environments
repotted stage apply.yaml --partial
```

`stage --authoritative` replaces the staged ownership selection; `--partial`
clears it. Edit a batch member with `stage batch --repo octo-org/service
--authoritative rulesets`. Plan a staged apply with `plan --staged apply.yaml`.
The MCP `plan` tool accepts an `authoritative` array with the same section
names. Both interfaces use the same [ownership contract](profiles.md#full-section-ownership),
including destructive removals and exclusions. Ownership
choices stay in the saved plan and are checked again before apply.
