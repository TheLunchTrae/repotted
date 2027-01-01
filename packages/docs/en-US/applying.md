---
title: Review and apply
summary: >-
  What a review shows, what an apply writes to GitHub, and what happens when
  part of it can't be written.
---

A **review** reads a repository on GitHub and lists each difference from its
profiles. An **apply** writes those differences, after you confirm. Saving and
assigning profiles never writes to a repository.

| What you do                     | What changes on GitHub                              |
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
  settings. If a later profile of the repository overrides something in it, that
  stays, and the review says so.
- **Review apply** with several repositories selected covers the one profile you
  pick, in each of them.
- **Apply** on a folder, and **Review apply to N repositories** above the list,
  cover all the profiles of each repository. The second is for every repository
  whose profiles changed.

**Compare** shows the differences from one profile by itself, and applies
nothing.

## The review

The review lists each change by section, with the value now and the value after,
and what each new entry holds. **Leave out** drops a change from this apply, and
the profile keeps it.

Some lines need more than a look:

- **Grayed out** settings aren't applied. Another setting turns them off, or
  another profile wins, and the review says which.
- **Deletions** come only from an entry set to be removed, or from [full section
  ownership](repositories.md#full-section-ownership).
- **Secrets** that are missing have [a field for their
  value](secrets.md#when-you-enter-the-values).
- **Skipped** in a note means that GitHub can't do it there, such as a ruleset on
  a private repository on the free plan.

A review isn't saved. If you leave the page before **Apply now**, your one-off
edits, what you left out, and the values of secrets are gone.

## Changes for one apply

One-off edits are changes on top of the profiles for a single apply. They come
before the review when you apply to one repository.

**Change settings once** applies settings with no profile at all, to one
repository or several. **Edit** opens the same editor as for a profile, and
**Import** starts from a file. Nothing is saved to your profiles.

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
to start it again once the limit resets.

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
