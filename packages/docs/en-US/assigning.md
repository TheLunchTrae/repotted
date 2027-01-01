---
title: Assign profiles to repositories
summary: >-
  Assign profiles to a folder, see which value wins, add settings for one
  repository, and delete what the profiles don't list.
---

Nothing on this page changes a repository on GitHub. You choose what each one
should use, and then [review and apply](applying.md) it.

## Assign profiles to a folder

Each repository in a folder starts with the folder's profiles, marked **From
folder** in its panel, and then its own. A new repository only has to be moved
into the folder and applied. You assign them with **Profiles and variables** in
the folder's **Edit** menu.

With **Apply profiles and variables to repositories moved here** on, moving a
repository in also opens its review. It's off at first.

Taking a repository out of the folder ends that, but doesn't undo what was
applied.

## Which value wins

Profiles apply in the order they're listed, and a later one wins. The full order
is:

1. the folder's profiles
2. the repository's own list of profiles
3. the repository's [own settings](#settings-for-one-repository-only)
4. one-off edits, for one apply

Single settings are decided one by one. A ruleset, environment, Actions policy,
variable, or label is taken whole: if two profiles have a ruleset named `Main`,
the later one's is used, and nothing of the earlier one's.

If you apply just one of a repository's profiles, what a later profile overrides
is left alone. The review shows it grayed out, and says which profile the
repository gets it from. A profile that the repository doesn't use yet applies
whole, over its other profiles.

## Settings for one repository only

When one repository needs something its profiles don't have, don't make a
profile for it. Click **Add own settings** in its panel. The editor is the same
as for a profile, and says where each value comes from now. Change what should
differ, and click **Save**.

Own settings come last, so they win over every profile. They're part of every
apply of a profile to that repository.

For allowed actions, patterns under **Added action patterns** join the ones from
the profiles instead of replacing them, or the ones on GitHub if no profile
lists any.

## When a profile changes

When you save a profile, Repotted lists the repositories that would get
something new from it, except those of owners you don't show, and hidden ones
unless **Show hidden** is on, and asks whether to review an apply. You can do it
later: their rows say **Profile changed**, and a line above the list offers
**Review apply to N repositories** for all of them together.

If a review finds nothing to change, click **Mark as applied**. The row then
stops saying that something changed.

> Taking a setting out of a profile doesn't reset it on GitHub. The repositories
> keep the value they have, and no profile manages it anymore.

## Delete what the profiles don't list

Normally, Repotted leaves alone the rulesets, environments, variables, labels,
and Actions policies that your profiles don't mention. With **Full section
ownership**, you make the profiles the complete list for one of these. When you
apply all of a repository's profiles together, everything else in it is deleted.

Turn it on for a repository with **Edit** beside its **Profiles**, or for one
apply on the page of one-off edits. Check these effects first:

- Deleting an environment deletes its secrets and variables.
- Deleting a label takes it off issues and pull requests.
- If the profiles list nothing for a section you own, everything in that section
  goes.
- If you turn it on under **Change settings once**, only your one-off edits
  count as the list. If you turn it on while you apply a profile that the
  repository doesn't use yet, only that profile, the repository's own settings,
  and your edits count. Either way, the apply can delete what the repository's
  other profiles set.

The review lists each deletion, and **Leave out** keeps an entry. It never
deletes a secret of the repository, a variable inside an environment that stays,
or a ruleset that the organization set.

## An example setup

For someone with a few apps and some personal projects:

| Where                            | What                               | What it does                                                                             |
| -------------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------- |
| Folder `Apps`                    | `base`, `protected-main`, `labels` | What every app gets: merge settings, a ruleset for the main branch, and the same labels. |
| Folder `Personal`                | `base`                             | The same merge settings, and nothing else.                                               |
| One app that publishes a package | `releases`                         | An environment for publishing, on top of what the folder gives it.                       |
| One app with a wiki              | Own settings                       | The wiki on, although `base` turns it off.                                               |
