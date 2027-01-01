---
title: Where profiles are stored
summary: >-
  Profiles are files in the browser, in a GitHub repository of yours, or in a
  local folder. What each place keeps, and how syncing works.
---

Profiles, reusable definitions, and own settings are YAML files, kept in one of
three places. They start out in the browser. **Settings** shows where they are,
and changes it.

| Place                     | What to know                                                                                                                                               |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| This browser              | Only this browser has them, and clearing the site's data deletes them. Anyone who signs in to Repotted in the same browser sees them.                      |
| A GitHub repository       | The **config repository**. Repotted finds it when you sign in with a new browser, and each change is a commit. Whoever can read it can read your profiles. |
| A folder on this computer | You can edit the files with other tools. It needs Chrome, Edge, or another Chromium browser.                                                               |

> Your profiles move to a repository or a folder only if you select the box that
> adds them. Your repository folders, hidden repositories, and the lists of
> which repository uses which profile never move. A config repository has its
> own, and the browser and a folder on this computer share one set. So pick a
> place before you set those up.

Repotted's server stores none of this. Tokens, and the values of secrets, aren't
saved in any of the three.

## What's in a config repository

| File or folder               | What it holds                                                                                                                                                                                 |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `base.yaml`, `Apps/web.yaml` | Profiles, in the folders you made.                                                                                                                                                            |
| `definitions/`               | Reusable rulesets, environments, Actions policies, and variables.                                                                                                                             |
| `repositories/`              | The own settings of single repositories, as `owner/name.yaml`.                                                                                                                                |
| `.repotted-preferences.json` | Your repository folders, hidden repositories, which repository uses which profiles and what was last applied to it, and the names of secrets that hold [filler](secrets.md#the-filler-value). |
| `.repotted.json`             | At the top of the repository: the folder the profiles are in.                                                                                                                                 |

Each commit's message says what you did, such as
`Hide repository: octo-org/app`. You can edit the files yourself too. [The
profile file](profile-file.md) says what they can hold.

Repotted finds the repository in a new browser by the topic `repotted-config`
and `.repotted.json`. It asks first if that browser already has profiles, if
several repositories have the topic, or if another account or an organization
owns the repository. A browser where you've already chosen a place doesn't
switch by itself.

If you apply a profile that sets topics to it, list that topic too, because a
profile replaces all of a repository's topics.

## Syncing with GitHub

What you save is committed to the repository's default branch in the background.
**Sync** brings in what changed elsewhere, and applies nothing to any
repository.

- If a profile changed in both places, Repotted joins the two. If both changed
  the same thing, the **Profiles** page asks which to keep.
- If GitHub can't be reached or refuses a commit, a card at the top says so.
  Your profiles stay in this browser until they're saved. Changes to folders,
  hidden repositories, and assigned profiles last only as long as the tab.
- If a ruleset requires pull requests on the default branch, GitHub refuses the
  commits unless you, or the Repotted App, can bypass it.
- If a profile was deleted, renamed, or moved elsewhere, a sync drops changes to
  it that you haven't saved here.

Repotted works in one browser tab at a time.

## Default settings for the config repository

For a config repository in your own account, Repotted has a set of default
settings. They keep the main branch from being deleted or force pushed, and turn
off Actions, issues, projects, the wiki, discussions, and Pages. You review them
before they're applied, and **Edit** changes them. Your changes are saved as the
repository's own settings.

On GitHub's free plan, a private repository can't have rulesets, so there the
defaults only turn features off. Turning off Pages takes the site offline and
deletes its settings, and turning off Actions stops the checks that a ruleset
may require.

> Don't turn on [full section ownership](repositories.md#full-section-ownership)
> of this repository's rulesets. An apply from the **Repositories** page doesn't
> include the defaults, so it would delete the rulesets that protect the main
> branch.

## Previewing a branch

**Preview**, above the list of profiles, shows what a branch of the config
repository would change, such as one from a pull request: each profile that
would apply something different, with the value before and after. **Compare with
a repository** shows the branch's version against a real one. A preview saves
nothing and applies nothing.

Its address holds the branch's name, so a pull request can link to it. The link
works for anyone whose profiles are in the same repository:

```text
https://repotted.dev/profiles?preview=my-branch
```

## A folder on this computer

Repotted reads every `.yaml` and `.yml` file in the folder and its subfolders as
a profile, except hidden ones, and syncs when it opens, when you click **Sync**,
and each time you save. If a file changed in both places, it asks which to keep.
Repository folders, hidden repositories, and assigned profiles stay in the
browser, not in the folder.

## Back to the browser

**Use this browser** stops using the repository or the folder, which keeps every
profile it has. Nothing is copied back: you see the profiles this browser had
before. [Export](profiles.md#exported-and-imported-files) the ones you want to
take along first.
