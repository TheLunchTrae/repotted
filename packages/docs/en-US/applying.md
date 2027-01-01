---
title: Review and apply
summary: >-
  What a review shows, what an apply writes to GitHub, and what happens when
  part of it can't be written.
---

A **review** reads a repository on GitHub and lists each difference from its
profiles. An **apply** writes those differences, after you confirm. Saving and
assigning profiles changes no repository's settings.

| What you do                     | What changes in a repository's settings             |
| ------------------------------- | --------------------------------------------------- |
| Capture or compare a repository | Nothing. Both only read.                            |
| Save or assign a profile        | Nothing.                                            |
| Review an apply                 | Nothing. You see what it would do.                  |
| **Apply now**                   | The repository gets what the review shows.          |
| **Update N repositories**       | [One shared variable](variables.md) gets its value. |

## What an apply covers

- **Review apply** on a repository covers all of its profiles and its own
  settings.
- **Apply**, beside **Compare**, covers one profile and the repository's own
  settings. What a later profile of the repository overrides is left out, and
  the review says so.
- **Review apply** with several repositories selected covers the one profile you
  pick and each repository's own settings.
- **Apply** on a folder, and **Review apply to N repositories** above the list,
  cover all the profiles of each repository. The second is for the repositories
  whose profiles changed. It leaves out hidden ones unless **Show hidden** is
  on, those of owners you don't show, and those marked **Not applied**.

A profile that the repository doesn't use yet applies whole, over its other
profiles. A box in the review, selected at first, also adds it to the
repository's profiles. Deselect it to use the profile just once.

**Compare** shows the differences from one profile by itself, and applies
nothing.

## The review

The review lists each change by section, with the value now and the value after,
and what each new entry holds. **Leave out** drops a change from this apply, and
the profile keeps it.

Some lines need more than a look:

- **Grayed out** settings aren't applied. Another setting turns them off, or
  another profile wins, and the review says which.
- **Deletions** of a whole entry, such as a ruleset or a label, come only from
  one set to be removed, from one you delete in **Change settings once**, or from
  [full section ownership](repositories.md#full-section-ownership). **Take the
  site down** deletes the Pages site, and an autolink that changes is deleted and
  created again. A list that a profile sets, such as an environment's branch
  patterns, loses what isn't in it. **Apply now** on one repository first names
  each whole entry, variable, and secret it deletes, and the Pages site, with what
  goes along with an environment.
- **Secrets** that are missing have [a field for their
  value](secrets.md#when-you-enter-the-values).
- **Skipped** in a note names something the apply leaves out, and says why.
  Usually, GitHub doesn't offer it there, such as a ruleset on a private
  repository on the free plan, or wouldn't let Repotted read it.

A review isn't saved. If you leave the page before **Apply now**, your one-off
edits, what you left out, and the values of secrets are gone.

## Changes for one apply

One-off edits are changes on top of the profiles for a single apply. They come
before the review when you start an apply from a repository's panel. In other
applies to one repository, **Back to edits** opens them. An apply of profiles to
several repositories, or to ones you select in the list, has none.

**Change settings once** applies settings with no profile at all, and saves
nothing to your profiles.

For one repository, **Edit** opens on everything it has on GitHub: its settings,
rulesets, Actions policies, environments, variables, labels, and the names of its
secrets. You can change or delete any of it, and the apply writes only that. What
you leave alone stays as it is, even if someone changes it on GitHub meanwhile.

- **Secrets** stay unless you replace or delete them. The review asks for the new
  value.
- **Names** of rulesets, Actions policies, variables, and labels can change.
  GitHub can't rename environments or secrets.
- **Topics**, custom properties, autolinks, and the reviewers of environments
  can't be changed here, and neither can a few parts that the editor names, such
  as the languages that code scanning checks.
- **What Repotted couldn't read**, or can't hold, is listed at the top, and can't
  be changed. A setting that GitHub doesn't report says so in its place, and
  can't either, unless another setting has to be on first.

For several repositories, **Edit** starts empty. **Import** starts from a file
instead, for one or several.

## What an apply does

Before it writes, Repotted reads the repository again. If it changed since the
review, nothing is written, and you review again.

Changes are written one at a time. If GitHub refuses one, the ones before it
stay and the ones after it aren't written, and the page says which one it was
and why. With several repositories, one that fails doesn't stop the others.

Applies wait in a queue, and go on while you use the rest of Repotted. If you
close the tab partway, the apply goes on when you open Repotted again, and after
more than an hour it asks first. The values of secrets are lost with the tab, so
it asks for those again. If GitHub's rate limit stops an apply, it waits for you
to start it again once the limit resets. You can't sign out while an apply is
being written, and signing out drops the ones still waiting.

## Going back

An apply has no undo. To go back, set the old value in the profile and apply
again. If you change it on GitHub instead, the next apply changes it back.

## Changes that need access

**Needs** beside a change, such as **Needs Actions write**, means that GitHub
would refuse it. Either the Repotted App doesn't have that permission on the
repository, or you aren't one of its administrators. The apply waits until you
leave the change out or the access is there.

When Repotted starts to need a new permission, the owner of each account or
organization has to accept it on GitHub. Until then, the **Repositories** page
names the owner and what's missing. [Permissions](command-line.md#permissions)
lists what the App asks for and why.
