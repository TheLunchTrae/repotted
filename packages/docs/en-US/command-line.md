---
title: The command line
summary: >-
  Capture, plan, and apply from a terminal or a script, with profiles stored as
  local files, and the permissions that the Repotted App asks for.
---

The `repotted` command does the same work as the app: it reads a repository into
a profile, shows what a profile would change, and applies it. These are the
steps from sign-in to apply:

```sh
npx repotted login
npx repotted capture octo-org/app --output app.yaml
# edit app.yaml: keep what you want to manage, and change it
npx repotted plan octo-org/app --profile app.yaml --out plan.json
npx repotted apply plan.json
```

Only the last command changes anything on GitHub, and it asks first. The
sections below go through each step, and then through what else the command can
do.

The command works on the files you name. It doesn't know which profiles you gave
to which repositories in the app.

## Install it

You need [Node.js](https://nodejs.org/) 22 or later. The examples run Repotted
with `npx`. After `npm install --global repotted`, leave that out.

The examples on this page are written for bash and zsh.

Four options have a short form: `-o` for `--output`, `-p` for `--profile`, `-y`
for `--yes`, and `-m` for `--message`.

## Sign in

`npx repotted login` prints a code to enter at
[github.com/login/device](https://github.com/login/device), and a link to
install the Repotted App on your repositories, if you haven't done that for the
web app. Then check that it worked:

```sh
npx repotted status
npx repotted repos
```

`status` says which GitHub account you're signed in as. `repos` lists the
repositories you can manage: those that have the App and that you administer. It
also names each owner who still has to accept a permission, and each one whose
repositories GitHub won't list, such as when the App is suspended there.

The sign-in is kept in your system's keychain: Keychain on macOS, Credential
Manager on Windows, and the Secret Service on Linux, such as GNOME Keyring or
KWallet. It lasts as long as you use Repotted at least once every six months.
The web app signs in separately, but the [MCP server](agents.md) shares this
sign-in.

`npx repotted logout` removes the sign-in from this computer. If you also have a
token or the GitHub CLI set up, Repotted goes on with that. To end every sign-in
at once, in every browser too, revoke the Repotted App under **Authorized GitHub
Apps** in your GitHub settings. That doesn't uninstall it.

## Use a token instead

In CI, or on a Linux computer without a Secret Service, use a token. Repotted
takes the first of these that it finds:

1. the environment variable `GITHUB_TOKEN`, then `GH_TOKEN`
2. the sign-in from `repotted login`
3. the GitHub CLI's sign-in for github.com, from `gh auth login`, if `gh` is on
   your `PATH`

A token in a variable wins over your sign-in, so remove it if Repotted uses the
wrong account. `status` names the variable when one is in use. A token with a
space or a line break inside it is refused before anything is sent.

What the token needs:

| Token                                  | What it needs                                                                                                                          |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Fine-grained, to apply                 | The same repository permissions as [the App](#permissions). Leave out Contents unless you [sync profiles](#sync-profiles-with-github). |
| Fine-grained, only to capture and plan | The same permissions, with read access.                                                                                                |
| Classic                                | The `repo` scope.                                                                                                                      |

Read access has a gap. GitHub shows some settings only to a token with write
access to **Administration**: Actions policies, the code quality setup, the cap
on open pull requests, and who can bypass a ruleset. Without it, a capture or
plan leaves those out and says so.

In GitHub Actions, the token that a workflow gets by itself can't have the
**Administration** permission. Store a token of your own as a secret, and pass
it on:

```yaml
- run: npx --yes repotted plan octo-org/app --profile app.yaml
  env:
    GITHUB_TOKEN: ${{ secrets.REPOTTED_TOKEN }}
```

With a token, `repos` lists every repository your account administers, even
those that the token can't change.

## Permissions

The Repotted App asks for these, for the web app and the command line alike:

| Permission                        | What Repotted uses it for                                                                                                                          |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Administration, read and write    | Read and change repository settings and rulesets. Create a repository for your profiles, only when you ask.                                        |
| Contents, read and write          | Keep your profiles in a GitHub repository. Repotted reads and writes only its own files there, never your code.                                    |
| Actions, read and write           | Read environments and Actions limits, and set how workflows identify themselves to other services.                                                 |
| Variables, read and write         | Manage a repository's Actions variables.                                                                                                           |
| Environments, read and write      | Manage the variables of environments, see the names of their secrets, and set or delete a secret when you ask for it in the web app.               |
| Secrets, read and write           | See which secrets a repository has, by name, and set or delete one when you ask for it in the web app. GitHub never shows an app a secret's value. |
| Pages, read and write             | Manage GitHub Pages.                                                                                                                               |
| Custom properties, read and write | Set a repository's custom property values.                                                                                                         |
| Issues, read and write            | Manage labels.                                                                                                                                     |
| Code scanning alerts, read        | Read one code scanning setting.                                                                                                                    |
| Metadata, read                    | GitHub requires it for every app.                                                                                                                  |

## Capture a repository

```sh
npx repotted capture octo-org/app --output app.yaml
```

This reads the repository's configuration and writes it as a profile. It changes
nothing on GitHub. Without `--output`, it prints the profile. With it, it
replaces a file of that name.

Some things stay out:

- what belongs to this one repository: its description, website, topics, and
  visibility, so the profile suits others too
- variables, and the names of secrets. You can [capture a variable on its
  own](#reuse-one-ruleset-environment-variable-or-policy).
- what GitHub won't show you, or reports in a form that a profile can't hold.
  The command prints a warning for each.
- what the repository doesn't have, such as rulesets on a GitHub plan without
  them

Now open the file and delete what you don't want to manage. A profile changes
only what it defines, so a short one is easier to review. [The profile
file](profile-file.md) describes what can be in it.

The profile also says whether it's for an organization or a personal account,
after the repository it came from. Repotted refuses to apply it to the other
kind. If it should suit both, [change its owner type](#work-with-profile-files)
to `any`.

## Plan and apply

```sh
npx repotted plan octo-org/app --profile app.yaml --out plan.json
npx repotted apply plan.json
```

`plan` compares the repository with the profile and lists each change, with the
value now and the value after. It writes nothing to GitHub. It takes one
profile. To apply several together, use [a staged
apply](#change-something-for-one-apply-only). `--out` saves the plan for
`apply`. If there's nothing to change, it says
`octo-org/app matches the profile.` Otherwise, a plan looks like this:

```text
octo-org/app: 2 changes
  ~ update repository settings
      delete_branch_on_merge: false -> true
  + create GitHub Pages site (locked: Needs Pages write)
      build_type: unset -> "workflow"
  ? missing secrets, which Repotted leaves for you to set:
      gh secret set NPM_TOKEN --repo octo-org/app
```

`apply` shows the saved plan again and asks before it writes. `--yes` skips the
question.

A control or invisible character in a name or value, such as a line break or a
zero-width space, prints as an escape, such as `\n` or `\u200b`. The ones that
join emoji or spell words print as they are.

Before it writes, it plans once more from the same profile. If the repository or
the profile changed so that other changes are needed, it writes nothing and
shows you what's needed now. Plan again, and read the new plan. That also means
that the profile has to stay where it was when you planned.

If GitHub refuses a change partway, `apply` stops there and lists the changes it
already made. Those stay. The error names the permission if one is missing, and
links to GitHub's docs when GitHub gives a link. Plan again to see what's left.

### What the notes in a plan mean

| Note                  | What it means                                                                                                                                                                                                                                                                                 |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `(locked: ...)`       | GitHub would refuse this change. The note says what's missing: a permission of the App, the App itself, or that you administer the repository. `apply` tries it all the same, but in a batch, it skips the repository.                                                                        |
| `? missing secrets`   | The profile lists a secret that the repository doesn't have. That's not a change, and `apply` leaves it alone. Set it with the command shown, which asks for the value. When the name of its environment would need quotes in a shell, the plan names the secret and the environment instead. |
| `· skip draft`        | The profile has a [draft](profile-file.md#drafts), which never applies.                                                                                                                                                                                                                       |
| `! Skipped`           | The repository doesn't have a setting that the profile names, GitHub won't show it, or another setting turns it off. The rest is planned. When a permission is missing, the line names it.                                                                                                    |
| `!` and anything else | Something to know before you apply, such as what a deletion takes with it.                                                                                                                                                                                                                    |

With a token instead of the App's sign-in, Repotted can't see which permissions
the token has, so it locks only what your role rules out. Limits of your GitHub
plan, and policies of the organization, show only when `apply` fails.

If you reach GitHub's rate limit, the command stops with GitHub's message,
rather than leave something out without telling you.

> **No Repotted command takes a secret's value.** Your shell's history would
> keep it. Set it with the GitHub CLI, on GitHub, or [in the web
> app](secrets.md#when-you-enter-the-values).

## Change something for one apply only

Sometimes one repository needs something different, just this once. A staged
apply is a file that holds one apply to one repository: the profiles it starts
from, and your changes on top. The profiles stay as they are.

```sh
npx repotted stage setup.yaml --new octo-org/app --profile app.yaml
npx repotted stage setup.yaml --set repository.has_issues=false
npx repotted stage setup.yaml --exclude repository.has_wiki
npx repotted plan --staged setup.yaml --out plan.json
npx repotted apply plan.json
```

The first line starts the file. The next two turn issues off for this apply, and
leave the profile's wiki setting out of it. Then you plan and apply as usual.

### What it starts from

- **One profile:** give `--profile`.
- **Several profiles:** give `--profile` more than once. They [apply in that
  order](profile-file.md#several-profiles-on-one-repository), and later ones
  win.
- **The repository as it is:** leave `--profile` out. Only your own changes are
  planned.

If the repository has [settings of its
own](profile-file.md#a-repositorys-own-settings), name that file as the last
`--profile`, such as `--profile repositories/octo-org/app.yaml`. The command
doesn't look for it.

The file names its profiles by relative paths, or by whole ones on another
Windows drive. For a profile on a network share, give its path on a mapped
drive, such as `Z:\profiles\app.yaml`, or put the file on the same share.

`--new` never replaces a file that's there. If something in the command is
wrong, it leaves no file behind.

### Change it

`stage setup.yaml` without options shows the result: everything this apply will
ask for. These options change it. The ones that edit settings and entries, such
as `--set` and `--ruleset`, work as they do [in a
profile](#work-with-profile-files), except that there are no drafts here.

| Option                                                | What it does                                                                                                                                                            |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--set`, `--unset`                                    | Set a value for this apply, or take back the one you set.                                                                                                               |
| `--ruleset`, `--environment`, `--variable`, `--label` | Use this entry instead of the profile's entry of that name. Give all of it, since nothing is taken from the profile's. `--drop-ruleset name`, and so on, takes it back. |
| `--exclude key`                                       | Leave something in the profile out, so the repository keeps what it has.                                                                                                |
| `--include key`                                       | Take an exclusion back.                                                                                                                                                 |
| `--save-to-profile`                                   | Move your changes into the profile, for every later apply.                                                                                                              |
| `--authoritative`, `--partial`                        | Delete what the profiles don't list, or stop doing so. See [Delete what a profile doesn't list](#delete-what-a-profile-doesnt-list).                                    |
| `--discard`                                           | Delete the staged apply. The profile stays.                                                                                                                             |

### What you can exclude

| To leave out        | The key                                                                                                                                                    |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One setting         | `repository.has_wiki`                                                                                                                                      |
| A group of settings | `actions.selected_actions`                                                                                                                                 |
| One entry of a list | `rulesets/Main`, `environments/production`, `variables/APPLE_TEAM_ID`, `secrets/NPM_TOKEN`, `labels/bug`, `autolinks/JIRA-`, or `actions_policies/Release` |
| A whole section     | `pages`                                                                                                                                                    |

Rulesets, autolinks, and Actions policies have to be spelled exactly as in the
profile. For the others, upper and lower case don't matter. A key that leaves
nothing out is refused, since it's most likely a typo. You can't exclude and
edit the same thing.

### Save your changes to the profile

`--save-to-profile` works when the staged apply starts from exactly one profile.
Shared variables and the repository's own settings don't count. Exclusions
aren't saved, since a profile can't hold them.

It refuses, and changes nothing, in two cases. Edit the profile's file yourself
then:

- Your changes include autolinks, or switch between having a Pages site and
  having none.
- A shared variable, or the repository's own settings, would win over your
  change once it's in the profile.

## Apply to several repositories

A batch is a folder with a staged apply for each repository, all from the same
profiles. You plan and apply them together, and can still change one on its own.

```sh
npx repotted stage rollout --batch --new octo-org/app --new octo-org/web --profile app.yaml
npx repotted plan --staged rollout --out plans.json
npx repotted apply plans.json
```

The first line makes the folder `rollout`, with `batch.yaml` and a file for each
repository, such as `rollout/octo-org/app.yaml`. As with one repository, you can
give several profiles, or none.

### Change a batch

`stage rollout` lists the repositories in it. Add options to change it:

| Option                                 | What it does                                                                                                                                                                                                            |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--new octo-org/api`                   | Add a repository, from the batch's profiles.                                                                                                                                                                            |
| `--join setup.yaml`                    | Add a staged apply that you already have, as it is. Use it when `--new` says that the repository already has one.                                                                                                       |
| `--staged-dir folder`                  | Put the files of the repositories that you add with `--new` in another folder.                                                                                                                                          |
| `--leave-out octo-org/web`             | Keep a repository in the batch, but don't plan or apply it.                                                                                                                                                             |
| `--put-back octo-org/web`              | Plan and apply it again.                                                                                                                                                                                                |
| `--repo octo-org/web`                  | Show or change one repository. It takes every option of [one staged apply](#change-something-for-one-apply-only), such as `--set repository.has_wiki=true`. With `--discard`, it takes the repository out of the batch. |
| `--exclude rulesets/Main --everywhere` | Leave something out of the apply to every repository. `--include` takes it back everywhere.                                                                                                                             |
| `--discard`                            | End the batch and delete its staged applies.                                                                                                                                                                            |

With `--everywhere`, a repository where you edited that same value is left as it
is. The command names it and exits with 1.

Discarding never deletes a staged apply that you added with `--join`. It also
keeps a file that isn't the staged apply it should be, and warns you. Move that
file before you start a new one there.

### Plan and apply it

`plan` plans every repository that isn't left out. If one can't be planned, for
example because it doesn't have the App, the command says so, plans the rest,
and exits with 1.

`apply` asks once for all of them, and then writes them one at a time. Each is
checked again first, as a single plan is. It skips:

- a repository with a locked change
- one whose staged apply you changed after you planned
- one that you left out, or took out of the batch, after you planned

When one fails, the others still go on. `--stop-on-failure` stops there instead,
and `--only octo-org/app` applies only the repositories you name.

A repository that's done leaves the batch, and its staged apply is deleted, even
one that you added with `--join`. After the last one, the batch itself is gone.
If a repository failed, or was skipped for another reason than that you left it
out, `apply` exits with 1. Plan the folder again to see what's left.

## Delete what a profile doesn't list

Normally, Repotted leaves alone the rulesets, labels, and other entries that a
profile doesn't mention. With `--authoritative`, a section of the profile
becomes the complete list, and the apply deletes everything else in it:

```sh
npx repotted plan octo-org/app --profile app.yaml --authoritative rulesets --out plan.json
```

It takes `autolinks`, `actions_policies`, `rulesets`, `environments`,
`variables`, or `labels`. Give it once for each section.

> **Read the deletions in the plan.** If the profile has nothing for a section
> that you own, everything in it goes. Deleting an environment deletes its
> secrets and variables too, and deleting a label takes it off issues and pull
> requests.

For a staged apply, set it on the file, and then plan without the option:

```sh
npx repotted stage setup.yaml --authoritative rulesets --authoritative labels
npx repotted stage setup.yaml --exclude labels/bug
npx repotted stage setup.yaml --partial
```

- `--authoritative` replaces the sections you chose before, so name them all.
- `--exclude` keeps an entry that would be deleted, even one that no profile
  mentions.
- `--partial` goes back to deleting nothing.

In a batch, add `--repo octo-org/web` to set it for one repository. [The profile
file](profile-file.md#full-section-ownership) has the exact rules.

## Work with profile files

```sh
npx repotted profiles my-profiles
npx repotted profile my-profiles/app.yaml
```

`profiles` lists the profiles and reusable definitions in a folder and its
subfolders. One in a subfolder shows with its path, such as `team/oss`. It says
who each one is for, and why any of them can't be used. It leaves out hidden
folders, such as `.git`, and linked ones.

`profile` shows one profile as it applies, with everything that it
[references](profile-file.md#reusable-definitions).

### Edit a profile

You can edit the file in any editor. For scripts and quick changes, `profile`
takes options, and saves only if the result is a valid profile:

```sh
npx repotted profile app.yaml --set repository.has_wiki=false
npx repotted profile app.yaml --label '{"name":"bug","color":"d73a4a"}'
```

| Option                                                                                        | What it does                                                                                                                                                                          |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--set section.key=value`                                                                     | Set one setting of `repository`, `merge`, `actions`, `security`, `custom_properties`, or `pages`. The value is JSON, or a plain word.                                                 |
| `--unset section.key`                                                                         | Take a setting out, so repositories keep their own.                                                                                                                                   |
| `--ruleset json`, `--environment json`, `--variable json`, `--label json`                     | Add an entry, or replace the one of that name. Give all of it, with its `name`.                                                                                                       |
| `--drop-ruleset name`, `--drop-environment name`, `--drop-variable name`, `--drop-label name` | Take an entry out of the file. If the profile references a definition with an entry of that name, that one applies again.                                                             |
| `--preview`                                                                                   | Show the result without saving it. With `--json`, you get the profile before and after.                                                                                               |
| `--owner-type type`                                                                           | Make the profile for `user`, `organization`, or `any`. What that kind of [owner](profile-file.md#owner-type) doesn't have is taken out. Use it without other edits: it saves at once. |

More that `--set` can do:

- For a setting inside a group, write the whole path, such as
  `--set actions.selected_actions.github_owned_allowed=true` or
  `--set security.code_scanning_default_setup.state=configured`.
- For autolinks, secret names, and Actions policies, which have no option of
  their own, it replaces the whole list, such as
  `--set 'secrets=[{"name":"NPM_TOKEN"}]'`. An environment's variables and
  secret names go in the environment's JSON.

### Rename an entry

Drop the old name and write the new one right after it, in one command. The
entry then keeps its place in the file:

```sh
npx repotted profile app.yaml --drop-label bug --label '{"name":"defect","color":"d73a4a","renamed_from":["bug"]}'
```

This renames it in the profile, not on GitHub. GitHub knows rulesets,
environments, and variables by name, so the next apply makes a new one and
leaves the old one there, unless you [delete it with
`absent: true`](profile-file.md#delete-something-from-the-repository). A label
is renamed on GitHub, and stays on its issues, when its old name is in
[`renamed_from`](profile-file.md#labels).

### Edit drafts

A [draft](profile-file.md#drafts) is saved even when it isn't finished or valid.
The command prints what's still wrong as warnings.

- Settings: put `drafts.` in front, as in
  `--set drafts.repository.has_wiki=false` or
  `--unset drafts.repository.has_wiki`.
- Entries: add `"draft": true` to the JSON. `--drop-draft-ruleset`,
  `--drop-draft-environment`, `--drop-draft-variable`, and `--drop-draft-label`
  take one out.
- To finish a draft entry, drop the draft and right after it write the entry
  without `"draft": true`, in one command.
- To plan what the profile stops managing once the draft is finished, set a
  list, as in
  `--set 'drafts.unset=["repository.has_projects","rulesets/Legacy"]'`.
  `--unset drafts.unset` empties it.

### What an edit does to the file

- Only what you change is changed. Your comments stay, though quotes and the
  indentation of lists may come out differently.
- A section that an edit leaves empty is removed, along with a comment right
  above it.
- Settings that [depend on](profile-file.md#settings-that-need-another-one) one
  you turn off are removed.
- Settings and lists that share parts through YAML anchors and aliases can't be
  edited this way. Edit the file yourself.

## Reuse one ruleset, environment, variable, or policy

A [reusable definition](profiles.md#reusable-definitions) is a file with one entry that
several profiles can use. Capture one from a repository that has it already:

```sh
npx repotted capture octo-org/app --kind ruleset --name Main --output main-ruleset.yaml
npx repotted capture octo-org/app --kind environment --name production --output production.yaml
npx repotted capture octo-org/app --kind variable --name APPLE_TEAM_ID --output team-id.yaml
npx repotted capture octo-org/app --kind actions-policy --name release --output release.yaml
```

`--name` is the name on GitHub. Spell a ruleset's or an Actions policy's
exactly. If there's no such entry, or more than one, the command fails and
writes no file.

- A ruleset has to be the repository's own. One that the organization set isn't
  captured.
- An environment comes without its variables and the names of its secrets. Add
  them in the file.
- A variable that looks like a password or a token gets a warning.

### Use it in a profile

Add the file to the profile's references, as a path from the profile's own
folder. This replaces the whole list, so name every ruleset file that the
profile uses:

```sh
npx repotted profile service.yaml --set references.rulesets='["main-ruleset.yaml"]'
```

The other lists are `references.environments`, `references.variables`, and
`references.actions_policies`. `--unset references.rulesets` empties one, which
changes nothing on GitHub. If the profile has an entry of the same name itself,
that one wins: [References](profile-file.md#reusable-definitions) has the
details.

### Apply it on its own

A definition works wherever a profile does, so you can give it to `plan` or
`stage` with `--profile main-ruleset.yaml`.

### Change the definition

Edit its file, or replace the entry with `profile main-ruleset.yaml --ruleset`
and the complete JSON. An Actions policy is replaced with
`--set actions_policies=` and a list of one. What you leave out is gone from the
file. The profiles that reference it use the new version from their next plan
on.

## Check allowed actions

A [list of allowed actions](profile-file.md#actions-policies) takes [GitHub's
patterns](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository#allowing-select-actions-and-reusable-workflows-to-run),
such as `docker/build-push-action@v6`. GitHub saves a pattern with a typo
without a word, and then it allows nothing. So check them first:

```sh
npx repotted check-actions 'actions/*' 'docker/build-push-action@v6' '!octo-org/old-deploy@*'
```

```text
actions/*: any repository from actions, an organization
docker/build-push-action@v6: docker/build-push-action, tag v6
!octo-org/old-deploy@*: blocks octo-org/old-deploy, archived
```

- The command looks up every part that has no \*. If the repository has one, it
  checks only the owner. If the owner has one, it checks nothing.
- A private repository that you can't see looks the same as one that doesn't
  exist.
- It exits with 1 when a pattern is malformed, names something that GitHub
  doesn't have, or couldn't be checked, for example because you reached GitHub's
  rate limit.

To look for an action to allow, search for it:

```sh
npx repotted find-actions setup node
```

This lists up to ten repositories that aren't archived, the ones with the most
stars first, and says which have an `action.yml` or `action.yaml`. GitHub can't
search for actions alone, so a result may be something else. It allows 30
searches a minute.

## Get completion in your editor

Repotted can describe the profile file to your editor, which then completes
names and values and marks mistakes. It works in editors that use the YAML
language server, such as Visual Studio Code with the Red Hat YAML extension.

1. Save the schema beside your profiles:
   `npx repotted schema > profile.schema.json`
2. Put this comment on the first line of each profile, with a blank line after
   it. For a profile in a folder below, write the path from there, such as
   `../profile.schema.json`.

```yaml
# yaml-language-server: $schema=profile.schema.json

repository:
  delete_branch_on_merge: true
```

Keep the blank line. Without it, the comment belongs to the first section, and
goes when an edit removes that section.

The schema can't check rules between settings, such as which commit titles and
messages go together, or two rulesets with the same name. Repotted reports those
when it reads the profile.

Save the schema again after you update Repotted. A
[sync](#sync-profiles-with-github) leaves this file out, so save it on each
computer.

## Sync profiles with GitHub

Keep a folder of profiles in a GitHub repository, your [config
repository](storage.md), and you have the same ones on each computer
and in the web app, with their history.

```sh
npx repotted sync my-profiles --repository octo-org/repotted-config
npx repotted sync my-profiles
```

Create the repository on GitHub first. It can be empty: the first sync then
fills it with your profiles.

The first line connects the folder with the repository, and makes the folder if
it isn't there. If the profiles are in a folder of the repository, name it with
`--path`. The folder remembers all this in `.repotted-sync.json`, so later you
name only the folder. A folder syncs with one repository.

A sync works both ways, on the repository's default branch. Changes on GitHub
come to your folder, and yours go to GitHub as one commit. That includes files
you deleted. Repotted writes a commit message that says what changed, or you
give your own with `--message`.

You need the App on that repository, with write access to Contents. Read access
is enough while only GitHub's side changes. If a ruleset or branch protection
requires pull requests on the branch, GitHub refuses the commit unless you or
the Repotted App may bypass it.

### When a file changed on both sides

Repotted leaves both versions as they are, names the file, and exits with 1.
Look at them, and then say which to keep:

```sh
npx repotted sync my-profiles --prefer remote --only app.yaml
npx repotted sync my-profiles --prefer local
```

`remote` keeps GitHub's version and `local` keeps yours. With `--only`, that
counts for one file, and you can give it more than once. Without it, it counts
for every conflict.

A first sync never deletes anything. If a file is on both sides and differs,
that's a conflict. The same goes when the branch no longer has the commit that
you last synced, for example after a force push or when the repository was made
again.

### What stays out

- Everything but `.yaml` and `.yml` files, and everything hidden, such as
  `.github`. Staged applies and batches are YAML too, so keep them outside this
  folder, or a sync sends them to GitHub.
- A file with a control or invisible character in its path, other than one that
  joins emoji or spells words.
- Links. A sync never follows one, and stops with an error if it would have to
  write through a linked folder.
- A file whose list of secrets holds more than names. It stays on your computer,
  the others sync, and the command says which file it was and exits with 1.
- A file over 1 MB, on either side, unless both have it and one renamed it. Both
  sides keep what they have, and the command says which file it was and exits
  with 1.

> **Never put a secret's value anywhere in a profile.** That check looks only at
> the lists of secrets, not at the rest of the file.

Two names that differ only in upper and lower case, such as `App.yaml` and
`app.yaml`, stop the sync, since macOS and Windows can't keep both. Rename one.

## Use it in scripts

Add `--json` to get one JSON document instead of text. It works with every
command except `mcp`. `login` prints several documents, one on each line. [JSON
output](json-output.md) describes them all.

```sh
npx repotted plan octo-org/app --profile app.yaml --out plan.json --json
npx repotted apply plan.json --yes --json
```

`apply` can't ask a question in a script, so it needs `--yes`.

| Exit code | What it means                                                                                                                                                                                                                                             |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`       | It worked.                                                                                                                                                                                                                                                |
| `1`       | Something failed or isn't finished: GitHub refused, the repository changed since the plan, a sync has a conflict, a repository of a batch is left, or an action pattern is wrong. Also when you answer no to `apply`, and when `status` finds no sign-in. |
| `2`       | The command was written wrong, such as an unknown command or option, a missing one, or options that don't go together. Nothing was changed. A name that doesn't exist, such as a setting's in `--set`, exits with 1.                                      |

`plan` exits with 0 whether or not there's something to change. To find out,
look at `changes` in its [JSON](json-output.md#plan). In the same way,
`profiles` exits with 0 when a file in the folder can't be used.
