# Sign in

Repotted reads and changes repositories through the Repotted GitHub App,
named Repotted App on GitHub. The CLI and the MCP server share one sign-in,
so signing in with one signs in both. The [web app](web-app.md#sign-in)
signs in with the same App from the browser, and keeps that sign-in in the
browser alone.

## Sign in with GitHub

1. Start the sign-in:
   - On the command line, run `npx repotted login`.
   - From an agent, ask it to use any Repotted tool. With no sign-in, the tool
     replies with a code.
2. Repotted shows a code. Open [github.com/login/device](https://github.com/login/device)
   and enter the code.
3. Authorize the Repotted App. Repotted finishes signing in on its own.

Repotted keeps the sign-in in your system keychain: Keychain on macOS,
Credential Manager on Windows, and the Secret Service, such as GNOME Keyring
or KWallet, on Linux. The sign-in lasts as long as you use Repotted at least
once every six months.

To sign out, run `npx repotted logout`.

Signing out removes only the Repotted sign-in. With a token in
`GITHUB_TOKEN` or `GH_TOKEN`, or a GitHub CLI sign-in, Repotted goes on using
that token.

To take away the App's access completely, revoke it in your GitHub settings
under **Applications**.

## Give the App your repositories

The Repotted App reaches only the repositories it is installed on. Install it
on each repository, or each account or organization, that you want Repotted
to manage. On an organization, an owner installs the App or approves your request.

The App asks for these repository permissions:

- **Administration**, read and write: to read repository settings and
  rulesets, and to change them when you apply a plan. The web app also
  [creates a repository for your profiles](web-app.md#create-a-repository-for-your-profiles)
  with it, only when you ask.
- **Actions**, read and write: to read deployment environments and the cache
  size limit, and to read and set the OpenID Connect subject claim.
- **Variables**, read and write: to manage a repository's GitHub Actions
  variables.
- **Environments**, read and write: to manage the variables of deployment
  environments, to read the names of their secrets, and to set one when you
  enter its value.
- **Secrets**, read and write: to read the names of a repository's secrets, so
  that a plan can say which of [those a profile lists](profiles.md#secrets) are
  missing, and to set one when you [enter its
  value](web-app.md#enter-the-values-of-secrets) or choose a filler value in the
  web app. GitHub never
  gives an app the value of one.
- **Contents**, read and write: to keep profiles in a GitHub repository and
  commit your changes to them. Repotted reads and writes only YAML profiles
  there, and the web app's `.repotted.json` and `.repotted-preferences.json`.
- **Pages**, read and write: to manage GitHub Pages.
- **Custom properties**, read and write: to set a repository's custom
  property values.
- **Issues**, read and write: to manage labels.
- **Code scanning alerts**, read: to read the code scanning AI Scan setting.
- **Metadata**, read: required by GitHub for every App.

When the App asks for a permission it didn't have before, GitHub asks an
owner of each account or organization it is installed on to accept it, and
until they do, the App goes on without it there. The web app's
[repositories page](web-app.md#repositories) names each owner whose
installation lacks some.

Repotted can only do what your own GitHub account may do on a repository. To
change a repository's settings, you need to be an administrator of it.

## Use a token instead

Repotted takes the first sign-in it finds, in this order:

1. The `GITHUB_TOKEN` or `GH_TOKEN` environment variable, for CI and scripts.
2. The `repotted login` sign-in.
3. The GitHub CLI's sign-in for github.com, from `gh auth login`.

A fine-grained personal access token needs the same repository permissions as
[the App](#give-the-app-your-repositories); leave out **Contents** unless you
sync profiles. To only capture and plan, read is enough, except that GitHub
asks for **Administration** write to show Actions policies, the code quality
setup, the cap on open pull requests, and who can bypass a ruleset. A capture
or plan made without it leaves those out and says so. A classic token needs the
`repo` scope.

On Linux without a Secret Service, use a token or the GitHub CLI.
