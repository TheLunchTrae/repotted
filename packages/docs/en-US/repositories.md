---
title: Repositories and folders
summary: >-
  How a repository gets its profiles, which value wins when several set the same
  thing, and what the status of a repository means.
---

A **repository** lists the profiles it uses, in order. Repositories refer to
profiles, not the other way around: a profile doesn't say which repositories use
it. Repotted shows the repositories that you administer and that the Repotted
App is installed on.

Assigning a profile changes only Repotted's own list. The repository on GitHub
changes when you [apply](applying.md).

## Folders

A **folder** is a group of repositories with profiles and variables of its own.
Every repository in it gets those first, marked **From folder**, and then its
own. A repository is in one folder at most, and a folder of repositories can't
hold other folders.

Folders exist only in Repotted. Taking a repository out of one, or deleting the
folder, stops it from getting the folder's profiles, and leaves on GitHub what
was already applied. With **Apply profiles and variables to repositories moved
here** on, moving a repository in also opens its review.

The folders on the pages for profiles and definitions only sort those lists.

## Which value wins

A repository's configuration comes from these, and a later one wins:

1. The folder's profiles, then the variables added to the folder.
2. The repository's own profiles, then the variables added to it.
3. The repository's own settings.
4. One-off edits, for one apply.

A profile that both lists have is used once, in the folder's place. One that an
apply adds to the repository goes last in the repository's own list, after its
variables.

Single settings are decided one by one. A ruleset, environment, Actions policy,
variable, or label is taken whole: if two profiles have a ruleset named `Main`,
the later one is used, and nothing of the earlier one. Names of repository
secrets add up, because they only say which secrets are needed.

For example, a folder named `Work` has the profile `base`, which turns wikis
off. One repository in it also uses `docs`, which turns the wiki on. That
repository has its wiki on, and gets everything else from `base`.

## Own settings

**Own settings** are for what a single repository needs differently. They set
the same things as a profile, in the same editor, and win over every profile.
They can link to shared variables, but not to other reusable definitions, and
they have no drafts.

**Added action patterns**, which only own settings have, adds to the allowed
action patterns that the profiles set, or that GitHub has if they set none.

## Status

The list says when a repository's configuration in Repotted differs from what
you last applied to it:

| The row says                                | What it means                                                                                               |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **Profile changed**                         | A profile, something it links to, its own settings, or the list of profiles changed since the last apply.   |
| **Not applied**                             | It has profiles, and none has been applied yet.                                                             |
| **Variable changed**                        | A shared variable on the repository or its folder changed, or was added or taken off, since the last apply. |
| **Assignment changed**                      | Full section ownership was turned on or off since the last apply.                                           |
| **Missing profile** or **Missing variable** | It uses one that was deleted or can't be read. Take it off the repository or folder.                        |

When a profile and a variable are both the reason, the row says just **Changed**
or **Missing**. On a phone, any change says **Changed**.

An apply that leaves something out, has one-off edits, or covers only one of the
repository's profiles doesn't count as complete, so the status stays. **Mark as
applied** clears it when a review finds nothing to change.

> The status doesn't detect drift. If someone changes a setting on GitHub by
> hand, the row doesn't show it. **Compare** and **Review apply** read the
> repository again, and show it.

## Full section ownership

Normally, rulesets, environments, variables, labels, and Actions policies that
no profile lists stay as they are. With **Full section ownership** on for one of
these sections, the profiles are the complete list: an apply of all the
repository's profiles deletes everything else in the section. You turn it on for
a repository beside its profiles, or for a single apply of profiles.

- Deleting an environment deletes its secrets and variables, and deleting a
  label takes it off issues and pull requests.
- If the profiles list nothing for a section you own, everything in it is
  deleted.
- It never deletes a repository's secrets, the variables inside an environment
  that stays, or rulesets that the organization set.
- In an apply of a profile that the repository doesn't use yet, the repository's
  other profiles don't count as part of the list.
- **Change settings once** doesn't have it, since no profiles apply there.
- If a profile has a [key that Repotted doesn't
  know](profile-file.md#keys-that-repotted-doesnt-know) that could be meant for
  the section, such as `rulset`, the apply is refused.

The review shows each deletion, and **Leave out** keeps an entry.

## Renamed repositories

Repotted knows a repository by its owner and name. After a rename or a transfer
on GitHub, it's a new one to Repotted: put it in its folder again, and assign
its profiles, variables, and full section ownership again.

Its own settings are in a file named for it. Change `apply_to` in the file to
the new name, and move the file to match, such as
`repositories/octo-org/new-name.yaml`. If your profiles are stored in the
browser, add the own settings again.
