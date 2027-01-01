---
title: Variables
summary: >-
  Where you can set a GitHub Actions variable, which value a repository gets, and
  how a new value reaches every repository.
---

Repotted saves the name and the value of a variable. To use a value in several
places, make it a **shared variable** on the **Variables** page, which is the
[reusable definition](profiles.md#reusable-definitions) of a variable.

## What you can set

| Setting | Values                                                                                                          |
| ------- | --------------------------------------------------------------------------------------------------------------- |
| Name    | Letters, digits, and underscores. It can't start with a digit or with `GITHUB_`. Case doesn't matter.           |
| Value   | Text of up to 48 KB. If it looks like a secret, Repotted asks you to confirm that it isn't one before you save. |

## Where a variable can go

- **In a profile**, as a value that only this profile has, or as a link to a
  shared variable.
- **In an environment**, in the same two ways. Jobs that use the environment see
  it over the repository's.
- **On a folder or a repository**, as a shared variable that you add with **Add
  to**, with no profile in between.
- **In a repository's own settings**.

If several of these set the same name, [the later one
wins](repositories.md#which-value-wins). A repository's panel lists each
variable it gets, with the value that wins and where it comes from. **Show
variables only on GitHub** also lists the ones that nothing in Repotted sets.

## How a new value is applied

When you save a new value for a shared variable, Repotted reads it in each
repository and environment that gets it, and shows the value there now beside
the new one. **Update N repositories** writes that variable alone, in the places
you select, without an apply of the profiles. Hidden repositories aren't
included unless **Show hidden** is on in the **Repositories** list, and neither
are those of owners you don't show.

A place that has another value than Repotted last knew starts deselected, and so
does one that doesn't have the variable yet.

Every other change, such as a new name or a value typed in a profile, is part of
a normal [review and apply](applying.md).

## When a variable is removed

Taking a variable out of a profile, folder, or repository leaves it on GitHub,
unless the repository has [full section
ownership](repositories.md#full-section-ownership) of variables. **Remove it
from the repository**, on the **Variables** tab of a profile, makes the next
apply delete it from each repository that uses the profile.

## Who can read the values

Whoever can read your [config repository](storage.md) can read the values of the
variables in it. If it's public, that's everyone.
