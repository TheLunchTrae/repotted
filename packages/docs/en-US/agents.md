---
title: Use Repotted with an AI agent
summary: >-
  Give an AI agent tools to capture repositories, plan changes from a profile,
  and apply a plan.
---

## What an agent can do

Repotted has an MCP server, which gives an AI agent tools to work with. It runs
on your computer. Example requests:

- "Which settings differ between octo-org/app and octo-org/web?"
- "Write a profile with the merge settings and rulesets of octo-org/app."
- "What would base.yaml change in octo-org/web?"

To change a repository, the agent has to make a plan first. The plan lists each
change, with the value now and the value after. The agent can apply only a plan
that it got this way, and can't add anything to it.

> **Read the plan before you agree.** Repotted tells the agent to show it to you
> and to get your yes, but it can't check that the agent did. Have your client
> ask you each time before it uses the `apply` tool, or [leave that tool
> out](#read-only-mode).

## Set it up

You need [Node.js](https://nodejs.org/) 22 or later. Add this to the MCP
settings of your client:

```json
{
  "mcpServers": {
    "repotted": { "command": "npx", "args": ["-y", "repotted", "mcp"] }
  }
}
```

Where these settings are, and their exact form, depends on the client. What it
has to run is `npx -y repotted mcp`.

Paths to profiles count from the folder that the server starts in, which the
client chooses. If a file isn't found, give the agent its full path.

## Sign in

The agent uses your sign-in on the command line. Without one, the first tool it
uses returns a code to enter at
[github.com/login/device](https://github.com/login/device) instead of an answer.
Then tell the agent to try again. The Repotted App also has to be installed on
the repositories you want to manage.

A token in `GITHUB_TOKEN` works too. [Use a token
instead](command-line.md#use-a-token-instead) has the order. To sign out, run
`npx repotted logout`.

## The tools

| Tool            | What it does                                                                                                                                                                                                              | Changes GitHub |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `capture`       | Reads a repository and returns its configuration as a profile. With a `kind` and a `name`, it returns one ruleset, environment, variable, or Actions policy as a [reusable definition](profiles.md#reusable-definitions). | No             |
| `plan`          | Compares a repository with a profile, given as text or as a file, and lists the changes. If there are any, it returns a `plan_id` for `apply`.                                                                            | No             |
| `apply`         | Applies one plan, by its `plan_id`.                                                                                                                                                                                       | Yes            |
| `check_actions` | Checks what patterns of allowed actions match on GitHub.                                                                                                                                                                  | No             |
| `find_actions`  | Searches GitHub for actions to allow.                                                                                                                                                                                     | No             |

`apply` checks the repository again before it writes. If it changed since the
plan, nothing is written, and the agent has to plan again. Each plan works once,
and only until the server stops.

`plan` can also [delete what the profile doesn't
list](profile-file.md#full-section-ownership), when the agent names sections as
`authoritative`. The plan then starts with `Full ownership`, and lists each
deletion.

No tool takes a secret's value, because the conversation would keep it. For a
profile that lists secrets, `plan` says which are missing, and how to set them
with the GitHub CLI. Don't paste a value into the chat.

The tools apply one profile to one repository at a time, and don't save files.
To prepare one-off changes, apply to several repositories, or sync profiles, use
[the command line](command-line.md).

## Read-only mode

Add `"--read-only"` after `"mcp"`, and the server leaves out the `apply` tool:

```json
{
  "mcpServers": {
    "repotted": { "command": "npx", "args": ["-y", "repotted", "mcp", "--read-only"] }
  }
}
```

The agent can still capture and plan. You can save the profile it writes, and
[plan and apply it yourself](command-line.md#plan-and-apply).

This limits only these tools. An agent that may run commands on your computer
could also run `repotted apply` there, so keep that behind a question in your
client too.
