---
title: What Repotted is for
summary: >-
  Repotted is a GitHub repository configuration management tool. You create
  reusable setups, including settings, rulesets, Actions policies, environments,
  variables, and labels. You apply them to all of your repositories, and update
  them all at once when a setup changes.
---

## The problem it solves

On GitHub, each repository is configured separately. Merge methods, rulesets for
the main branch, workflow permissions, deployment approvals, and more are spread
across about a dozen settings pages per repository, and labels are on a page of
their own. Managing several repositories by hand has these problems:

- **Manual configuration.** A new repository is configured by copying another
  one's settings page by page, and settings get missed.
- **Repeated changes.** Changing one setting in ten repositories means making
  the change ten times.
- **Configuration drift.** Repositories that should match diverge, and nothing
  on their settings pages points out the difference.
- **No source of truth.** The intended configuration of a repository isn't
  recorded anywhere.

## What Repotted does

You define the configuration once, in a **profile** that any number of
repositories can use. Repotted compares repositories with it, shows the diff,
and applies the changes you confirm.

| Setting                          | Profile | Review for one repository |
| -------------------------------- | ------- | ------------------------- |
| Wiki                             | Off     | Turned off                |
| Delete head branches after merge | On      | Turned on                 |
| Allow merge commits              | Off     | Already off               |

A profile can manage a repository's general settings, merge methods, GitHub
Actions and security settings, GitHub Pages, Actions policies, rulesets,
deployment environments, variables, the names of secrets, and labels, or only
some of these.

Besides the web app, Repotted has [a command line](command-line.md) and [an MCP
server](agents.md) for AI agents.

## Use cases

- **Configure a new repository.** Apply the profiles your other repositories
  use.
- **Change a setting in every repository.** Edit the profile, review all the
  repositories that use it together, and apply.
- **Detect drift.** Compare a repository with its profile to find settings that
  no longer match, such as ones changed by hand.
- **Keep configuration in version control.** Store the profiles in a GitHub
  repository, and every change to them is a commit.
- **Reuse an existing configuration.** Capture a repository as a profile and
  apply it to others.

## What it can change and access

- **Changes require confirmation.** Creating, editing, and saving profiles
  doesn't change any repository's settings. Repotted shows what it would change,
  and writes it only after you confirm.
- **Settings that aren't in the profile don't change.** Repotted deletes
  something, such as a ruleset or a label, only when you configure it to, and
  the review lists each deletion first.
- **Access is limited to the repositories you choose.** You install the Repotted
  App on them, and can remove it on GitHub.
  [Permissions](command-line.md#permissions) lists what it asks for and why.
- **Your own GitHub permissions apply.** Repotted acts as you, so it can't do
  more than your account can. To change a repository, you have to be one of its
  administrators.
- **The app runs in your browser.** It calls the GitHub API directly. Repotted's
  own server handles only sign-in, and stores none of your profiles, settings,
  or tokens. Your sign-in stays in your browser, in cookies that scripts can't
  read. The page itself gets only a short-lived access token.

Repotted doesn't monitor repositories or change them on its own. It reads them
while you use it, and changes their settings only after you confirm. It manages
the settings of an organization's repositories, but not those of the
organization itself.
