---
title: Repositories and folders
summary: >-
  What the status of a repository means, how folders work, and what to do after
  a rename on GitHub.
---

## Status in the list

A note on a repository's row says when something needs your attention:

| The row says                                | What it means                                                                                                                        |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Profile changed**                         | Its profiles, or the list of them, changed since you last applied them. Review an apply.                                             |
| **Not applied**                             | It has profiles, but none has been applied yet. Review an apply.                                                                     |
| **Variable changed**                        | The same, for a shared variable.                                                                                                     |
| **Assignment changed**                      | [Full section ownership](assigning.md#delete-what-the-profiles-dont-list) was turned on or off since the last apply.                 |
| **Missing profile** or **Missing variable** | It uses one that was deleted or can't be read. Take it off the repository, or off its folder if it comes from there, or put it back. |

When a profile and a variable are both the reason, the row says just **Changed**
or **Missing**. On a phone, anything that changed says **Changed**.

## Folders

Every repository in a folder uses the [profiles assigned to the
folder](assigning.md#assign-profiles-to-a-folder). A repository is in one folder
at most, and these folders can't hold other folders.

Folders exist only in Repotted, so nothing on GitHub changes when you make or
delete one. The repositories of a deleted folder stop getting its profiles, but
keep what was already applied.

The folders on the pages for profiles, rulesets, and the rest only sort the
list, and can hold other folders.

## After you rename a repository on GitHub

Repotted knows a repository by its name. If you rename it on GitHub, or move it
to another owner, put it in its folder again, and give it its profiles,
variables, and full section ownership again.

If it has own settings and you keep your profiles on GitHub or in a folder on
your computer, change `apply_to` in their file to the new name, and move the
file to match, such as `repositories/octo-org/new-name.yaml`. If you keep your
profiles in this browser, add the own settings again.
