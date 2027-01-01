# The GitHub App

Repotted signs in with its own GitHub App, the Repotted App. A GitHub App
reaches only the repositories it is installed on, with only the permissions it
asks for. The guide lists
[the permissions](https://docs.repotted.dev/command-line#permissions) and says
how to sign in on
[the command line](https://docs.repotted.dev/command-line#sign-in).

## Sign-in

`packages/cli/src/auth/device-flow.ts` runs GitHub's device flow: it requests a
code, polls at the interval GitHub asks for, including `slow_down`, and
refreshes tokens. Device-flow tokens refresh without a client secret, so the
published package holds nothing secret.

`packages/cli/src/auth/sign-in.ts` keeps the token in the OS keychain through
`@napi-rs/keyring`, loaded on first use so that commands given `GITHUB_TOKEN`
still run where the native module or a keychain is missing. On Linux the token
goes only to the Secret Service: the library's fallback, the kernel keyring,
forgets the token at reboot and isn't shared between sessions, so Repotted
fails instead and the user turns to `GITHUB_TOKEN` or the GitHub CLI.

A user token expires after eight hours, and each refresh lasts six months.
Repotted refreshes a token that is within five minutes of expiry before using
it, so it can't lapse partway through an apply. A refresh token works once, so
when a refresh fails, Repotted first takes a token that another run refreshed
and stored in the meantime.

`REPOTTED_GITHUB_CLIENT_ID` signs in with another GitHub App, given its client
ID.

## Where the token comes from

`resolveToken` in `auth/sign-in.ts` takes the first token it finds, in the order
[the guide](https://docs.repotted.dev/command-line#use-a-token-instead) lists. The environment
variables come first so CI and scripts can override a sign-in. The GitHub CLI's
token is read with `gh auth token --hostname github.com`, since requests go to
api.github.com. `findExecutableOnPath` finds `gh` in the absolute folders on
`PATH`, and Repotted runs it by its whole path, so the folder a command runs in
makes no difference. Apart from the keychain entry, a token is only ever held
in memory.

`repos` lists the Repotted App's installations, which GitHub only gives to a
token from that App. Any other token lists every repository the account
administers, though the token itself may not be allowed to change them.

## Register the App

The Repotted App is owned by the project's owner. Its client ID and slug are
`repottedGitHubApp.clientId` and `repottedGitHubApp.slug` in
`packages/cli/src/auth/sign-in.ts`. The client ID is public; the device flow
needs no client secret or private key, so the CLI holds none. The gate fails if
`repottedGitHubApp.clientId` is empty.

The [web app](web-app.md) signs in with the App's web flow, whose code
exchange needs a client secret. Only its Worker holds one, as a Worker secret
set once in Cloudflare; Deploy Web never sees it.

Its settings, which a replacement App, registered under Settings, Developer
settings, GitHub Apps, New GitHub App, uses too:

- Name: Repotted App. Its slug, the name as GitHub writes it in URLs, must
  match `repottedGitHubApp.slug`. Homepage: the repository's URL.
- Callback URLs: `https://repotted.dev/api/auth/callback` and
  `https://main.preview.repotted.dev/api/auth/callback`, for the web app and
  its preview.
  Leave **Request user authorization (OAuth) during installation** off, turn
  on **Enable Device Flow**, and leave **Expire user authorization tokens**
  on; the web app can't keep a sign-in without the refresh token that
  expiring tokens bring.
- Client secret: one, for the web app's Worker. To rotate it, generate a new
  one, set it in the three places [Deploy](web-app.md#deploy) names, then
  delete the old one.
- Webhook: clear **Active**.
- Repository permissions: Administration, Actions, Variables, Environments,
  Secrets, Contents, Pages, Custom properties and Issues, read and write; Code scanning alerts, read; and
  Metadata, read, which GitHub requires. No other permissions and no events.
  [Settings coverage](settings-coverage.md#permissions-the-repotted-app-needs)
  says what needs each one. Plans use Secrets only to read names, since GitHub
  never gives out a value, and to delete what a one-time apply names. Only the web
  app sets secrets, when someone
  [enters a value](web-app.md#the-values-of-secrets) in a review.
- Where it can be installed: any account.

Then copy the client ID, not the App ID, into `repottedGitHubApp.clientId`.

The App's permissions can change later in its settings. GitHub asks each
installation's owner to accept added permissions, and until they do, the App
keeps the old ones on that installation. Removed permissions take effect at
once, so older Repotted versions that still need them stop working.
