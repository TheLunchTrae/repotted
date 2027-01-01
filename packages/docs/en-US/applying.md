---
title: Compare, review, and apply
summary: >-
  Compare a repository with a profile, review the diff, and apply it to one
  repository or several.
---

## Compare a repository with a profile

**Compare** in a repository's panel shows each setting that differs, with what
GitHub has now and what the profile wants. It changes nothing.

A comparison is about that one profile. It leaves out the repository's other
profiles and its own settings.

## What an apply covers

Each of these opens a review first, **Apply** included:

- **Review apply** in a repository's panel covers all of its profiles, in order.
  **Apply**, beside **Compare**, covers only the profile you pick there.
- With several repositories selected, **Review apply** covers the one profile
  you pick, in each of them.
- **Apply** under **Profiles and variables** in a folder's **Edit** menu covers
  all the profiles of every repository in the folder.
- **Review apply to N repositories** above the list covers every repository
  whose profiles changed, whatever you search or filter for, except those of
  owners you don't show, those marked **Not applied**, and hidden ones unless
  **Show hidden** is on.

## Read the review

An apply that you start from one repository's panel has two steps. The first is
for one-off edits: changes on top of the profiles, for this apply only. If you
don't need any, click **Review changes**. The second step is the review, and
**Back to edits** returns to the first. Every other apply of profiles starts at
the review.

If the repository doesn't use the profile yet, a box at the top says that it
will be added to the repository's profiles. It starts out selected, so that
Repotted remembers that the repository uses the profile, and tells you when the
profile changes. Deselect it to use the profile just this once.

The review lists each change by section, with the value now and the value after.
Under a new entry, such as a ruleset or an environment, it lists what the entry
holds. It leaves out what is unset or empty. A review note names each new
ruleset that isn't active, or that someone can bypass.

**Leave out** drops a change from this apply only. The profile keeps it.

Until you click **Apply now**, the review exists only on this page. If you leave
it, your one-off edits, what you left out, and the values you entered for
secrets are gone. When you go to another page, Repotted asks first about edits
and values, but not about what you left out.

A setting that's grayed out isn't applied. The review says why: another setting
turns it off, or another profile wins.

When a change says that it needs something, such as **Needs Actions write**,
GitHub would refuse it. **Apply** waits until you leave it out, or give the App
access with **Review App access** and review again. When you apply to several
repositories, only the ones that need access wait.

## Apply

Before it writes, Repotted reads the repository again. If it changed since your
review, nothing is written, and you see what the apply needs now.

If GitHub refuses a change partway, the changes before it stay, and the ones
after it aren't written. The page says which change it was and why. Fix the
cause, or leave the change out, and review again.

An apply has no undo. To go back, set the old value in the profile and apply
again. If you change it on GitHub instead, change the profile too, or the next
apply changes it back. Taking the setting out of the profile only stops Repotted
from managing it, and the repository keeps the value it has.

> An apply that leaves something out, has one-off edits, or is of only one of
> the repository's profiles doesn't count as having applied them all. The
> repository's row goes on saying that something is still to be applied.

## Apply to several repositories

The review starts with **All repositories**, which lists each change and the
repositories it affects. **Leave out everywhere** drops a change from all of
them, and deselecting **In this batch** skips one repository.

Repositories are written one at a time. One that fails doesn't stop the others,
and the page lists what didn't finish and why.

## Change something once, without a profile

Under **Change settings once**, in the panel of one or several repositories,
**Edit** opens the same editor as for a profile. What you set there is reviewed
and applied, and nothing is saved to a profile.

**Import** there starts from a file instead. See [Apply a file
once](import-and-export.md#apply-a-file-once).

## While it runs

Once you click **Apply now**, you can leave the page, or start another apply.
Applies wait in a queue and run one repository at a time. Once you leave the
page, a card at the top shows how far it is, and clicking it lists each
repository.

If you close the tab partway, the apply goes on when you open Repotted again.
After more than an hour it asks first: **Continue** writes what's left, and
**Discard** drops it. The values you entered for secrets are the exception.
They're gone with the tab, and the card asks for them again.

If an apply couldn't be finished while its page was open, the page says why, and
**Review again** starts over from what GitHub has now. If you had left the page,
the repository stays in the card with the reason: **Try again** writes what's
left, **Open repository** takes you to it, and **Dismiss** leaves it as it is.
If the repository changed since your review, there's no **Try again**: open it
and review a new apply.

You can't sign out while an apply runs. Signing out drops what's still waiting.
