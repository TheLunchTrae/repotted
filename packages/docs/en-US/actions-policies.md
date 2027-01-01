---
title: Actions policies
summary: >-
  What you can set in an Actions policy, which says who and what may start a
  workflow, and how it's applied.
---

An Actions policy is part of one profile, or a [reusable
definition](profiles.md#reusable-definitions) on the **Actions policies** page
that several profiles link to. On GitHub, policies are in a repository's
**Settings**, under **Actions** and then **Policies**.

Which actions a workflow may use, and what its token can do, are single settings
on a profile's **Actions** tab instead.

## What you can set

| Setting            | Values                                                                                                            |
| ------------------ | ----------------------------------------------------------------------------------------------------------------- |
| Enforcement        | Active, Evaluate, or Disabled. Evaluate needs GitHub Enterprise.                                                  |
| Workflow targeting | All workflows, or selected ones by path, such as `.github/workflows/release.yml`.                                 |
| Restrict events    | The events that may start the workflows, such as `push` or `workflow_dispatch`. An empty list blocks every event. |
| Restrict actors    | The users, teams, apps, and roles that may start them, each by type and ID. An empty list blocks everyone.        |

## How it's applied

An apply finds the policy by its exact name, and creates it if the repository
has none. A new policy covers all workflows unless you select some.

In a policy that's already there, what you don't set stays as the repository has
it, and its list of rules is replaced whole once you set it.
