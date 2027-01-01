---
title: Environments
summary: >-
  What you can set in a deployment environment, including its own variables and
  secret names, and how it's applied.
---

An environment is part of one profile, or a [reusable
definition](profiles.md#reusable-definitions) on the **Environments** page that
several profiles link to.

## What you can set

| Setting                         | Values                                                                                              |
| ------------------------------- | --------------------------------------------------------------------------------------------------- |
| Wait timer                      | Up to 43,200 minutes, which is 30 days.                                                             |
| Required reviewers              | None, or up to six users and teams that you list by ID in [the file](profile-file.md#environments). |
| Prevent self-review             | On or off. On needs at least one reviewer.                                                          |
| Administrators bypass the rules | On or off.                                                                                          |
| Deployment branches             | Any branch, protected branches, or chosen branches and tags by pattern.                             |
| Variables                       | Values that only this environment has, and links to [shared variables](variables.md).               |
| Secrets                         | The names of the [secrets](secrets.md) that the environment needs.                                  |

The variables and secret names belong to the environment. A reusable one brings
them along to every profile that links to it, and that's how a set of secret
names can be reused. In a workflow, a job that uses the environment sees its
variables and secrets over the repository's.

## How it's saved

The profile or the definition's file holds all of this, including the values of
variables. It holds only the names of secrets.

Capturing an environment leaves out its variables and the names of its secrets,
because they belong to the repository it came from. Add the ones that every
repository should have.

## How it's applied

An apply finds the environment by its name, in any case, and creates it if the
repository has none. A new one has no wait timer and no reviewers, lets every
branch deploy, and lets administrators bypass its rules, unless you set
something else.

In an environment that's already there, what you don't set stays as the
repository has it. Lists, such as the branches that may deploy, are replaced
whole. Variables and secrets that you don't list stay.

The review asks for [the value of each listed
secret](secrets.md#when-you-enter-the-values) that's missing.

> Deleting an environment deletes its secrets and variables on GitHub.
