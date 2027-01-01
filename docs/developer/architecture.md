# Architecture

Repotted has one engine and three ways in. `packages/core` holds the engine:
the profile schema, one adapter per section, and the plan engine.
`packages/cli` wraps it as the `repotted` CLI and the MCP server, and
`packages/web` runs it in the browser as the web app. Each layer does one
job, so the rules about what Repotted may write live in one place.

## Profiles

`packages/core/src/profiles/schema.ts` defines a profile with zod. Its keys are the
fields that the GitHub REST API's write endpoints take, so GitHub's REST docs
describe each key. A setting at an endpoint of its own is kept under that
endpoint's key, with the endpoint's fields inside it when there are several;
`endpoints.ts` reads and plans those settings, and
[Settings coverage](settings-coverage.md) says where each section's
endpoints are listed and what they need. Most
sections capture the API's response as it is.
Environments are the exception: `plan/sections/environments.ts` turns GitHub's
protection rules into `wait_timer`, `reviewers`, and `prevent_self_review`,
reads `can_admins_bypass` from the environment itself, and reads
`branch_policies` from a separate endpoint. [Unknown keys](#unknown-keys) are
refused, or skipped in the web app. A rule's `parameters` and a ruleset's `conditions` are open records
passed to GitHub as they are. A branch name, as `default_branch` or a Pages site's branch, and an
environment's deployment pattern are checked by git's rules for a ref name in
`ref-names.ts`, in words the web app shows as they are; a pattern may also
hold fnmatch's `*`, `?`, and `[`. `settingValueProblems` and
`entryValueProblems` in `profile.ts` check one setting or entry by the same
schema, so a caller can check a value before it is written. `ruleParameters` checks the parameters of the rule types whose values
GitHub's REST description constrains, such as a `pull_request` rule's
`allowed_merge_methods`, so a profile GitHub would refuse partway through an
apply fails when it loads. Each parameter there is optional, because a rule
keeps the live parameters the profile leaves out; other parameters and rule
types stay open. A list section's entries and `pages` pick a branch by
`absent` and, in a profile file, by `draft`, with zod's discriminated unions,
so an error names the field that fails rather than the whole entry. Every
branch but the one a key marks has that key as `undefined`, which a
discriminated union needs.

`profileFileJsonSchema` turns `profileFile` into a Draft 7 JSON Schema for
editors, which `repotted schema` prints. JSON Schema has no `undefined`, so
there a marking key that a branch leaves out becomes `not: {}`, a key the
branch rules out; any other type JSON Schema can't hold still throws. The
refinements that span keys, such as `mergeSettingsProblems` and repeated
names, have no JSON Schema form and stay out of it.
The resolved profile rejects configured code scanning default setup or code
quality setup with Actions disabled. The editor previews through this
validation, so conflicts block saving to apply while remaining available as
drafts. Inactive settings are handled by [setting dependencies](#setting-dependencies).

`packages/core/src/profiles/profile.ts` loads a profile and the reusable definitions it
references, or the profiles a staged apply lists with their references,
merges them, and validates the result. Validating after the merge lets an
earlier profile rely on what a later one adds.

Files are read again each time, but `RecentResults` keeps what each text was
last parsed to, by its path and text, so a file without problems is parsed and
checked again only once it changes. A profile resolves to the same object while its own layer and
those of the definitions it references are the same, so what is worked out from
it can be kept by that object. These objects are shared and frozen: copy one to
change it.

A profile stands alone: it can't extend another, since applying profiles
together covers that need. The schema keeps `extends` as a key that takes
no value, so a file that names one is refused at that key rather than
dropped as an unknown field, which would apply it without what it built on,
and the editor's **Remove invalid configuration** can take it out.
`parseLayer` checks duplicate entry names and autolink prefixes in each file
before merging, separately for entries that apply and drafts. It uses the
same case-insensitive keys for environments, variables, secrets and labels as the merge, so
replacement cannot hide a duplicate, and the error names the file at fault.
Settings merge key by key, and so do the keys inside an object of settings,
such as `selected_actions`. `flattenSettings` gives each setting its path, as
`has_wiki` or `selected_actions.verified_allowed`, and `unflattenSettings`
turns paths back into settings, so merging, the sources the resolved profile
records, and saving a staged apply's edits all read a group the same way. A
ruleset, environment, variable, secret, label, or autolink replaces an earlier layer's entry of the same
name or prefix whole, and `pages: { absent: true }` replaces an earlier layer's site. The
resolved profile records which file sets each value, which
`repotted profile --json` reports and the web app shows.

### Unknown keys

`profileFields` in `profiles/profile-fields.ts` walks a file with the schema and
says which keys it doesn't know, each with the key or the place it may have been
meant for. What happens to them is a constant that the build picks, in the module
`#unknown-key-handling`:

- `refused`, in the CLI, the MCP server, and the core tests. `parseLayer`
  refuses the file, and a save leaves the key for the check of the result to
  refuse.
- `skipped`, in the web app, whose `aliases.ts` maps the module to its own. Its
  editor has to open such a file, and removes the keys on save. The resolved
  profile lists them in `unknown_keys`, and a plan warns about each.

A skipped key may have been meant to list entries, which full ownership would
then delete as unlisted. So `planStagedApply` refuses a plan that owns the
section that holds the key, or one whose name the key resembles. A key at the
top level, or one that holds anything but a single value, refuses any ownership. This covers the repository's other profiles too, when the
apply names them.

A key that only another kind of the same entry uses, such as the `target` of a
ruleset with `absent: true`, isn't a mistake. It is left unused in both, and the
JSON Schema accepts it.

### Secret names

`secrets`, in a profile and in an environment's entry, holds names and nothing
else, so that a value can't reach a file, a plan or a message. `secretEntry` in
`schema.ts` is a strict object, and so is a draft of one, and a draft
environment's `secrets` can hold only names too. Where [unknown
keys](#unknown-keys) are skipped, `profileFields` still hands `secrets` over as
written, so the schema refuses a `value`, or any key misspelled in its place,
and the file stays as it was. The messages say what is wrong
and never what was written, and a name in a well-known token's format is
refused too. `profileFields` also hands over secrets written where none can be,
as under `drafts` or in an environment with `absent: true`, for the schema to
refuse. In the web app, a staged apply is tidied as a profile is, so no unknown
key inside a section stays in its file.

The YAML library's errors and warnings quote the line they are about, so the
engine and the web app read profiles through `yaml-text.ts` alone, which says
only that a file is not valid YAML. A sync, or a commit of profiles, refuses to
send GitHub a file whose secrets aren't only names (`secretNamesProblem`), which
covers a file changed by hand.

`secrets` is a list section, so layers, sources, drafts and exclusions treat it
as they do the others. It isn't a `WrittenListSection`, so full section ownership
can't name it, and the only `Change` it can have is a delete that a
[staged apply](#what-only-one-apply-can-do) asks for.

### A repository's own settings

A file of kind `repository` holds the settings of the one repository its
`apply_to` names. It is a profile layer like any other, so merging, sources,
versions, ownership, and exclusions need nothing more for it. Three rules
make it what it is:

- `ownSettingsProblems` ties `apply_to` to the kind and refuses drafts.
- `readListed` refuses one that isn't the last file listed, so it overrides
  every profile.
- `apply_to` stays on the resolved profile, and `createPlan` refuses another
  repository. Staged applies, batches, the CLI, the MCP server, and saved
  plans all plan through it, so none can apply one elsewhere.

A Repotted from before the kind existed refuses the file instead of reading it as
a profile for any repository.

`additional_patterns_allowed` is Repotted's own key beside GitHub's
`patterns_allowed`. Both merge by key, and `planActions` joins them, so the
editor can show the profiles' list and what the repository adds apart. When
no layer sets `patterns_allowed`, it joins the live list, so the added
patterns never replace what GitHub has.

`resolveOwnSettings`, `editOwnSettings`, and `previewOwnSettings` read the file over the
profiles the caller passes, since the file doesn't list them. A missing file
reads as own settings that set nothing; an edit makes it, and one
that leaves nothing in it takes it away. `own-settings-path.ts` says where
each file goes in the profiles folder. It puts a `+` before a repository name
that starts with a dot, since syncs skip hidden files; the web app
renames a file an earlier version kept hidden.

### Setting dependencies

`profiles/setting-dependencies.ts` owns the conditions that make a setting
inactive. The web editor uses `settingCondition` to hide or disable its
controls. `activeSettings` follows dependency chains and filters nested
settings, using desired values before live values. Section planners use it
before diffing; object endpoints also filter the complete write body after
carrying live fields, so an inactive value cannot return through a PUT.
Planning reports each ignored setting as `not_applicable`.

`captureProfile` and `stringifyProfile` omit inactive settings. `editChain`
resolves the edited profile, removes inactive settings from that file's YAML
document, then resolves it again. It preserves comments on remaining settings,
never edits another file, and leaves drafts alone. Resolved profiles keep
earlier profiles' settings so a later one can enable their dependency; planning checks
the resolved values against live state. The security planner also reads
Dependabot alerts when only security updates are named, to check that
dependency without managing the alerts.

Code scanning default setup and code quality setup also need Actions enabled.
Planning uses the profile's `actions.enabled` first, then the live Actions policy when it is
unmanaged. A disabled or unreadable prerequisite skips configuration with a
warning; it never adds an unrequested enablement. Turning the setup off does
not need Actions enabled. The selected-actions list is read while the live
policy is `selected`, including when Actions is disabled, so a partial list
keeps its unmanaged fields when the profile enables Actions.

### Owner types

`owner.ts` lists what only some owners have, as
[Settings coverage](settings-coverage.md#owners) does, and `ownerConflicts`
finds those parts of a profile. The `profile` schema runs it in a
`superRefine`, and `resolveChain` validates the merged chain against it with
the type the nearest file names, so one file's type holds for every file it
builds on. `resolveChain` checks the chain's draft settings too, and warns of
a draft ruleset or environment that has what the type lacks, since a draft
entry may be unfinished.

`changeOwnerType` writes the new type and the edits that `ownerConflicts`
names in the file, drafts included: an unset setting, a dropped push ruleset,
or a ruleset or environment written whole without what it can't have, and
without a list that leaves empty. It runs through `editLayer`, as other edits
do, so the file keeps its comments and gets `owner_type` first. It edits
only the one file, so when the edit fails because a reusable definition the
file references sets what the type lacks, and the file doesn't override it,
the error names that definition. `captureProfile` leaves out what the
repository's owner lacks with `withoutOwnerConflicts` and warns of each part,
as GitHub can report such a setting for a repository that doesn't have it.

### Drafts

A [draft](https://docs.repotted.dev/profile-file#drafts) is a ruleset, environment, variable, secret, label or autolink
with `draft: true`, or a setting under the profile's `drafts` section. Each file
is split into what applies and its drafts as it is read, and the two merge
separately. So drafts never change what applies: the resolved `profile` is
exactly what the files would give with their drafts deleted, and plan, apply,
compare, and the MCP server never see a draft. Keeping drafts out of the
profile type, rather than marking them and filtering later, means a new
section or adapter can't forget to skip them.

A draft keeps known fields with unfinished values. Field selection uses the
applying schemas before `profileFile` checks that a draft
entry has a name, or an autolink its prefix. `draftWarnings` checks each
draft against the schema that would apply to it and reports what fails as
warnings. A draft setting is checked against its section's field in
`sectionSchemas`, so a field added to a section is checkable as a draft with
no other change. Draft settings merge with the same `mergeSettings` as
settings, so a group such as `selected_actions` merges key by key in drafts
too. A new settings section goes in `settingsSections` in `profile.ts` and in
`draftSettings` in `schema.ts`, which a test keeps in step; `skippedDrafts` in
`plan.ts` follows `sections` in `change.ts`. A new list section goes in
`listSections` and `listSectionEntries` in `schema.ts`, which give its
entries' name field, the key that pairs two of them, their noun, and their
schema to the profile reader, staged applies, the planner, and plan output.

A file can hold a draft and an entry of the same name, which is how a change
to a ruleset is drafted beside the version that applies. An `EntryEdit`
therefore says which of the two it edits, and writing an entry without
`draft: true` over a draft finishes it in place. Draft names are unique among
drafts, as entry names are among entries.

Plans record the drafts they left out in `skipped`. Apply reads the drafts
again with the plan's source, and compares only the changes, the ownership and
the exclusions.

`draft: true` is not `enforcement: disabled`: a disabled ruleset is GitHub
state that apply writes, and a draft is never sent.

Sync moves profile files as they are, drafts included, so a draft follows its
profile to every computer that syncs it.

A profile file can hold 1 MB. `profile-size.ts` has that limit, and what lists,
resolves, edits, imports or exports a profile checks it before the YAML library
reads the text, so a larger file lists with a problem beside the others. A sync goes by the size in GitHub's tree
and leaves a larger file as it is on both sides. It reports the file in `refused`
and keeps what the sync record had for it, so the version here isn't taken for a
change or a delete. A sync still follows a rename of a larger file that both
sides hold. A move in the web app commits through `commitProfileChanges`, which
refuses one.

What a file holds also decides how long it takes to check, so `yaml-text.ts`
bounds what makes the YAML library slow. It looks for repeated keys itself,
since the library compares each key of a map with all others. It refuses a file
with more than 50 levels, more than 1,000 anchors, aliases, and keys that are a
list or a map, one such key inside another, or aliases that repeat more than
about 1 MB. It also refuses tags such as `!!omap` and `!!binary`, and the merge
key of YAML 1.1, which no profile needs. Read a document's value with its
`yamlValue`, since the library's own limit on aliases can look through the whole
file for each one. Keep the patterns in `variable-values.ts` in proportion to
the text too: bound a repeat that many places in the text could start.

Every commit Repotted makes to a config repository gets its message from
`configCommitMessage` in `packages/core/src/profiles/commit-messages.ts`, such
as `Create profile: web/base`: a sync, which describes its files with
`profileFileChanges`, and the web app's preferences and marker commits alike.
A sync names a deleted and a created file as one move when they hold the same,
with each reference compared by the file it leads to.
A move in the web app is named after what was asked for, such as
`Move profiles to folder Apps: base, web`, and not the assignments it points at
the new paths, since nothing about them changes.

`editProfile` in `packages/core/src/profiles/profile.ts` edits a profile in
place for `repotted profile --set`, `--unset`, `--ruleset`, `--environment`,
and the `--drop-` options. It works on the YAML document rather than the parsed
value, so an edit changes only what differs and keeps comments, line endings,
indent width, and whether lists are indented, except that the YAML library
indents lists whenever the width isn't two. Edits under `drafts` address settings and keys within their
groups. The web app saves through it, so a profile edited both by hand and in
the app keeps both sets of changes, except inside an entry the app rewrites. An
edit writes nothing when the result is not a valid profile, and it refuses a
list that shares parts through YAML anchors and aliases, which an edit could
leave dangling or expand. It refuses a setting for the same reason when another
part of the file copies it, or when the section around it is shared.

Every save runs `tidyEditedDocument` in `profiles/profile-fields.ts`, which
keeps known invalid values and comments, removes [unknown keys](#unknown-keys),
including in drafts, where they are skipped, and sets bypass actor IDs GitHub ignores to the ones it keeps through
`settleIgnoredBypassActorIds`. The ruleset planner applies the same
`bypassActorIdGitHubKeeps` from `profiles/bypass-actors.ts` to both sides of
its comparison. The web app's repair editor saves raw text through
`tidiedProfileText`, which tidies it the same way.

`resolveProfile` also accepts replacement text for the file being resolved.
It checks that text at the file's real path without writing, so an invalid
file can be repaired while keeping the checks on what it references. The web
app's [repair editor](web-app.md#profiles) uses this for whole-file corrections
and refuses to save over a changed file.

## Plans

The plan workflow has separate owners under `packages/core/src/plan/`:

- `plan.ts` defines the plan and computes changes through section adapters.
- `capture.ts` reads a repository into a loadable profile.
- `saved-plan.ts` parses the plan document, including every change member
  used in the comparison before apply.
- `apply.ts` revalidates the source and live state, compares the reviewed
  changes, and executes the requests it computed.
- `format.ts` describes plans, warnings, skipped drafts, and apply failures.

Staging depends on planning; apply depends on staging to revalidate a staged
source. Planning does not depend on staging or apply, so adding a source or
changing presentation does not change the section-planning dependency graph.
Internal callers import from the owning module. `src/index.ts` remains the
package's public interface for the CLI, MCP server, and web app.

`createPlan` in `packages/core/src/plan/plan.ts` reads only the sections a profile
names. Unless it owns the section, it reads the details of only the rulesets and
environments the profile names. Each section has an adapter in
`packages/core/src/plan/sections/` that reads the repository's live state and
returns the changes that bring it in line. A
change, defined in `change.ts`, is one create, update, or delete of one
target, with the fields it changes and the request that makes it. A change to
a list entry also has `entry`, which names that entry as the profile writes
it, with the branch policy for a change to one of an environment's policies.
Programs find a change's entry by `entry`, never by parsing `target`: the
target only names the change for people, and two can read the same, as for an
environment named `Prod: branch main` and the `main` branch policy of `Prod`.
A change to an environment's variable names it the same way, in `variable`.
GitHub can't edit an autolink, so the autolinks adapter remakes one that
differs as a delete and a create of the same entry, and the create's fields
say what differs. Any other create's fields say what the new entry or site
holds, so every place that prints a plan can show it. Each request stays one
change, which apply makes and reports on its own.

Apply compares a saved plan's changes whole with a new plan's, and
`savedChange` in `saved-plan.ts` reads them with a schema that drops any member it
doesn't name. A new member of a change goes into `savedChange` in the same
change, or every saved plan reads as stale; a test applies a saved plan with a
change to each list to hold that. A plan saved before new autolinks, labels, and
Pages sites listed their fields gets them from its requests as `parsePlan` reads
it, so it still shows and applies.

`Plan.secrets` stands beside `changes` and lists each secret the profile names as
`set` or `missing`. `plan/sections/secrets.ts` reads the lists, only for the
repository or an existing environment whose entries name some, or that is
deleted, or that loses one; the
secrets of an environment that the plan creates are missing without a request.
Apply compares `changes`, ownership and exclusions, so a secret set after the review
doesn't make a plan stale, and everything that asks whether a repository is in
line goes by `changes`. `parsePlan` reads a plan saved without the list as one
with none, and refuses a name that no profile could give. `formatPlan` prints
the missing ones as `gh secret set` commands, or names the secret and its
environment where the environment's name would need quotes, since shells quote
differently. The
CLI and the MCP server take no value, since a shell's history or an
agent's transcript would keep it. Only the [web app](web-app.md#the-values-of-secrets)
does.

### Only what the profile names

A profile manages only what it names: a setting it leaves out keeps its live
value, a ruleset, environment, variable or label it doesn't name is left alone, and
inside a ruleset a key it leaves out keeps its live value. Deleting a whole
ruleset, environment, variable, label, Actions policy, autolink or Pages site needs an
explicit `absent: true` entry, so a profile can cover a repository one setting
at a time. Two smaller deletes show only in the plan: a deployment pattern that
an environment's `branch_policies` leaves out, and the old one of an autolink
that is remade. [Explicit section ownership](#explicit-section-ownership) is
the opt-in exception.

`packages/core/src/plan/match.ts` decides what counts as drift. A desired value
only needs to be present in the live value, so defaults that GitHub fills in
are not drift. Lists match as a whole, in any order. `overlay` lays a desired
value over the live one where GitHub needs the whole object: the rulesets
adapter uses it for a rule's `parameters` and a ruleset's `conditions`, so the
keys a profile leaves out keep their live values. The environment endpoint
replaces every setting, so `writeSettings` in the environments adapter sends
the live value of each setting the profile leaves out, or its default for a
new environment.

### Order

A plan lists its changes in the order they apply. Adapters establish the base
order:

1. Repository settings and merge methods.
2. Security settings: security and analysis, then Dependabot alerts before
   security updates, then the other security endpoints.
3. Actions permissions, then the selected-actions list, then workflow
   permissions.
4. Custom properties, Pages, and autolinks.
5. Actions policy creates, then updates, then deletes, so a replacement exists
   before the policies it replaces go.
6. Ruleset creates, then updates, then deletes, so a replacement exists before
   the rulesets it replaces go.
7. Environment creates and updates, then deleted deployment patterns, then new
   ones, then the environments' variables, then environment deletes. Custom branch policies are on before their
   patterns are added, and no branch or tag outside both the old and the new
   lists can deploy in between.
8. Variable creates, then updates, then deletes.
9. Label deletes, then renames, then updates, then creates. A label pairs
   with the repository's by name in any case, or, when the repository lacks
   it, by the first name in its `renamed_from` that the repository has, which
   it renames so the label stays on its issues. `addRenameIssues` in
   `schema.ts` refuses an old name that a profile label has or that two labels
   claim, so no two changes write one label.

`plan/setting-order.ts` moves an Actions enablement before the first code
scanning default setup or code quality setup it plans to configure. An explicit
setup shutdown keeps the base order regardless of the Actions change, since
shutdown needs no Actions prerequisite. The resulting order is part of the
reviewed plan and is checked again by apply; apply does not reorder requests
after review.

### Checks at plan time

A profile with an owner type makes `createPlan` read the repository first and
throw `OwnerMismatchError` when its `owner.type` is the other kind, before any
section reads. Batch reports it per member as `owner_mismatch`.

[Merge settings](https://docs.repotted.dev/profile-file#settings-that-need-another-one) and
[`prevent_self_review`](https://docs.repotted.dev/profile-file#environments) are checked before
anything is written. `mergeSettingsProblems` in `schema.ts` runs on the
profile alone when it loads, and again at plan time with the profile laid over
the live settings; `commitPairs` lists the title and message pairs the
repository settings page offers. At plan time a pair the profile doesn't
name is left out of the check, since no write sends it. A setting GitHub
leaves out of its response is not checked. Either failure stops planning, so apply never sees it.

A section that GitHub won't let Repotted read gives a warning, and the other
sections still plan: rulesets on a GitHub plan that doesn't support them, or
environments with a token that can't list them. The same holds for each
setting at an endpoint of its own. A setting the repository doesn't have gives
a warning with GitHub's reason, and one GitHub refuses with a `403` gives a
warning that names the permission it needs, from `permissions.ts`; one it
refuses with a `402`, for want of a payment method on file, gives a warning
with GitHub's reason and the same `refused` cause. A rate limit, which can be a
`403` too, is thrown instead, and stops the plan, capture or apply. `capture`
warns only about the refused settings and sections, since a feature the
repository lacks is no news: every reader returns the same `Unavailable` from
`endpoints.ts`, whose `cause` says which it is. A `403` on a write stops
apply, and the failure names the permission too. `captureProfile` also parses
each setting it captures with that setting's schema, and leaves out, with a
warning, one that fails, such as an option GitHub added after `schema.ts`, so
a captured profile always loads. The fields of an endpoint's object and of
`security_and_analysis` are parsed one by one, so only the field that fails is
left out. A commit message setting goes with its title setting, and the other
way round, since GitHub takes them only as a pair. A ruleset or environment
that fails its schema is left out whole, with a warning, and so is a label: without one of its
rules, a ruleset would have that rule removed on apply, while a profile leaves
alone a ruleset it doesn't name. The names in a profile can't hold a control or
invisible character, or be a folder in a path, so an entry named that way on
GitHub is left out too.

Each warning is a `Warning` from `change.ts`, data rather than text. One that
skips something names where, by section, key and field, and why, by `cause`:
`refused` and `unavailable` mostly come from `Unavailable`, `not_applicable`
from a plan step that sees a setting doesn't apply with the others, and
`unloadable` from a capture that can't hold what GitHub reports, as when a
setting fails its schema. A `refused` warning also has `remedy` when
Repotted knows what would lift the refusal: the App permission it needs, the
admin role, or a payment method on file. Its `message` is the reason
alone. A warning without a cause skips nothing, such as the note on a change
of visibility, and its `message` is the whole text. Readers go by these
members, never by the wording, since a reason that GitHub words, such as
"GitHub keeps none with standard runners", can explain a setting that simply
doesn't apply. A `not_applicable` warning from a plain
[setting dependency](#setting-dependencies) also has `inactive_while`, the setting and
values that turn it off, so a reader can name that setting itself.
An unlisted label or environment named `.` or `..`, which full ownership would
delete, gives a `not_applicable` warning in place of a change.
`describeWarning` in `format.ts` builds the line that text output and the MCP
server print, as `Skipped <where>: <message>`, by profile keys. The web app
builds its own review notes in `comparison.ts`, by the profile editor's
labels. `reviewOfWarnings` there turns each `not_applicable` warning about a
setting the profile sets into a greyed row instead, placed by
`settingCondition` under the setting that turns it off.

Before anything is written, `readAccess` in `repositories.ts` reads the
account's role from the repository and, with a Repotted App token, the
permissions of the App's installation that covers it. `lockChanges` in
`permissions.ts` sets those against each change and returns the ones Repotted
can't make, by index. The CLI adds both to the plan document as `access` and
`locks`, outside `changes`, so the plan that apply compares is unchanged.
`permissionsMissingForProfilePart` in `plan/part-permissions.ts` answers the
same question for a part of a profile, a section or one of its keys, by the
endpoint that holds it, so an editor can turn the part off before any plan.
`listRepositories` also returns `missing_permissions`: each installation that
holds a listed repository and hasn't accepted every permission in
`permissionsTheRepottedAppAsksFor`, with its settings page. An installation
whose repositories GitHub refuses to list goes in `refused_installations`, and
the others still load.
Apply checks neither: GitHub decides at the write, and `failureReason` in
`format.ts` turns a lasting `402`, `403` or `422` into a short reason.

The engine reaches GitHub only through the `GitHub` interface in
`github/client.ts`. `createGitHub` turns a refused request into a `GitHubError` read
from GitHub's response rather than from Octokit's message: GitHub's own
message followed by the details it lists in `errors`, the link to its docs
apart in `documentationUrl`, and `rateLimited` from the status and the
rate-limit headers, as GitHub documents them. Warnings and reasons quote the
message, so they carry no docs link; the CLI's text output names it after a
failure. The in-memory GitHub builds its refusals with the same
`responseError`, from the bodies GitHub sends. A name goes into a request's
path only through `pathSegment`, which encodes it and throws for `.` and `..`:
a URL reads those as folders.

A capture or a plan of one repository sends its reads side by side, at most 16
at a time, through `begin` and `withReadLimit` in `github/reads.ts`. It awaits them in a
fixed order, so its warnings and the failure it reports don't depend on which
answer arrives first. A rate limit, or a failure that ends the work, keeps the
reads that haven't been sent from being sent. The plan that an apply of one
repository makes before it writes reads the same way. Each repository of a
batch, or of several applies queued in the web app, reads one at a time, to
stay within GitHub's rate limits. So does an apply over MCP, where a client can
send many at once, and one that carries on after it began.

## Apply

`applyPlan` in `packages/core/src/plan/apply.ts` takes a reviewed plan, reads
the plan's `source` again, plans from that, and writes only when the new
changes, ownership and exclusions are exactly the reviewed ones. A plan without
a source is planned from the profile saved in it. Apply runs the requests it
computed itself, never the requests in the saved plan. A saved plan is a file
that anyone could edit, so apply treats it as a description to check, not a
script to run: an edited file can change which changes are applied, but can't
slip in a request that Repotted wouldn't make for them. A repository that
drifted since the plan gets no writes and a `StalePlanError` carrying the plan
it needs now.

Writes run one at a time in plan order. If one fails, apply stops and reports
the changes it already made with the one that failed, as an `ApplyError`, so
the caller can say where the repository stands.

`resumeApply` finishes an apply that was cut off after it began, as when the
web app's tab closes partway. Some of the reviewed changes are written by
then, so the new plan can't be the reviewed one. It plans again and writes
only when every change of the new plan is one the reviewed plan lists,
compared whole, and the ownership and exclusions are the reviewed ones. Two
changes read differently once the one before them is written, so they are
compared by what they write: an autolink made again after its delete, and the
settings a new Pages site gets once it exists. Any other change gives a
`StalePlanError` and no writes, so it still writes nothing a review didn't
list. A caller uses it only for a plan that may have begun to apply; a plan
known not to have begun keeps `applyPlan`'s exact comparison.

Keep these properties when you change the plan format or the engine.

## Staged applies

A staged apply (`packages/core/src/staging/staged.ts`) is a profile layer in a file of
its own. The file names the repository in `apply_to`, lists the profiles it
starts from in `extends`, and holds one-off edits as profile keys, so
`resolveStagedApply` lays it over those profiles the way a later profile lays
over an earlier one: settings key by key, and a ruleset or environment whole
by name. Its
`exclude` list then takes values out of the resolved profile. Planning and
applying use the engine unchanged, so a staged apply keeps every property of
[Apply](#apply): the saved plan names the staged file as its source, and apply
reads it again and plans from that.

The profile chain reads the staged file as a `Layer`, whose `schema`
checks the whole file, its own keys included, and yields from one parse the
profile layer, the file's own keys, and the `Adjust` that leaves its
exclusions out of the merged profile and names each one that leaves nothing
out. Showing, planning, and editing each read the staged file once, so what
they report comes from one version of it even when another program changes
the file meanwhile. `editLayer` edits it the way `editProfile` edits a
profile: it works out the edits from that one read, with `exclude` as a key of
its own, and runs a last check that the exclusions still leave a valid
profile before it writes, so a failed edit leaves the file as it was. An
exclusion and an edit of the same value are refused, since the result would
depend on which one wins.

Saving edits to the profile writes the layer's settings and entries into the
profile with `editProfile`, then clears them from the staged file. Between the
two writes, both files set the same values, so the staged apply resolves the
same whichever write fails. The clear refuses, as a failed write, when another
program changed the staged file's edits after the save read them, since
clearing them would lose a change no profile holds. A staged apply that
starts from the repository has no profile to save to, and one that starts
from several has no one profile to save to. `saveStagedEdits` counts files by
their kind and passes over shared variables, so one profile with variables
beside it can be saved to and variables alone can't. It refuses an edit that a
variable applied after the profile sets too, since the variable would win.

A staged apply's `extends` can list several profiles, which apply in order,
later ones overriding earlier ones. `LayerRead.listedProfiles` carries the
list, and `readListed` reads each profile with its references and lays them
end to end, the first listed first. A profile named twice is refused, and so
are profiles for different owner types, as `chainOwnerType` refuses any
chain that mixes them. Each link records the place of the listed profile it
came in with, so `removalWarnings` can name a later profile whose
`absent: true` removes what an earlier one adds. This is how a repository's ordered list of profiles is
planned and applied.

A repository gets a setting from the last of its profiles that sets it, and
`layerSettings` (`packages/core/src/profiles/layered-settings.ts`) is the one
place that works out which that is. A staged apply of some of a repository's
profiles can name all of them, in order, in `assigned_profiles`. The profile
chain then settles the merged profile against them through `Layer.settle`:
what a later profile sets to another value is left out before the plan is
made, and `StagedPlan.overridden` names each with its later profile. It
applies only when the profiles the apply starts from are in that list, since
one that isn't has no later profile. One-off edits stay, as they are made for
the apply. A fully owned section keeps the entries the other profiles supply,
which would otherwise read as unlisted, whether or not the list holds the
profiles the apply starts from. What was left out is part of what
apply plans again from, so a later profile that changes makes the plan stale.

### What only one apply can do

A profile goes by names and says what a repository should have, so it can't
rename what has a name already, and it never holds that a secret is to go. A
staged apply's `one_time` key can say both (`plan/one-time.ts`). In a profile
file it is an [unknown key](#unknown-keys):

```yaml
apply_to: lunch/app
one_time:
  renames:
    - { section: rulesets, from: Main, to: Primary }
    - { section: variables, environment: production, from: URL, to: ADDRESS }
  deleted_secrets:
    - { name: NPM_TOKEN }
    - { name: KEY, environment: production }
rulesets:
  - name: Primary
environments:
  - name: production
    variables: [{ name: ADDRESS, value: https://example.com }]
```

Each `to` is an entry that the file sets, which holds whatever else changes. The
plan pairs that entry with the one GitHub has under the old name, and updates
it in place, so a ruleset keeps its ID and what the entry leaves out. Once the
repository has only the new name, the rename is done and the entry is planned
like any other, which is how what is left of an apply that stopped is planned.
With both names there, neither, or two entries of the old name, the plan is
refused, and `checkRenames`
refuses one that also sets or renames something else to either name, since the
order of the writes would decide the outcome. A label's old names are in its own
entry, as `renamed_from`, in a profile too. Environments and secrets have no
rename in GitHub's API.

`Plan.one_time` carries the key, so a plan with no source replans with it.
`saveStagedEdits` and `copyStagedEdits` refuse a file that has one.

The delete of an environment carries the names of the variables and secrets that
go with it, as `also_deletes`. One added after the review changes them, so the
plan is stale, and nothing is deleted that a review didn't name. A list that
GitHub refuses to show is left out of it, and a warning says so. A secret whose
name looks like a token is counted but not named. `exclude` can't name a secret
that the same file deletes, or its environment.

### Changing what a repository already has

`captureEverything` reads all of a repository that a profile could set, for an
editor to open on. It differs from `captureProfile` in what it keeps: also what
names the one repository, its variables and its environments' own, the names of
secrets, no Pages site as `absent: true`, and a setting that does nothing while
another is off. GitHub can hold what a profile refuses, such as two rulesets of
one name, so what can't stand in one profile is left out. Everything left out
has a warning, whatever the cause, so that what couldn't be read never looks
like what isn't there. The cause is `not_applicable` for what GitHub reports only
while another setting is on, such as the selected actions. A setting that only
another type of owner can have gets no warning, since GitHub reports a value for
some of those on any repository, such as `allow_forking` on a personal one.

`oneTimeEdits` (`packages/core/src/staging/one-time-edits.ts`) then turns edits
made over that into the smallest staged apply that makes them: the settings that
differ, the changed fields of an entry there is, new entries whole, and
`absent: true` or `deleted_secrets` for what was taken out. What was loaded and
left alone is in none of it, so an apply never writes back a value that changed
on GitHub since. An edit that stops setting something is no change either,
except for the targets of a ruleset: without any, it covers nothing.
The variables and secrets of an environment are the exception: its entry holds
all of them, so one that the edited entry leaves out is deleted, and an entry
with neither list loses them all. An edit that gives an entry a name that another
one gives up in the same apply is refused, since the order of the writes would
decide which has it, and so is one that gives it the name of an entry that stays.

A changed name is a rename when the edit says which entry it was made on. An
environment is edited whole, so an edited variable of one carries its name on
GitHub in `previous_name`, which goes no further than this.

`planStagedApply` also names the exclusion that leaves out each change of the
plan, so a program can offer to leave out a row without knowing how plan
fields map to profile keys. A change to a list entry maps to the entry its
`entry` names; a settings field maps to its setting, or to the group it is
in, since GitHub writes a group at once and may tie its fields together. A test excludes
every key a wide plan names and checks that its change leaves the plan.

## Batches

A batch (`packages/core/src/staging/batch.ts`) is a folder whose `batch.yaml` lists
staged applies, one for each repository, with paths relative to the folder.
It adds no engine of its own: each member is planned with `planStagedApply`
and applied with `applyPlan`, so it keeps every property of a staged apply,
and a repository still has one staged apply at a time, since a batch starts a
new one with `createStagedApply`, which never replaces a file, or joins one
in progress. Members are planned a few at a time and applied one at a time,
in the manifest's order, and a member's failure is a result of its own rather
than the batch's. Given an earlier plan, `planBatch` reads GitHub only for
members that have none in it, or whose staged apply or profiles changed since.
The saved batch plan records the batch's id and each staged apply's
SHA-256, and apply writes a member, and ends its staged apply, only while the
file still has it, so a plan reviewed before an edit is never applied and the
edit is never discarded. Apply also reads the manifest before each member, so
a member left out or taken out after the review, or a batch that ended or
started again, is not applied. A member with no changes is planned again too,
so it ends only when the repository still matches. Before it writes a member,
apply checks that the file is that repository's staged apply and the one the
plan was made from, since it removes the file afterward. Discarding checks that each
listed file is its member's staged apply before it removes any. A file that
fails that check stays where it is and is returned as a warning; the rest
are discarded and the manifest is removed, so a damaged member file cannot
keep the batch alive. Joined files stay without a check or warning. Taking
one member out still refuses a file it cannot verify.

`namedFile` in `staged.ts` checks the paths in the manifest, and those a staged
apply lists in `extends` and `assigned_profiles`. It takes what
[a reference](#reusable-definitions) does, and also a whole path on a drive,
since Windows has no relative path between drives. `pathToNamedFile` writes
these paths, and refuses a file on a network share that the folder isn't on.

The manifest lists the profiles new members start from. A member can instead
start from profiles of its own, which the manifest records with it, so one
batch can re-apply each repository's own list of profiles. Each member's plan
says, in `batch_profiles`, what the batch starts it from, so a program can
tell a staged apply that was in progress before the batch from one the batch
started. A manifest that names one `profile`, or null, reads as a list of one,
or of none, and is saved as `profiles`. Published versions of the CLI write
that form, so it is still read.

## The CLI and the MCP server

`packages/cli/src/commands.ts` holds the commands behind a small `Io`
interface: the GitHub client, the output streams, the prompt, and the sign-in.
Tests run the real commands against the in-memory GitHub in
`packages/core/tests/support/fake-github.ts`, and `main.ts` only wires in the token,
the terminal, and the version. With `--json`, each command prints the
documents described in [JSON output](https://docs.repotted.dev/json-output).
`commands.test.ts` holds these documents to fixtures in
`packages/cli/tests/fixtures`, with the test folder's paths and random ids as
placeholders, so a change to what scripts read fails the tests until its
fixture is written again with `pnpm vitest run -u`, and shows in review as a
change to the file. What `apply` prints is held to the changes of the plan it
applied instead.

Names, values and messages come from files and from GitHub, so text output
shows each control or invisible character in them as an escape
(`shared/visible-text.ts`), all but the characters that join emoji or spell words.
`visibleText` is for one line and escapes line breaks too, so a name can't start
a line of its own. The functions of `format.ts` put every line they build
through it, and the CLI prints each single line with `printLine` or `sayLine`,
which do the same. `visibleLines` keeps line breaks, for text of several lines;
`run` puts everything the commands print through it, and the MCP server every
text it returns. The escapes are those of JSON, so `--json` still holds the same
values. YAML reads them only in double quotes, so a profile is printed with
`visibleYaml`, which quotes what needs them. `stringifyProfile` stays as it is,
since the web app tells versions of a profile apart by its text. The web app
keeps the raw text and calls `visibleText` where it draws a review or a branch
preview.

`packages/cli/src/mcp/server.ts` serves `capture`, `plan`, and `apply`, and the two
action lookups below. The server
keeps each plan in memory under a random `plan_id`, and `apply` accepts only
that ID, so an agent can apply only changes it has already shown as a plan, and
each plan applies once. `--read-only` leaves out `apply`. The server looks up
the token on every tool call, since a user token expires and refreshing it
ends the old one; [The GitHub App](github-app.md) describes the sign-in.

`packages/core/src/profiles/action-patterns.ts` checks allowed action patterns and
searches for actions, for `check-actions`, `find-actions` and the MCP tools
of the same names. Both only read. A lookup's failure belongs to its pattern,
so one pattern's failure leaves the others checked, but once GitHub limits one,
no lookup sends another request, not even one under way. GitHub has no API that
searches the Marketplace's actions, so `findActions` searches repositories, and
a result may not be an action.

The CLI ships to npm as one file bundled for Node, so shipped code uses only
`node:` APIs, and `ts:node:check` runs the bundle under the oldest Node that
`engines` allows. `repotted mcp`
imports the server and the MCP SDK when it runs, so the other commands, each
a short process, start without loading the SDK and its JSON Schema validator.

## The web app

The web app bundles the engine into its page and calls it directly, with its
state in classes the tests drive against the same in-memory GitHub. It runs
no CLI and reads no JSON output. [The web app](web-app.md) describes it.

## Reusable definitions

A definition uses the profile storage, discovery, editor, and sync paths, with
an explicit `kind` (`actions-policy`, `ruleset`, `environment`, or `variable`) that
constrains it to its section, with exactly one target name there, an optional
draft and unsets, and `owner_type`. A profile's `references.actions_policies`,
`references.rulesets`, `references.environments`, and `references.variables`
list definitions by path, relative to that profile and with forward slashes. The
schema refuses a path that starts at a root or a drive, or holds a backslash,
so a reference names the same file on every system. `..` is allowed, since a
definition can be in a sibling folder, and `readText` reads only regular files.
General Actions settings remain in the `actions` settings section. Definitions
cannot inherit profiles or reference other definitions, except that an
environment can reference variables.

`readListed` refuses a profile listed twice, then expands each listed profile's
reference links. Each referenced definition applies immediately before its
consumer's inline layer, and an inline entry replaces a referenced one of the
same name whole. Two references that supply one target are refused before that,
since the replacement could hide the clash. Environment names match in any
case, by `environmentKey`, and variable and secret names by `variableOrSecretKey`. Reusing one definition from several consumers
applies it at each consumer's position, so explicit later references keep their
precedence. Source maps retain the definition's path. Normal resolved
validation checks owner types and cross-section dependencies after merging.
Editing works on the original YAML document and preserves references. Discovery
retains declared references even when another field prevents resolution, so
lifecycle dependency checks do not overlook invalid consumers.

Plans made from files record `source`: a profile path, a staged path, or inline
text with its resolution directory. `applyPlan` resolves it again before reading
live state and compares the regenerated requests with the reviewed requests.
Missing definitions fail before any write. Assignment versions hash resolved
settings, so transitive definition changes participate without another cache.
`captureDefinition` reads only the selected section and repository owner
metadata. It selects one exact name, or an environment's in any case, and
refuses a missing or ambiguous target, an unavailable read, and environment
protection the owner type can't have, instead of saving a weaker or empty
definition. The planners keep live fields a definition leaves out, and never
change an environment's secrets. They read its secrets' names, and read or write
its variables, only when the profile lists some for it.

An environment entry, in a profile or a definition, can hold
`references.variables` of its own. `linkTo` reads those definitions with the
file and puts their variables into the entry before any file is merged, so the
resolved `Profile` has variables and no references. The definitions are in the
chain, but they set nothing outside their environment. An editor writes an
environment whole, so `linked_environments` on the resolved profile keeps each
one as the first file would write it, and `environmentsAsWritten` gives them
back. `declaredReferences` and `withRewrittenReferences` cover both places, so
moves, deletes, and exports follow both.

`plan/sections/action-policies.ts` reads `/actions/policies` with
`has_parents=false`, follows pagination, filters repository-owned summaries,
and loads each policy's details. A short page before the reported total refuses
planning and capture. The API needs Administration write permission even for
reads. The planner pairs by exact name, preserves omitted live fields and rule
parameters, and creates and updates before deleting. Duplicate live names
refuse planning. Explicit ownership reconciles repository policies only;
inherited policies remain outside its reads and writes. The saved-plan schema,
staged exclusions, drafts, source maps, and comparisons treat policies as named
entries, independently of the general Actions settings.

### Explicit section ownership

The sections an apply can own are the list sections but `secrets`, which
`plan/ownership.ts` takes from `writtenListSection` in `profiles/schema.ts`: the
sections that are lists of named entries Repotted writes. Fixed sets of settings, such as
Actions settings, have nothing to prune, so they are not ownable. Ownership
belongs to staged applies and plans, never profiles: it applies to the
resolved combination of layered profiles, and one layer cannot say whether its
list is the complete one.
`createPlan` receives ownership after resolution of the complete combination.
Each collection is fully enumerated before unlisted repository entries become
ordinary `absent` entries, preserving the adapters' write ordering. Retained
entries use the same partial-field semantics as other applies. Label rename
sources count as desired until renamed. Ambiguous live names stop planning.

Exclusions remain in the plan independently of its effective profile. Entry
exclusions protect entries from generated deletions. A section exclusion
disables ownership for that section. The staged editor accepts exclusion keys
for generated changes even when no source names them. Unavailable or refused owned reads stop the plan;
pagination with an advertised total refuses a truncated final page. Organization
rulesets are outside repository ownership and the review says so.

A saved plan retains its original desired profile, authoritative sections and
exclusions, rather than freezing generated deletions into the desired profile.
Apply enumerates and reconciles again before comparing complete writes. A new
live entry therefore makes an authoritative plan stale. Ownership does not
persist through saving staged edits to a source profile.
