---
title: Reuse rulesets, environments, and policies
summary: >-
  Define a ruleset, environment, Actions policy, or variable once, and link to
  it from several profiles.
---

## When to use one

A ruleset can live inside a profile, and that's the simplest way. If two
profiles need the same ruleset, though, you have two copies to keep in sync.
Make it reusable instead: it becomes a file of its own, and both profiles link
to it.

The pages **Actions policies**, **Rulesets**, **Environments**, and
**Variables** hold your reusable ones. Variables are covered in [Variables and
secrets](variables-and-secrets.md).

## Names and captures

A definition has a **Target name**, which is its name on GitHub, and a **Name**,
which is what its file is called in Repotted. To capture one from a repository,
the target name has to be the name it already has there.

Capturing an environment leaves out its variables and the names of its secrets.
Add those yourself.

## Use it in a profile

A profile links to a definition, under **Use a reusable ruleset** or the same
for an environment or policy. **Remove** takes the link out again, and leaves
what's on GitHub as it is, unless the repository has [full section
ownership](assigning.md#delete-what-the-profiles-dont-list) of that section:
then the next apply deletes it.

A profile can link to several, and have some of its own. If one of its own has
the same name on GitHub as a linked one, its own is used.

You can also skip the profile. Where you pick a profile to compare or apply, you
can pick a reusable ruleset, environment, or policy too.

## Change or delete it

When you save a change to a definition, every profile that links to it has the
new version. As with a profile, Repotted then offers to review an apply to the
repositories it reaches.

Before you can delete one, take it out of the profiles that link to it. Deleting
it leaves the ruleset, environment, or policy on GitHub, with the same exception
as above.

## Branch, tag, and push rulesets

The **Rulesets** page marks each one with what it applies to, and the buttons
above the list show only one type. One marked **No type** doesn't say, so it
keeps the type of the ruleset a repository already has, and makes a branch
ruleset where there is none. Push rulesets exist only for organizations.
