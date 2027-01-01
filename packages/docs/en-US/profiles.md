---
title: Profiles
summary: >-
  What a profile is, what it can set, and how reusable definitions let several
  profiles share a ruleset, environment, Actions policy, or variable.
---

A **profile** is a reusable set of repository configuration. You assign it to
any number of [repositories or folders](repositories.md), and an
[apply](applying.md) writes it to them. It's stored as [a YAML
file](profile-file.md), which the app's editor writes for you.

## What a profile can set

| Tab              | What you can set                                                                                                                                                                               |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository       | The description, website, visibility, default branch, and forking. Features such as issues, the wiki, and discussions. Auto-merge, deleting merged branches, sign-off, and immutable releases. |
| Merge            | The merge methods, and the title and message of merge and squash commits.                                                                                                                      |
| Actions          | Which actions may run, the default workflow permissions, access from other repositories, workflows from forks, retention and cache limits, and OpenID Connect.                                 |
| Security         | Advanced Security, Dependabot, code scanning, code quality, and secret scanning.                                                                                                               |
| Pages            | The source, custom domain, HTTPS, and who can see the site.                                                                                                                                    |
| Actions policies | [Who and what may start a workflow.](actions-policies.md)                                                                                                                                      |
| Rulesets         | [The branches or tags they cover, their rules, and who can bypass them.](rulesets.md)                                                                                                          |
| Environments     | [Protection rules, deployment branches, variables, and secret names.](environments.md)                                                                                                         |
| Variables        | [Names and values.](variables.md)                                                                                                                                                              |
| Secrets          | [Names only.](secrets.md)                                                                                                                                                                      |
| Labels           | The name, color, and description. **Renamed from** names a label's old name, so an apply renames it and issues keep it.                                                                        |

Topics, custom properties, autolinks, and the reviewers of an environment can be
set only in [the file](profile-file.md). The editor keeps them, and a review
shows what they change. Saving in the editor removes keys that Repotted doesn't
know.

## Only what it sets

An empty profile changes nothing. Every setting starts as **Not managed: each
repository keeps its own**, and the profile manages a setting once you give it a
value. Taking the value out again doesn't reset it on GitHub: the repository
keeps what it has, and the profile no longer manages it.

Rulesets, environments, Actions policies, variables, and labels work the same
way, entry by entry. An apply finds an entry on GitHub by its name:

- If the repository has one with that name, the apply updates it.
- If it doesn't, the apply creates it.
- If you rename an entry in the profile, the apply creates a new one, and the
  old one stays. Only labels have **Renamed from**.
- If you take an entry out of the profile, it stays on GitHub. **Remove it from
  the repository** keeps it in the profile as something to delete.

[Full section ownership](repositories.md#full-section-ownership) turns this
around: whatever the profiles don't list is deleted.

## Saving and deleting

Saving a profile changes no repository's settings. If the change gives
repositories something new, Repotted offers to review an apply to them. After
**Not now**, their rows say **Profile changed**, or **Not applied** if no
complete apply was made yet.

Deleting a profile takes it off the repositories and folders that use it. What
was already applied stays on GitHub.

## Reusable definitions

A ruleset, environment, Actions policy, or variable can be part of one profile.
It can also be a reusable definition: a file of its own, on the **Rulesets**,
**Environments**, **Actions policies**, or **Variables** page, which any number
of profiles link to. When you save a change to a definition, every profile that
links to it has the change, and Repotted offers to review an apply to the
repositories it reaches. For a new value of a shared variable, it offers to
[write that alone](variables.md#how-a-new-value-is-applied).

- A profile can link to definitions and have entries of its own. If one of its
  own has the same name on GitHub as a linked one, its own is used.
- **Target name** is what it's called on GitHub, and **Name** is what its file
  is called in Repotted. For a variable, these are **Name** and **File name**.
- Where you pick a profile to compare or apply, you can also pick a reusable
  ruleset, environment, or Actions policy by itself.
- **Remove** in a profile takes out the link. The entry stays on GitHub, unless
  the repository has full section ownership of that section.
- A definition can't be deleted while a profile, an environment, or a
  repository's own settings links to it. Deleting it leaves the entry on GitHub,
  with the same exception.

A profile can't build on another profile. To combine them, [give a repository
both](repositories.md#which-value-wins).

## Drafts

**Save as draft** saves your changes to a profile without putting them to use.
Drafts are stored with the profile, and no apply uses them. **Save** finishes
the whole draft along with your other changes.

## Owner types

Some settings exist only for repositories that an organization owns, such as
teams and push rulesets. A profile is for personal accounts, for organizations,
or for any owner, which is what a new one is unless you choose otherwise:

- **Personal accounts**: the editor hides what only organizations have.
- **Organizations**: everything shows.
- **Any owner**: everything shows, and what only organizations have is marked.

A profile for one kind of owner can't be applied to a repository of the other
kind, or together with a profile for the other kind.

A one-time apply and a repository's own settings go by who owns the repository:
for a personal account's, what only organizations have is hidden.

## Captured profiles

A capture reads a repository into a new profile, and changes nothing on GitHub.
It leaves out what belongs to that one repository: its description, website,
visibility, topics, the domain of its Pages site and who can see it, its code
scanning languages, and its variables and secret names, including those of its
environments. The profile manages the rest, down to the name of the default
branch, and is for the kind of owner that the repository has. If GitHub wouldn't
show Repotted a setting, the profile's page says so.

## Exported and imported files

An exported file holds the profile as you last saved it, along with the reusable
definitions it links to. That includes the values of variables, and only the
names of secrets.

When you import one, **Save as reusable** adds its definitions to yours, and
**Keep in the profile** writes them into the profile. An import never replaces a
file you have. The **Rulesets** page also takes the JSON file that GitHub's
**Export ruleset** downloads.

The file can say which of the two starts out selected, with `keep_bundled` at
the top level, as `reusable` or `inside`.
