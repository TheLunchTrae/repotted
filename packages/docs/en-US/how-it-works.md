---
title: How Repotted works
summary: >-
  The core concepts: how profiles, repositories, reviews, and applies fit
  together, and how profiles combine.
---

## Core concepts

- A **profile** defines the configuration of a repository. You start with an
  empty one, or capture the configuration of an existing repository. It's [a
  YAML file](profile-file.md) that the app's editor writes for you.
- A **repository** uses one or more profiles. You assign them to the repository
  itself, or to the folder it's in.
- A **review** compares the repository's current configuration on GitHub with
  its profiles, and lists each difference.
- An **apply** writes those differences to GitHub, after you confirm.

Profiles can be stored in a GitHub repository of your own, called your **config
repository**. That's optional. It makes your profiles available in any browser
and records every change as a commit. If you want one, set it up before you sort
repositories into folders and assign profiles, because those don't move with the
profiles. See [Where your profiles are kept](keeping-profiles.md).

## A profile manages only what it defines

A new profile is empty, and an empty profile changes nothing. In the editor,
every setting starts as **Not managed: each repository keeps its own**. When you
set a value, the profile manages that setting, and no others.

A profile can be small. One that only turns off wikis is valid, and applying it
leaves every other setting unchanged.

The same applies to rulesets, environments, Actions policies, variables, and
labels. If a profile defines one ruleset, the other rulesets on a repository
stay. Inside that ruleset, a list such as its rules is replaced as a whole. To
treat the profiles as the complete list and delete everything else, turn on
[full section ownership](assigning.md#delete-what-the-profiles-dont-list), which
is off by default.

## Saving and applying are separate

Saving a profile updates the stored configuration. Applying writes it to the
repositories on GitHub.

| When you                                     | What changes                                                                   |
| -------------------------------------------- | ------------------------------------------------------------------------------ |
| Capture or compare a repository              | Nothing. Both only read from GitHub.                                           |
| Save a profile                               | The profile. No repository's settings change.                                  |
| Assign a profile to a repository             | Repotted's list of the repository's profiles. No repository's settings change. |
| Click **Review apply** or **Review changes** | Nothing. You see what an apply would do.                                       |
| Click **Apply now**                          | The repository on GitHub.                                                      |

After you save a change that affects repositories, Repotted asks whether to
review an apply to them. If you choose **Not now**, their rows show **Profile
changed** until you apply the profiles. If a review finds nothing to change,
click **Mark as applied** instead.

Shared variables have a shorter path. When you save a new value for one,
Repotted asks where to update it, and writes it there when you confirm, without
a separate apply.

## A repository can use several profiles

Put the configuration that repositories share in one profile, and the
differences in others. Profiles apply in order, and **the later one wins** when
two define the same setting:

1. **The folder's profiles.** Apply to every repository in the folder.
2. **The repository's own list of profiles.** Assigned to this repository.
3. **The repository's own settings.** Specific to this repository. Always last.

For example, a folder named `Work` has the profile `base`, which turns wikis
off. One repository in it also uses `docs`, which turns the wiki on. That
repository has its wiki on, and gets everything else from `base`.

Repositories reference profiles, not the other way around. A profile doesn't
list the repositories that use it, so assigning or removing it doesn't change
the profile.

## Reusable definitions

A ruleset, environment, Actions policy, or variable that several profiles need
can be stored in a file of its own. The profiles link to it, so you change it in
one place. The **Actions policies**, **Rulesets**, **Environments**, and
**Variables** pages at the top of the app manage these files. They're optional.
See [Reuse rulesets, environments, and policies](shared-definitions.md).

## Profile status and drift

The **Repositories** page tracks which version of each profile you last applied.
**Profile changed** means that a profile, or the list of them, differs from what
you last applied. **Not applied** means that none of them has been applied there
yet.

> This status doesn't detect drift. If someone changes a setting on GitHub by
> hand, the row doesn't show it. To check for drift, click **Compare** or
> **Review apply**, which read the repository again.
