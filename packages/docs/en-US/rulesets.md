---
title: Rulesets
summary: >-
  What you can set in a ruleset, and how an apply matches it with the rulesets a
  repository has.
---

A ruleset is part of one profile, or a [reusable
definition](profiles.md#reusable-definitions) on the **Rulesets** page that
several profiles link to.

## What you can set

| Setting     | Values                                                                                                                                                                                                                                       |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name        | The ruleset's name on GitHub.                                                                                                                                                                                                                |
| Applies to  | Branches or tags. Pushes too, for organizations.                                                                                                                                                                                             |
| Enforcement | Active, Evaluate, or Disabled. Evaluate needs GitHub Enterprise.                                                                                                                                                                             |
| Include     | The default branch, all of them, or patterns such as `refs/heads/release/*`.                                                                                                                                                                 |
| Exclude     | The default branch, or patterns.                                                                                                                                                                                                             |
| Rules       | Restrict creations, updates, and deletions. Block force pushes. Require linear history, signed commits, a pull request, or status checks, with the options of the last two.                                                                  |
| Bypass list | Repository roles, deploy keys, and GitHub Apps, and for organizations also organization admins, custom roles, and teams. Each can bypass always or as exempt. In branch rulesets, all but deploy keys can also bypass in pull requests only. |

Other rules, such as a merge queue, can be set in [the
file](profile-file.md#rulesets). The editor names them and keeps them.

## How it's applied

An apply finds the ruleset by its exact name, and creates it if the repository
has none. A new one is an active branch ruleset with nobody on its bypass list,
unless you set something else. It covers no branch until **Include** names one.

In a ruleset that's already there, what you don't set stays as the repository
has it. The branches it covers, its rules, and its bypass list are each replaced
whole once you set them. So a rule that isn't in your list is removed, a listed
rule keeps the options you leave out, and an empty bypass list removes everyone
on it. **Leave its rules to GitHub**, and **Leave it to GitHub** on the bypass
list, stop managing them instead.

On GitHub's free plan, private repositories can't have rulesets. An apply skips
them there, and the review says so. The review also names each new ruleset that
isn't active, or that someone can bypass.

A disabled ruleset isn't a [draft](profiles.md#drafts). GitHub gets it, turned
off. A draft isn't sent at all.
