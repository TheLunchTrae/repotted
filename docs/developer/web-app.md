# The web app

The web app runs at <https://repotted.dev> on a Cloudflare Worker, `repotted`,
in `packages/web`, and a preview of it runs on the same Worker at
<https://main.preview.repotted.dev>. The Worker serves the app's static files
and handles the GitHub App's web sign-in on the same origin, so the sign-in
needs no cross-origin requests and the client secret stays on the server. The
page runs the [engine](#the-engine) itself and calls GitHub's API from the
browser.

## Layout

- `src/worker.ts`: the Worker. It answers only `/api/*`.
- `src/main.tsx`: the page's entry. It makes the session, the engine's GitHub
  client, and the account, and renders the app.
- `src/app/`: the app's state, with no DOM in it, so the tests drive it
  against the in-memory GitHub. Each part, such as `Account` and
  `Repositories`, is a class that keeps its state in
  [signals](https://github.com/preactjs/signals). Its folders group it by
  feature:
  - `account/`: who is signed in, the GitHub App, and `session.ts`, the page's
    access token, refreshed through the Worker, and its calls to GitHub, which
    skip the browser's cache so a read shows changes made elsewhere.
  - `navigation/`: the page's address and the repository it names.
  - `repositories/`: the repository list, its folders, and what is hidden.
  - `preferences/`: the choices kept in this browser, and those kept beside
    the profiles in the config repository.
  - `profiles/`: where the profiles are, the local folder they sync with, the
    default settings for the config repository, and the preview of one of its
    branches.
  - `profile-editor/`: one open profile, its entries and settings, and the
    searches and checks it runs.
  - `apply/`: comparing a repository with a profile, and applying to one
    repository or a batch.
  - `storage/`: keeping the engine's files across visits, and running writes
    one at a time.
- `src/views/`: [Preact](https://preactjs.com/) components that draw that
  state and call its methods. They hold no state of their own beyond what a
  control needs, such as an open menu. `app.tsx` puts the pages together,
  `layout/` holds the header, the action bar, links, and the phone layout,
  `settings/` is the Settings page, and each other folder is named for the
  `src/app/` folder it draws.
- `src/engine/`: what the engine needs to run in the page: its in-memory files
  and POSIX paths, the user's local folder through the File System Access API,
  and its GitHub client for the session. It also holds the opener of the
  page's IndexedDB stores, which the local folder and the kept files share.
- `tests/`: the same folders as `src/app/`, with `engine/` for the engine's
  stand-ins, `support/` for the fake browser, and `layout/` for the layout
  check. `worker.test.ts` tests the Worker.
- `aliases.ts`: the engine's Node modules and what stands in for each in the
  page. `build.ts` and the root `vitest.config.ts` read it.
- `static/`: the HTML, the CSS, the fonts, the tab icon, and `_headers`, the
  headers Cloudflare adds to every static file. `favicon.ico` is `favicon.svg`
  drawn at 16, 32, and 48 pixels, for browsers that don't take an SVG icon.
  `index.html` says what Repotted is without scripts too, and `robots.txt`,
  `sitemap.xml`, and `llms.txt` tell search engines and agents where to look.
- `build.ts`: copies `static/` into `dist/` and bundles the page into
  `dist/app.js`. Wrangler runs it before every deploy and dev session.
- `wrangler.jsonc`: the Worker's config. `assets.run_worker_first` sends only
  `/api/*` to the Worker; Cloudflare serves every other path from `dist/`, and a
  path with no file gets `index.html`, for the app's own routes. The Worker's
  `workers.dev` address and Version URLs are off, and its `previews` block
  holds what the [preview](#deploy) needs. The custom domains are set in the
  dashboard, not here; [Deploy](#deploy) says why.

The Worker and the page run on web platform APIs, so
`packages/web/tsconfig.json` checks them with the DOM library in place of
Node's types; `build.ts` runs under Node and the root config checks it.

## The engine

The page bundles `packages/core` and calls it directly, as the CLI does, so
the rules about what Repotted may write stay in one place. The only Node
modules the engine runs are `node:fs/promises` and `node:path`; everything else it uses,
such as hashing and base64, is on the web platform, which Node has too.
`aliases.ts` maps those two modules, and one of the engine's own, for the page's bundle:

- `node:fs/promises` to `src/engine/files.ts`, a tree of files in memory. It
  has the functions the engine calls, with Node's error codes, and no links
  or permissions. `watchFiles` reports each file written or removed, which is
  how a store keeps what the engine writes.
- `node:path` to `src/engine/path.ts`, POSIX paths under `/`.
- `#unknown-key-handling` to `src/engine/unknown-key-handling.ts`, which has
  [unknown keys](architecture.md#unknown-keys) in a profile skipped rather than
  refused.

So a profile, a staged apply, and a batch are files at absolute paths in the
page too, and the engine's functions take the same arguments there as under
Node. The engine's own tests run on Node's file system;
`tests/engine/engine.test.ts` runs its profile, staged apply, and batch flows on the
in-memory one, through the same aliases, in Vitest's `web` project. A Node module that the engine
imports and `aliases.ts` doesn't map fails the build, which `ts:web:check`
runs.

`src/engine/github.ts` gives the engine a GitHub client that sends each
request with the session's current access token. A browser that isn't signed
in gets a 401, as a refused token does, so one check covers both.

## Sign-in

The web app signs in with the Repotted App's web flow, with PKCE. The
[GitHub App](github-app.md) page covers the App itself.

| Endpoint                  | What it does                                                                                                                                                                                                                                        |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/auth/sign-in`   | Makes a state and a PKCE verifier, keeps both in a 10-minute cookie, and sends the browser to GitHub with the state and the verifier's S256 challenge.                                                                                              |
| `GET /api/auth/callback`  | Checks the state against the cookie, trades the code for tokens with the verifier and the client secret, keeps both tokens in cookies, and sends the browser to `/`. A failure goes to `/?sign-in=…`, with GitHub's error code or a failing status. |
| `POST /api/auth/token`    | Returns the kept access token and its seconds left. When that token has 5 minutes or less left, or the request names it as one GitHub refused, it first trades the refresh token for new tokens and keeps both.                                     |
| `POST /api/auth/sign-out` | Clears both tokens' cookies, and has GitHub revoke the access token.                                                                                                                                                                                |

The page calls GitHub's API directly with the access token; GitHub's API
allows cross-origin requests. Each tab holds the token in memory and asks the
Worker again when it is within 5 minutes of expiry, timed on the browser's own
clock from the seconds left the Worker returned.

GitHub revokes the old access token whenever a refresh token is used, so every
tab has to share one access token: a tab that refreshed for itself would cut
off the others. The Worker keeps the current access token in a cookie and hands
it to every tab while it has more than 5 minutes left, and refreshes only after
that. The page runs every request for a token, and sign-out, under one
[Web Lock](https://developer.mozilla.org/docs/Web/API/Web_Locks_API) across the
site's tabs, so no two refreshes send the same refresh token, which works only
once. When GitHub's API refuses a tab's token anyway, the tab names that token
to the Worker, which hands back a newer one if another tab already got it, or
refreshes otherwise, and the tab tries once more.

The lock goes with a page that is closed or reloaded while it refreshes, and its
refresh token is spent by then. So the page sends the request with `keepalive`,
which lets the browser store the new cookies all the same, and a page whose
refresh token GitHub refused asks once more after a second, when those cookies
have usually arrived. A sign-out in another tab during those seconds can be undone
by those late cookies, since no lock holds it back. Nothing recovers a refresh whose answer is lost on the
network: the user signs in again.

Both token cookies are `HttpOnly`, `Secure`, `SameSite=Strict`, and named with
the `__Host-` prefix, so the page's scripts can't read them and no subdomain or
plain-HTTP page can set them. The refresh token's cookie lasts as long as the
refresh token, six months; the access token's as long as it, eight hours. The
sign-in's cookie is `SameSite=Lax`, since the browser returns from GitHub on a
cross-site navigation, which carries only Lax cookies.

The two `POST` endpoints refuse a request whose `Origin` isn't the site's own,
so another site's page can't fetch a token or sign the user out. The Worker
answers a request it can't use by itself, without asking GitHub: it takes a code,
state, or token only in characters that a bearer token can have, up to 4,096 of
them, and assumes nothing else about GitHub's formats. A request for a token
without either token's cookie is signed out, and one whose body is over 8 KB gets
a 413. Every API
response is `Cache-Control: no-store`. The Worker waits 10 seconds for GitHub's
token endpoint and the page 20 seconds for the Worker. The Worker's timeout
reads as GitHub being out of reach, and the page's as Repotted's sign-in
service not answering.

The Worker sends its requests to GitHub over a TLS socket it opens with the
Workers runtime's `connect()`, not with `fetch`: a Worker on a custom domain gets
Cloudflare's 525 from `fetch` to github.com
([workerd issue 7042](https://github.com/cloudflare/workerd/issues/7042)).
Whether api.github.com, which a sign-out asks, is affected too isn't known, so
both go the same way. `src/request-over-tls.ts` writes one HTTP/1.1 request that
asks for an uncompressed answer and closes the connection, and reads the answer,
whether it has a length, comes in chunks, or runs to the close, into a
`Response`, as `fetch` would. Once Cloudflare fixes `fetch`, it can take the
module's place. An answer that isn't HTTP, or whose headers don't end within
64 KiB, counts as no answer. One whose body breaks off, is malformed, or runs
past 64 KiB reads as an answer that broke off.

The Worker names itself to GitHub with a `User-Agent` header. Neither a
Worker's `fetch` nor its socket adds one, and GitHub may turn away a request
without one.

Every auth request logs a structured line, with its `route`, its `outcome`, and,
when GitHub was asked and failed, `gitHubStatus`, `gitHubOAuthError` and `gitHubAnswer`: what GitHub sent, in a few words such as
`status 200, bad_refresh_token` or `status 403, text/html, not JSON`. Failures
log as warnings. No line holds a token, code, verifier, cookie or the client
secret; GitHub's error code is kept only when it is a plain code, and its
media type only when it is a plain type. A failed renewal's 502 and a refused
renewal's 401 carry `gitHubAnswer` too, and the sign-in page shows the 502's;
a refused renewal reads as signed out. A failed sign-in's redirect to
`/?sign-in=failed` carries only GitHub's error code as `github-error`, or else
a status that isn't a success as `github-status`. The address is anyone's to
write, so the page shows only the error codes GitHub documents for a sign-in
and a three-digit status.

A status of 520 to 526 or 530 comes from Cloudflare, not GitHub: Cloudflare
couldn't connect to GitHub. The logs and the page say so. Only `fetch` goes
through Cloudflare's proxy, so the socket never gets these; they stay for when
the Worker goes back to `fetch`.

`observability` in `wrangler.jsonc` keeps Workers Logs and traces on, for
production and Previews alike: `wrangler deploy` turns observability off when
its config leaves it out, even when the dashboard turned it on. The lines
show in the Worker's logs in the dashboard. `redact_query_string` leaves query
strings out of logs and traces, since the callback's holds the sign-in code.

A refused refresh leaves the cookies alone, since clearing them could replace
newer tokens that another tab stored meanwhile.

Sign-out ends the sign-in in this browser. The Worker clears both cookies and
answers at once. After that, for a cookie that held an unexpired access token, it
asks GitHub to revoke it with `DELETE /applications/{client_id}/token`, which
revokes that one token. Other browsers have tokens of their own and stay signed
in. The similar `DELETE /applications/{client_id}/grant` would sign the user out
everywhere, so the Worker never calls it. Revoking is best effort: a failure is
only logged, as a second line for the request, and the token then lasts until it
expires, eight hours at most. GitHub's docs don't say what becomes of the refresh
token that came with a revoked access token. The browser no longer has it either
way, and the authorization stays on the user's GitHub account until they revoke
it there.

Another open tab of the same browser holds the same access token, so GitHub
refuses its next request. The Worker has no cookie left to renew it with and
answers 401, and the tab goes to the sign-in page as for any refused sign-in. An
apply queue running there stops the same way, and keeps what is left for the next
sign-in.

## The app

`App` draws the sign-in page until `Account` reads who is signed in, and the
shell with its pages after. A 401 from GitHub anywhere in the app, except to
the GraphQL query of a sync, means the sign-in no longer works, so the part that met it calls
`Account.gitHubRefusedSignIn`, and the app returns to the sign-in page with
why, and with word of any change to the repository list that wasn't saved.

The look follows the approved mock-ups: `static/app.css` holds their colors,
with a light and a dark value where the two differ, which the system's
setting picks, and the
Atkinson Hyperlegible fonts are served from `static/fonts/`. All text is in
sentence case: only the first word and proper names are capitalized.

Each kind of text has one look, from the `--text-*` sizes in `app.css` and
three weights: 400, 500, and 700.

| Kind of text                                      | Look                                                          |
| ------------------------------------------------- | ------------------------------------------------------------- |
| Page title (`h1`)                                 | `--text-title`, 700                                           |
| Heading of a section, dialog, or panel (`h2`)     | `--text-heading`, 700                                         |
| Heading inside a section (`h3`), folder, or owner | `--text-body`, 700                                            |
| Name of a setting, change, or choice (`strong`)   | `--text-body`, 700                                            |
| Name that opens its row (`.row-name`)             | `--text-body`, 500, with no underline                         |
| Button, tab, or page in the header                | `--text-body`, 500; `--text-detail` where small               |
| Label of a field or a set of choices              | `--text-body`, 500                                            |
| Body text                                         | `--text-body`, 400                                            |
| Details, notes, and problems (`.small`)           | `--text-detail`, 400                                          |
| Label over a group in a list or menu              | `--text-detail`, 500, muted                                   |
| Pills, tags, and counts in a badge                | `--text-mark`, 500                                            |
| Link on its own (`.link`)                         | `--link`, 500, underlined only under the pointer              |
| Link among other words (`.link .link-in-text`)    | `--link`, the weight of the words around it, with a thin line |

- A link among other words keeps its line because its color is too close to the
  text's to tell the two apart, which
  [WCAG 1.4.1](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html)
  asks for.
- `.mono` is for what GitHub or a file holds letter for letter: names of
  repositories, branches, and files, paths, setting keys, patterns, and code.
  It has one weight, 400, so repository names in a list are lighter than other
  names there. The names of everything else, such as a profile, folder,
  ruleset, or topic, are in the sans font, and in `strong` inside a sentence. A
  sentence passed around as a plain string, such as a toast or a dialog's
  heading, is in one font throughout.
- The Repotted name, the sign-in page's title, symbols drawn as text, and
  fields on a touch screen, which need 16px, have sizes of their own.

Help is a line that always shows when missing it could lead to a wrong choice,
or when it is about something that can't be undone. What only some people need,
such as a term of GitHub's, goes in a `Tooltip` (`views/layout/tooltip.tsx`),
which a setting takes from `explained` in `setting-fields.ts`. It opens by a
press, a tap, or the keyboard as well as under a mouse. A `title` attribute
opens only under a mouse, so help doesn't go in one.

Choices that belong to the browser, such as where profiles are kept, are in
`localStorage` through `Preferences`, under keys that start with `repotted:`.
They are not kept per account.

Choices that follow the user, such as the owners and repositories the list
hides and the user's folders, go through `SharedPreferences`
(`src/app/preferences/shared-preferences.ts`), which has the same `read` and `write`, and
`update`, which saves a change to a value, such as adding a name to a list,
rather than the value. `save` makes the same change and returns whether it
was persisted in the current destination, so a dependent action can wait
for a successful save. With `commitAfter`, the change shows at once and its
commit waits, to take what else is changed until then. `savesToGitHub` names the changes the config
repository doesn't have yet and why the last try failed, for the header's card
(`views/repositories/list-saves-status.tsx`) to show, with `trySavingAgain`
and `discardUnsaved` behind its buttons. `saveInCommit` makes a change that has to land in the
same commit as something else: it hands that commit the preferences file and
what it should hold. While profiles are kept in a config repository, it
keeps them in `.repotted-preferences.json` beside the profiles and commits
each change there through the contents API; otherwise it passes them to the
browser's `Preferences`. The file is a JSON object keyed by preference key,
such as `hidden-repositories`, `hidden-repository-owners`,
`shown-archived-repositories`,
`repository-folders`, `repository-profiles`, `filler-secrets` and `profile-folders`, with keys in order so a commit changes only the values
that did. It is a hidden file, so a profile sync and the profile list leave
it alone. Another list setting that should follow the user takes its own key
in the same file, and changes it through `update`, as folders do. A choice
that changes often and matters to one browser, such as which folders are
closed (`closed-repository-folders`), the list's sort order
(`repository-sort-order`) and its filters (`repository-filters`), goes
straight to the browser's `Preferences` instead, so it never makes a commit.
The file may be edited by hand, so each entry of a list or record is read by
itself, and one that can't be read hides no other. Every save puts such an
entry back as it was (`src/app/preferences/unreadable-entries.ts`). A save that
would replace one, such as an assignment for the repository whose entry can't be
read, or a value that is no list where one belongs, fails and says which
to correct. So does every save while the whole file can't be read. The contents
API sends no content for a file over 1 MB, so `readRepositoryFile` then reads
its blob. A new shared key adds how its entries are read there.
An archived repository is hidden without being in `hidden-repositories`:
`Repositories.isHidden` works that out from the list, so reading the list
commits nothing and puts no repository's name in a config repository that may
be public. A folder, an assignment, own settings, or a name in
`shown-archived-repositories` lists it, and `hidden-repositories` wins over
all of them. A change that takes away the folder or assignment that kept one
listed goes through `withoutHidingArchived`, which adds it to
`shown-archived-repositories`, except a deleted profile's, which leaves an
archived repository with nothing else hidden.
Each commit's message comes from comparing the file as read with the file about
to be written, in `src/app/preferences/preference-changes.ts`, which owns the
shared keys and how their values are read, except `repository-profiles`, which
`src/app/repositories/saved-assignments.ts` owns, `filler-secrets`, which
`src/app/repositories/filler-secrets.ts` owns, and `profile-folders`,
which `src/app/profiles/profile-folders.ts` owns.
`src/app/preferences/assignment-changes.ts` words changes to repositories' and
folders' profiles. A new shared key adds its wording to
`preference-changes.ts`; a change with none is named as
`Update preference: <label or key>`. Each of those keys is removed when its
choice is back at the default, so a browser that never changed it keeps
nothing. Sorting and filtering live in
`src/app/repositories/sort-and-filters.ts`; `Repositories` applies them to its
folders, owner groups and count. Nothing moves between the browser and the file
when the profiles move.

`Router` holds the page's address, and `Link` changes it without loading the
page again. The Worker's asset config answers every path with `index.html`,
so an address works when opened directly.

The header's and menu's page links pass `opensPage`, and `Router` tells its
`onTopOfPage` listeners, so the signed-in shell closes the open profile and
repository: what a page last had open is state in `Profiles` and
`Repositories`, not in the address, so it would come back otherwise. A page
whose work leaving would lose registers a question with `useLeaveQuestion`,
which calls `Router.holdWhileLeaving`. `Router.go` then holds the address
in `leaving` until `leave` or `stay`. `leave` asks again when the question is by
then another one, as when an apply ended behind it. `popstate` can't be cancelled, so each
entry the router pushes holds its place in the history, and a back or forward
away from held work is undone with `history.go` while it asks.
`LeaveQuestionDialog` draws the question. Closing the tab still asks through
the browser's own `beforeunload` prompt. A page's own finishing navigation,
such as after Create, passes `withoutAsking`.

The header stays at the top of a scrolled page, in the app and in the docs,
through the `sticky-header` class. `--header-height` in `app.css` is its height.
Whatever else sticks to the top or fills the height of the window leaves room
for it by that, and `scroll-padding` keeps a control or a heading that is
scrolled to from ending up under it. The header's menus don't scroll with the
page, so each scrolls on its own where the window is shorter than it.

Dialogs put their answers at the end, the main one last. A **Cancel** or
**Close** is a plain button that closes the dialog, not a submit button, so
Enter in a field still submits the main answer, unless the dialog opens with
the keyboard on **Cancel** (`startsOn`), where only the button itself submits.

User-triggered completions use `Notifications` in `src/app/notifications.ts`.
The signed-in shell owns its lifetime, so navigation preserves confirmations
and sign-out disposes pending timers and ignores late completions. A batch
apply saves each repository's applied-profile record without a confirmation,
then confirms a successful batch once.
`views/layout/notifications.tsx` draws them and pauses their countdowns while
one is hovered or holds the keyboard's focus, a dialog obscures them, or the tab
is hidden. A plain confirmation replaces the one before it.

`Notifications.offerUndo` shows a confirmation with **Undo** that no other
replaces. It returns the function that withdraws it, so an effect on the state
that Undo needs, such as `Repositories.justHidden` or
`ProfileEditor.batchDone`, offers it and withdraws it as that state comes and
goes. `takesFocus` moves the focus to **Undo** where the pressed control
goes away, and `focusAfterwards` names what takes the focus once the
confirmation closes with it. `isOnlyWayBack` turns the countdown off, for work
that nothing else can bring back.
Toasts share the window's bottom corner with `ReturnToTop`
(`views/layout/return-to-top.tsx`), which shows once a page is scrolled by half
a window. `Toasts` keeps the corner over a save bar. On a phone, `--corner-room`
makes the page longer while either shows, so its last controls scroll clear.

A confirmation of something just done is a toast. A notice stays on the page
when it reports a problem, asks for a choice, or holds a step still to do.

Empty states offer a next action and search resets return focus to the field
without changing other filters. `Profiles.hasList` tells an empty list from one
not read yet, and `Profiles.listed` turns true after the first sync, since the
list an earlier visit left can miss what was added elsewhere. Both reset when
the source changes.

Pending page and lookup reads use `views/layout/loading.tsx`. Initial lists
show decorative skeleton rows and one accessible status. A failed initial read
keeps its error instead of drawing an empty state. Refreshes retain existing data. Batch progress uses completed
repository counts from the apply state. Reduced motion stops spinner rotation.

`LoadingLine` shows one of the playful lines that
`views/layout/loading-lines.ts` holds for a spot, drawn once per load. A screen
reader hears the spot's plain `spokenStatus` instead. Text that carries a name,
a count, or a warning stays plain, and so does text on or beside a control.

`views/layout/pending-button.tsx` owns pending button presentation. Pending
buttons stay focusable, so focus isn't lost, but suppress activation.
`usePendingAction` locks one control during a shared profile operation, and
starts the work straight from the user gesture, which the browser's folder
prompts need.

`views/layout/form-dialog.tsx` is the shell for a dialog with one submit
button beside **Cancel**. While `pending`, neither Escape nor **Cancel** closes
it, so it can show why its work failed.

`views/layout/side-panel.tsx` draws the panel beside a list, for one repository
or for what is selected, with the button that closes it. The panel shows what
the page holds, so closing lets go of the opened repository or clears the
selection, and `focusRowOfClosedPanel` puts the focus back on its row. On a
phone the panel isn't beside the list and has no such button.

`views/layout/sync-button.tsx` is the header's one control for reading again. It
runs `Profiles.refresh` and `Repositories.refresh`, and draws its own pending
state by turning its icon. Pages have no sync button of their own, except the
branch preview, whose **Refresh** reads the branch. `sync-problems.tsx` shows
what a press ran into on a page with no notice for it.

A button or menu item that is off looks the same whether it uses `disabled` or
`aria-disabled`, which a pending button uses to stay focusable. `static/app.css`
gives it the `--disabled` and `--disabled-bg` colors in place of its variant's,
and hover rules leave it out. A `<summary>` can't be disabled, and a disabled
`<fieldset>` doesn't reach one, so a menu that is off is drawn as a disabled button.

## Profiles

`Profiles` (`src/app/profiles/profiles.ts`) holds where the profiles are kept, how the
last sync went, and the list the Profiles page draws. Profiles are files in the
engine's in-memory files, in one of three folders:

- `/profiles/browser`, for profiles kept in this browser only.
- `/profiles/folder`, the working copy of a folder on the user's computer,
  which `syncLocalFolder` keeps in line with the folder through the File
  System Access API. Only Chromium browsers have that API, so elsewhere
  Settings offers no folder. `src/engine/local-folders.ts` holds the API's
  calls and keeps the folder's handle in an IndexedDB database of its own;
  the browser asks the user again on each visit before the page may use it.
- `/profiles/github/<owner>/<name>/@<folder>`, a working copy of a folder in
  a config repository, with the engine's sync record in it. `syncFolder`
  brings it and the repository in line through GitHub's API, as it does a
  folder on disk for the CLI, so first syncs follow
  [the CLI's rules](https://docs.repotted.dev/command-line#sync-profiles-with-github).

Changes to the folder take turns in one queue (`#folderTurns`), so nothing
reads it while it is being changed. Syncs run one at a time in a second queue
(`#syncs`), which is joined before a turn and never from inside one. Changes of
where profiles are kept hold both to the end, their syncs included, as do
deletions and moves when the profiles aren't on GitHub.
Imports, new profiles and saves (`Profiles.write`) take only a turn: they are
written and listed here, and a sync behind them (`#syncBehind`) takes them to
GitHub. A save therefore no longer lands on the file as GitHub has it. The sync
joins the two instead (`joinProfileChanges` in the engine, which `syncFolder`
uses when it is given `joinsChanges`, as the CLI doesn't), and reports a
conflict when both sides changed the same setting or entry, or the two make no
valid file together. The version then chosen settles only what clashes, and is
taken whole when the rest doesn't fit with it. A label that one side
renames with `renamed_from` clashes with what the other side did to the label of
the old name, and with another new name for it, so the chosen side's labels are
kept for those and the file still fits. A rename that loses leaves the label of
the old name as the chosen side has it. A repository's own settings made on both
sides are joined as well, since they are about the same repository. That sync
gives `syncFolder` an `inTurn`
hook, so it takes a turn only to read the folder and to write what it pulled,
never while it waits for GitHub, and a change made meanwhile goes with the
next sync. Nothing about a save is queued as such: what GitHub lacks is
the difference between the working copy and its sync record
(`profilesChangedSinceSync`), both of which the browser keeps, so a reload
carries on by syncing. `Profiles.savesToGitHub` holds that difference, the
last failure and the conflicts, and the header's card
(`views/apply/queue-status.tsx`, with `views/profiles/saves-status.tsx`)
draws them beside the apply queue.

Work that has to land on GitHub before the files change here, such as deleting an
assigned profile, can't go this way. When the view passes `onMade` to a
deletion, a move or a change of folders and a config repository keeps the
profiles, `Profiles` first checks it and answers
what refuses it, for the dialog to show. Otherwise it starts the change in
`backgroundChanges` (`background-changes.ts`) and answers at once. The change
joins `#syncs`, syncs, and takes a turn for the checks and the commit alone, so
a save made meanwhile waits for no more than that commit. Its files can't be
edited until it ends (`changeTo`), and an editor of a profile that references
them takes their new places over (`ProfileEditor.followMovedFiles`). A view that
holds paths of its own, as the list in an open dialog, follows
`Profiles.relocations` through `useRelocations`. A change
that fails stays listed with why, and trying it again plans it anew. One that
throws `ChangedSinceAsked` can't be tried again, since the user agreed to
something else: a profile to delete that a sync changed after the list was last
read, or that was assigned elsewhere, or a profile at whose path there may now be
another. The list
is in memory only, so the page asks before it is closed while one is under way.
`BackgroundWork` (`background-work.ts`) keeps such a list, and
`views/profiles/background-work-status.tsx` draws it in the header's card.

The page shows such a change before it is made. Nothing is written for that:
`Profiles.listings` and the saved folders stay as the profiles folder has them,
and `BackgroundChanges.shownPlaces` lays each change under way over them, in the
order they are made in, with its `effectOn`. That plans the change anew over
what is under it each time (`profile-places.ts`), so what a sync brings in is
placed too, and it also names the files that `changeTo` locks. One that fails
leaves the list of those under way, which takes it off the page. While one is
being written, the changes are laid over `placesBefore` instead, so the page
never shows it half made or made twice. The tree, `foldersIn` and `orderIn` read
these places, and a new request is checked and planned against them, since it is
made after the others. The turn that makes a change checks and plans it against
the real ones, and refuses a change of a folder that still has a profile which
an earlier change was to take out of it. In the places shown, a listing's
`folder` is ahead of its `file`, which is still the path to read.

A capture reads GitHub with the engine's `captureProfile` before it takes its
turn, so a slow read holds nothing up. The new-profile form starts it with
`Profiles.capture`, which keeps it in `captures`, a list of the same kind, for
any source, and several can read at once. Of the capture's warnings, the new
profile's page shows only the `refused` ones, which someone can act on:
`uncaptured-settings.ts` names each by its label in `setting-fields.ts` and
groups them by `remedy`, behind a count. A read that covers several settings
is named by the ones that depend on none of the others, leaving out those the
profile's owner type can't hold. What a profile of its owner type
can't hold, what the repository doesn't offer, and a value a profile can't
parse go unmentioned there.

`AssignedProfiles` (`src/app/repositories/assigned-profiles.ts`) tells
`Profiles` which repositories and folders use a profile, takes it off
them when it is deleted, and points them and the saved
folders at its new path when it moves. In a config repository, core's
`commitProfileChanges` puts the files and the changed
`.repotted-preferences.json` in one commit through the git data API, since the
contents API writes one file a commit.

A profile folder is a real subfolder of the profiles folder, and a reference
is a path from the profile's own folder. A library's folders are those in
`definitions/<kind>`, which `libraryFolder` names and `shownFolder` leaves out
of what the page shows. Neither the listing nor Git has an empty folder, so
the shared preference `profile-folders`, a list of `{ path, order?, position? }`, keeps each
folder made in the app, each one that a move or a delete emptied, and the order
chosen for one with `Profiles.reorder`. A `position`, from
`Profiles.reorderFolders`, is a folder's place among those with the same
parent. It is on the folder itself, as in `repository-folders`, so it follows a
rename and goes with a delete; folders without one come last, by name. So
putting folders in order saves each of them, and each stays when it is empty.
`Profiles.foldersIn` joins it with the folders that have files, for a library
or for profiles. `Profiles.createFolder`, `Profiles.move`,
`Profiles.renameFolder` and `Profiles.deleteFolder` make one plan of file
moves each, and in the same turn rewrite the references in every listed
profile whose path to a definition changes, with core's
`withRewrittenReferences`. A move is made whole or not at all: in a config
repository its commit comes before any file changes here, and elsewhere a
write that fails takes back the writes before it. `views/profiles/folders.tsx`
draws the folders and their dialogs for every one of these pages. Their rows
and those of the repositories drag through `useFolderedDrag`
(`views/layout/foldered-drag.tsx`), which finds the innermost `data-folder`
under the pointer and asks `Profiles` or `Repositories` what a drop there does.
A drop calls the same `move` and `reorder` as the panel and the dialog.
`useRowDrag` (`views/layout/row-drag.ts`) is under this, the folders' own order
and `OrderedList`. A mouse drags a whole row with the browser's drag and drop.
On a touch screen `DragGrip`, the dots at its start, drags it with pointer
events instead (`views/layout/grip-drag.ts`), which also scrolls near the edges
and shows the name by the finger, so the rest of the row keeps its scrolling,
tap and long press. Both ask the same `placeAt` where a drop goes. Where whole
rows drag, a link in one needs `draggable={false}`, or a drag that starts on it
takes its address instead. The batch selection, `Profiles.batch`, which folders
are closed, and the ruleset type that the Rulesets page shows,
`Profiles.rulesetTypeShown`, are kept for the visit only, never in shared
preferences, so opening a folder, selecting a profile or filtering rulesets
commits nothing. A ruleset's type comes from its listing's `ruleset_target`,
which core reads even from a file with a problem. A variable's listing has its
name and value in `variable` in the same way, so the library and the links to
it show the value without opening files.

A config repository is marked so a new browser can find it
(`src/app/profiles/config-marker.ts`): the `repotted-config` topic, set through
the topics API alongside the repository's other topics, and a hidden
`.repotted.json` at the repository's root, `{ "folder": "<path>" }`, committed
through the contents API like `.repotted-preferences.json`. `Profiles` moves
the mark after each change of where profiles are kept that succeeds, taking the
topic off the repository it left, and says in `markProblem` why when GitHub
refuses. The marker's commit moves the default branch on, so the working copy
syncs once more after it. `ConfigDiscovery`
(`src/app/profiles/config-discovery.ts`) runs once a visit, when the repository
list first loads, since each listed repository carries its `topics`: in a
browser that has never chosen (`Profiles.chosen`), it uses a single marked
repository straight away when the signed-in user owns it, its marker names a
folder, and the browser holds no profiles. Otherwise it offers the marked
repositories through `views/profiles/found-config.tsx`, above every page, and
names the owner of each one that another account or an organization owns.

`ConfigCreation` (`src/app/profiles/config-creation.ts`) creates a repository
with `POST /user/repos` and then has `Profiles.connect` move the profiles into
it. GitHub's docs give Administration write, which the Repotted App has, as
enough for that endpoint, and say that an App gets access to every repository
it creates. Creating can't be undone, so what would hold the move back
(`Profiles.whyHeldBack`) is asked first, and a repository that is created but not
connected stays in `created` for the next try. GitHub refuses a name the account
already has, so trying again with the same name after a lost answer creates
nothing. The form's values are kept in it too, so a look at another page
meanwhile changes nothing, and signing out waits while it works.

`ProfileEditor` (`src/app/profile-editor/profile-editor.ts`) is the open profile's settings
and its unsaved changes. `setting-fields.ts` lists the settings it offers,
tab by tab, with what each depends on; a test sets every one through the
engine, so a setting the engine doesn't take fails there. A change is
previewed with the engine's `previewProfileChanges` and saved with `editProfile`,
which writes only the settings that changed and keeps the file's comments.
Rulesets, environments, variables, secret names, and labels are written whole. `entry-forms.ts` has
the functions that change one thing in an entry and leave the rest of it as
the file has it, and `entry-edits.ts` holds each change with the saved entry
it was made on, so a save never writes an entry over one that has since
changed elsewhere. `views/profile-editor/entries.tsx` only draws them.
`entry-list.tsx` beside it has the parts that every list shares.

`views/profile-editor/variables.tsx` draws the variables: the value field and
**It isn't a secret** for one of a profile, and the list inside an
environment's form, which holds typed variables and links to shared ones. The
rules without a view are in `app/profile-editor/variables.ts`. `EntryEdits`
decides whether a value that looks like a secret holds the save back
(`secretCheckOf`): never one that the entry has saved already, and otherwise
until `sayWhetherSecret` says it isn't one. The answers go by value, last as long as
the editor, and are never stored. For a file that is being added,
`EditorStore.fileBeingAdded` makes the values in it count as new, and
names those the editor has no field for, such as the ones in definitions an
import carries, which `ProfileSettings` asks about above the tabs. In a
one-time apply from a file, a value the installation can't write isn't asked
about. `ProfileRepair` asks the same about YAML that is corrected by hand. A new
variable's form and a capture check the same in `Profiles.create`, where the
answer holds only for the value it names: a capture that was refused keeps that
value as `valueLikeSecret`, for the form that **Change** opens.

`secrets` is one of the entry lists too, so drafts, batch selection, Undo and
problems work as for any other. An entry is only a name, so
`views/profile-editor/secret-names.tsx` draws the list without forms, for a
profile and inside an environment's form. `readTypedSecretNames` in
`app/profile-editor/secret-names.ts` reads what is typed or pasted.
`ProfileEditor` keeps that text for each field, in memory alone, so it is there
when the field shows again. `addTypedSecretNames` puts it on its list: a save, a
preview, and Reset with Undo do so first, and so does whatever takes the field
off the screen, such as another tab, a search or **Back to environments**. Text
that can't be added stays, and holds a save back. What looks like a secret's
value is never kept: it is taken out of the field as it is refused, and a pasted
one never gets there. A problem doesn't repeat it, and says which of several
names it is about by its place. So does the list (`placeInsteadOfName`) for one
written into the file by hand. A name is checked with core's `holdsSecretInName`, which finds a token
in any case and with any text around it; a variable's value is checked with the
stricter `looksLikeSecret`.
The own settings page gives `SecretNamesNotice` the note on who can see the
names, since it is the one editor that knows which repository they are for.

`views/profiles/definitions.tsx` gives Actions policies, rulesets,
environments, and variables separate routes. It reuses `NewProfileForm` fixed to a kind
and the existing profile editor, preserving capture, duplicate, owner
handling, and drafts. `Profiles.definitions` derives library
lists from the same listings; the profile tree filters them out without
removing definitions from apply pickers. Those leave out variables, which are
assigned instead.

An export is the saved file, and for a profile, each definition it
references carried under a top-level `bundled` key, keyed by the reference
as the profile writes it (`exportProfile` in
`packages/core/src/profiles/profile-export.ts`). No saved profile has that
key: `readProfileImport` takes it out and checks each carried definition
against its reference, and `withBundledInside` writes them into the profile
so it resolves as it did with the references. A file can also set
`keep_bundled` to the choice its import dialog starts on, which
`readProfileImport` takes out as `keepBundled`; an export doesn't add it.
Import also reads a ruleset in GitHub's export format, without GitHub's own
fields.

`app/profiles/profile-import.ts` stages an import under `/imports`, outside
every profiles folder, so nothing is listed or synced before Save. The
staged files keep the profiles folder's layout, so references between them
resolve as they will once saved, and references to files already there are
rewritten from the staging folder and back. `Profiles.importing` holds the
import and an ordinary `ProfileEditor` on the staged file, which saves only
there. `Profiles.chooseImport` stages in a turn of the profiles' queue, so a
sync can't change the libraries while the definitions are placed, and
refuses a name another definition has. `Profiles.saveImport` then writes the import and its new definitions
in the profiles' queue, never over a file, and removes what it wrote when a
write fails. The editor's `canSaveNewFile` lets Save add the file without a
change first.

An import into a one-time apply skips the staging folder, since nothing is
saved. `oneTimeSettings` reads the file as `withBundledInside` writes it,
drops its drafts, which no staged apply holds, and refuses references it
doesn't carry, since a staged apply under `/apply` has no profiles folder to
resolve them from. `Apply.startFromImport` and `BatchApply.startFromImport`
pass the settings to `createStagedApply` as the apply's first edits, so the
staged apply's own validation checks them, and close the apply again when it
refuses them.

`SharedDefinition` adds a reference picker to each related profile editor
tab. `EditorStore.sharedDefinitions` says which tabs get one: all of them for a
profile, **Variables** for a repository's own settings, and for one apply's
edits a picker that copies a variable's value, since a staged apply holds no
references of its own. An environment's variables use the same
`SharedDefinitionPicker` wherever the environment is edited. `ProfileEditor` keeps the choice to save a new Actions policy, ruleset, environment, or
variable as a reusable definition with its other unsaved changes, and the
profile store's `saveReusable` capability keeps that choice out of standalone
definition and staged apply editors. `save-reusable-definitions.ts` writes the
definitions and the profile that references them in one write turn, or none of
them.

`readProfileForEditing` opens syntactically valid YAML even when the
configuration cannot resolve. It retains known invalid values with
path-based problems and source files, and omits unknown keys. The editor
shows field and area errors before a change is made. Unique entry names
keep their row identities; unnamed or duplicate entries use their original
list positions. Unknown keys enable a cleanup-only save without marking the
profile as an unsaved user edit. The save preview lists those keys.
Referenced files stay untouched. Syntax-repair saves use the same cleanup.
Corrections edit the original document before validating
the result. Planning still uses `resolveProfile`, which requires a valid
configuration.

If the YAML syntax is invalid, `ProfileRepair` in `profile-editor/` keeps its
original text and editable YAML. It validates syntax through
`readProfileForEditing` with replacement text at the file's real path.
Configuration errors remain available in the forms after a syntax repair. It validates again in the profiles' write
queue after syncing, then compares the file with the original text before
replacing it. A mismatch refuses the save and keeps the corrections. Dirty
repairs keep their original version through refreshes, even if the saved file
becomes valid. The editor cache keeps corrections across navigation; a
successful save returns to the settings unless newer text remains unsaved.
Pending setting and entry edits survive a failed read and a repair too.
Staged applies use their own store and do not offer whole-file repair.

A value is checked by the engine's own rules, so the editor refuses what a
profile file would, in the same words: `settingValueProblems` and
`entryValueProblems` in core check one setting by its path, or one entry,
against the profile's schema. `parse` checks typed text first for its kind,
such as a whole number, then by `settingValueProblems`. An entry's problem
names the field of its form it is in (`EntryField`), so the form shows it
under that box. `ProfileEditor.problemsBlockingSave` lists everything that
holds Save back, in tab order: typed text that can't be a value, a setting
GitHub hides included; an entry that can't be saved to apply; typed secret
names that can't be added; and the engine's refusal of the changes together.
`views/profile-editor/save-problems.tsx`
draws it as the save bar's count and list, and `resetEverythingBlockingSave`
resets each setting and unsaved entry in it. A saved draft entry offers
navigation but no reset until it has an unsaved change. Ordinary tab
navigation clears a previous destination, so returning to a tab does not
reopen a form the user closed.

`comparison.ts` compares a repository with a profile: the engine's
`createPlan` over the resolved profile, shown as rows by section, with
`lockChanges` marking what the account's access can't change. The rows of
secrets come from `Plan.secrets`, those of environments too. A missing one is
among the rows that match, marked `secret: 'missing'`: it is counted apart and
shows even while the rows with no difference are folded away. So is one that
holds the [filler value](#the-filler-value), marked `secret: 'filler'`.

A new entry or Pages site is one row, so it counts as one difference and is left
out whole. The row's `fields` list what it holds, which `newEntryFields`
(`new-entry-fields.ts`) reads from the change's own fields, defaults that the
engine writes included. What is unset or empty stays out, unless its absence
leaves the entry without effect, as for a ruleset with no rules. The branch
preview lists an entry that a branch adds the same way, from the profile.
`reviewOfPlan` adds a note for a new ruleset that isn't active or has bypass
actors.

`review-search.ts` searches a review, or each one of a batch, for the page to
show in place of the whole. It never touches the plan or what is left out. An
answer that nothing matching is being changed has to be true, so a row is
found by more than it shows: a setting by all that the profile editor's search
finds it by, a rule or an entry's field by its name in the editor
(`entry-names.ts`, which the editor's forms use too), and an entry that is
created or unchanged, or a Pages site, by everything the profile sets in it. For
that, `reviewOfPlan` keeps the profiles' settings (`desired`) and what needs
no change (`matching`) beside the differences, and each review note keeps what
the plan `skipped`, which is found in the note. When an entry changes only in
part, a match in the rest of it shows as **No change**. A plan knows only the
name of an entry it removes, and the page says that when nothing matching
changes.

`CollapsibleSection` (`views/apply/collapsible-section.tsx`) draws each section
of a comparison, a review, and a batch, with a heading that collapses it. The
page keeps which are collapsed in `useCollapsedSections`, for as long as it is
open and nowhere else, so leaving a change out doesn't open them again. What
puts another review in its place, such as **Review again** or an apply that
found the repository changed, calls `startAfresh`, so what is new in it
is in view. Only a group of secrets that are all set starts collapsed, or a batch's
**Secrets** when the review found each set everywhere: `startsOpen` stays as the
review made it, so **Keep it as it is** doesn't close the section around its
button. A heading counts rows as differences, since the page's total counts
changes and one change can take several rows.
A batch's **All repositories** counts the settings and entries it lists, each
of which can be several differences in several repositories.
What shouldn't go unseen in a collapsed section, such as a removal, is counted
in its heading too.

`branch-preview.ts` previews a branch of the config repository. The engine's
`readBranchChanges` (`packages/core/src/profiles/branch-changes.ts`) asks GitHub's
compare API what the branch changes since it left the default branch, then
reads only the blobs of the profiles it adds or changes. The preview copies
the working copy, in a turn of the profiles' queue so no sync changes it
mid-read, into `/preview/<n>/before` and `/preview/<n>/after`, lays the
branch's files over the second, and resolves every profile on both sides, so
a profile that changes only through a definition it references shows too. A
profile whose chain leaves its side's folder doesn't load, so a branch can't point one at
the browser's other profiles. The before side is the working copy, not the
default branch, so the preview lists the profiles whose blob ids differ from
the sync record, which it would show as undone by the branch. Its rows reuse
the comparison's names for settings and values. `keepFiles` keeps nothing under
`/preview`, and the preview deletes its folder when it closes. A read costs
one request for the repository, one for the branch, one comparison, and one
for each changed profile. More than eight changed profiles come through
`readBlobs`, as a sync's do: GraphQL queries of up to 100 files each, with a
request of its own for any file a query didn't give exactly. When the default
branch has moved on since the last sync, one more comparison
(`profilesDifferBetweenCommits`) tells whether any profile changed there, so a
commit of other files alone doesn't make the profiles here older. When that
comparison fails, the preview shows without the note, since the branch itself
was read. When the branch changes `.repotted-preferences.json`, the preview reads
that file at the merge base and on the branch, and names what differs with
`changedPreferenceNames` (`src/app/preferences/changed-preferences.ts`). It
does so too when GitHub's list of changed files is cut off, since the file may be
missing from it. When either version can't be read, the note names nothing.

`apply.ts` applies a profile through the engine's staged apply, in temporary
files under `/apply/<id>/apply.yaml`. Its first step is the profile editor
over that file, followed by the review. An `EditorStore` gives
`ProfileEditor` the engine functions that read, preview, and write a profile
or a staged apply. It reviews with `planStagedApply` and writes through the
apply queue.

An apply of no profile to one repository opens on what the repository has
(`startsFromGitHub`). `captureEverything` reads it into `existing.yaml` beside
`apply.yaml`, and the editor is over that file, which its edits are never saved
to: they stay in the editor, which **Back to edits** gives back as it was. Every
review reads the repository again first, also the one that follows an apply which
found the repository changed or stopped partway. A setting that changed on GitHub
since is shown as it is by then, and an edit that GitHub has by then is none. An
edit holds its entry whole, so `entryOverNewer` makes it on the entry there is by
then, which keeps what changed there. Where both changed the same part, the edit
waits for **Keep mine** or a reset. Then `oneTimeEdits` writes `apply.yaml` with
the edits alone. When an edit is about something that could be read before and
can't be now, the review fails instead of taking it for deleted. What couldn't be
read at the start is named, and can't be changed.

The edits and their review count alike: a change is a setting, a field of an
entry, an entry added or deleted, or a secret that is deleted or gets a value.
`countOneTimeChanges` counts the edits without a plan, and a test makes every
kind of edit and compares it with the rows of the review.

A secret there is shown by name and stays as it is. To replace one is a mark in
the editor (`secretsToReplace`), which has the review ask for the value, so no
value is ever in a file. The apply waits until each has its value, or is left as
it is. After an apply that stopped among its secrets, only those that
`SecretsNotSetError` names are asked for again. Batches, and applies of a profile
or an imported file, still hold only what they change, over `apply.yaml`.

Before one repository gets any apply, the question names everything it deletes
(`deletionsOf`), and what goes with an environment.

Where the store names the owner type of the repositories a file applies to
(`ownerTypeOfRepositories`), the editor leaves out the settings, choices and
ruleset parts that owner lacks, as it does for a profile's own
[owner type](architecture.md#owner-types). An apply and a repository's own
settings take it from the repository list (`Repositories.ownerTypeOf`). A batch
has one only when all of its repositories do, so a batch of both kinds offers
everything and marks the settings that only organizations have. What a profile or an
imported file already sets stays on the page even when the owner lacks it,
since the apply includes it.

`apply-queue.ts` makes every write to a repository's setup, for the apply
page and the batch page alike. An entry is one repository's reviewed plan,
kept as a file under `/queue` so it outlasts the tab, and the engine plans
the repository again before it writes, so an entry is safe to run twice.
Queuing the setup a repository should end up with, not the requests, is what
lets a cut-off apply carry on: a request may or may not have landed when the
tab closed, and planning again finds out. Once an entry is written, its file
is replaced by one that holds only what it records, marked `written` and
without the plan, so nothing can write it again: not a reload, and not an
older version of the app, which can't read such a file and removes it. That
file goes once the record is saved. When saving fails, it stays until the
change is saved or discarded, or another apply of the repository is written.
The next visit never holds or shows it: it saves the record
(`#recordWrittenEarlier`), and only over what was saved of the repository's
profiles when the apply was written (`savedStateOf`, which leaves out changes
still to be saved), so it can't replace a newer record. A file that an
older version left with its plan is an apply cut off while it wrote, and is
carried on as one. The header's card
(`views/apply/queue-status.tsx`) shows the queue on every page. Its count
leaves out entries with nothing to write, unless no entry has anything, and
so does the confirmation of applies no page waits for. When the app
opens with entries left, it carries on by itself if the oldest was queued
within 60 minutes, and otherwise waits for **Continue with N changes**, so
that changes someone asked for long ago aren't written the moment they come
back. The queue needs no lock of its own, since one tab at a time keeps the
files.

Pending applies belong to their pages, in the client's in-memory filesystem.
Leaving discards their files and edits; a write already under way finishes. Each start has its own folder, so
cleanup and late work from an apply left behind cannot remove or replace a
later one. A late file creation is cleaned up when its work settles. Drafts
belong to profiles and never form an apply state.

`built-in-profile.ts` holds the default settings for a config repository that
a personal account owns, as profile YAML, and writes them outside the profiles
folder, to `/built-in`. The user's changes to them are the repository's own
settings, so nothing else is saved: the own settings page puts the built-in file
under its layers when it shows the config repository, and an apply of the
built-in file puts the own settings over it, as any apply does.
`assignedProfilesAround` puts it under the repository's profiles too, so the
apply leaves out what they set. `Apply` marks such an apply `builtIn`, so its
edits can't be saved to the file, and `assignmentSource` looks past the file, so
applying records the own settings when the repository uses no profiles.

`default-repository-settings.ts` checks the repository by planning the same
staged apply, so Settings counts the changes the review shows. Which of its
secrets hold filler is worked out as the row is drawn, since the records can
arrive after the check. Settings checks again when `versionsTextOf` the repository changes.
`rulesets-that-block-syncs.ts` finds the rulesets that would refuse a sync's
commits, by everything that applies to the repository.

`batch-apply.ts` reviews several repositories through the engine's batch in
`/apply/<id>/batch`. Each member starts from the selected profile or its
effective folder and own layers, and the batch has the same page-scoped
lifetime as a single apply. The engine limits concurrent planning as it
does for every batch. While it applies, `progress` counts the repositories
the button named, the ones with a change or a secret to write. Those already in line are
queued too, to be checked and recorded. They and those GitHub would refuse
show in the results without counting. When none has anything to write, it counts those
already in line. A batch that is left while it applies moves on when something in it
didn't finish, as a single apply does, so the queue says what failed. It doesn't
wait for the last repository to say so: `letGoOfProblems` gives the header's card
each problem as it comes. Whoever comes back to the page finds it empty once the
batch ends, with a line that points to the card (`leftProblemsToQueue`) while the
card has a problem of a repository whose apply failed in that batch.

Repository folders keep optional `profiles` and `applyProfilesOnMove` fields
alongside their membership in `repository-folders`. Omitted fields mean no
layers and no review on move. `RepositoryProfiles.profilesOf` combines a
repository's folder layers with its own, keeping the first occurrence of a
path. `ownProfilesOf` supplies the editable repository list, so inherited
layers are never copied into it. Folders are flat and inherit all their layers;
there is no per-layer opt-out.

Shared variables assigned to a repository or folder are paths in these same
lists, so records, versions, status, moves, deletes and applies treat them as
any other layer. `app/repositories/assigned-variables.ts` splits a list into
its two parts and joins them again: `joinedParts` puts the variables after the
profiles, except that one keeps its place among the profiles it was saved
between, by which profiles they are. `setProfiles`, `setVariables` and
`setFolderProfiles` each change one part of the list as it is when it is
saved, and `FolderSettings` shows what is saved now for each part that wasn't
edited. An apply that adds a profile puts it last all the same, since
it applied over everything. `RepositoryProfiles.isVariable` goes by a listing's kind, and
by the place of a file that is gone or can't be read; the folders and the
commit messages are given it.
`nounsOf` gives the words for a list, as profiles, variables, or both.
`variablesOf` gives the panel the value that wins for each variable, from what
`check` read of each file, and `VariablesOnGitHub` reads GitHub's only when
asked. `add-variables.ts` adds variables to a place in one save and words what
it did.

`secretsOf` gives the panel the names of the secrets a repository and each of its
environments needs, from the same read. Names from every layer add up, while a
later layer's environment replaces an earlier one with its names, as the merge
does. `views/repositories/repository-secrets.tsx` draws them.

A repository's own settings are the last of its layers. `RepositoryProfiles`
finds them in the profile listings by the repository each file names, which
it checks against the file's place, never
in the shared preferences, so `profilesOf`, status, versions, records, and
the assignment snapshot cover them with no saved list to fall out of step. A
file with a problem counts for the repository its place names too, so the
status is **Missing** and nothing applies without it.
`withOwnSettings` in `assignment-review.ts` puts them after a profile picked
for a single or batch apply, and the record of an added profile carries their
versions. `Profiles` keeps their editors with the profiles' own, over an
`EditorStore` that reads the layers under them at each read.
`views/repositories/own-settings.tsx` is their page.

`views/repositories/folder-profiles.tsx` draws both the header tags with their
quick picker and the folder's dialog. The picker adds a profile to the
current saved list immediately, before its variables; the dialog keeps edits local until saved.
Header tags collapse to a count when they don't fit. The names and the count
both stay measurable while hidden, so the names can come back, and the header
reserves the smaller of their widths, so a side panel can't clip the badge.
Phone headers keep one row with the tags on the right and selection in the
folder menu.
The header picker only saves the folder. `FolderSettings` in
`app/repositories/folder-settings.ts` owns the dialog's draft and pending
save. **Save** opens no review, and leaves a commit to
`SharedPreferences`, whose failure the header's card shows; it waits only for
this browser's storage. **Save and apply** waits for persistence, then
`Repositories.reviewFolderProfiles` reviews every stored member, independent
of the list's visibility.

`Repositories.moveToFolder` calls its review callback only for repositories
newly entering a known folder with the setting on and layers assigned.
Preference reads, **Save**, header profile additions, renames, deletions, moves out, and moves to
the same folder never call it. Both move and explicit folder reviews use
`reviewAssignedProfiles` in `profile-reviews.ts` to open a single review
or one batch using each member's effective layers. A single review
starts atomically in `Apply.startReview`, so late work cannot advance a
newer apply from its edits. No review starts while the list of profiles is
still being read; a shell notice names the moved repositories and asks for a
manual review after that. The move remains saved
when planning fails or the review closes. Changes read from another browser
update inherited layers and status through the shared preferences without
opening a review.

The repository list's changed-profiles notice, in
`views/repositories/repository-profiles.tsx`, opens its review through the
same `reviewAssignedProfiles`. Which repositories it counts comes from
`changedInView` in `profile-reviews.ts`, which keeps those
`Repositories.repositoriesBeforeSearch` shows and names them by their full
names, since assignments keep them in lowercase.

Repository assignments keep optional `authoritative` and
`appliedAuthoritative` section lists beside `profiles` and `applied` in
shared preferences. Omitted lists mean partial management. Ownership belongs
to the repository, never the folder, and covers the entire resolved effective
profile combination. Changing the own profile list preserves ownership unless
the dialog explicitly saves another choice. An assignment with ownership and
no profiles remains meaningful: its owned sections have an empty desired set.

The app offers the engine's ownable sections except autolinks, which it has no
editor for; the CLI still owns them. `app/repositories/saved-assignments.ts`
lists the offered sections and drops any other saved section when it reads
the preferences, so such a section goes back to partial
management instead of making every assignment unreadable.

`app/repositories/assignment-review.ts` owns the `ProfileAssignments` interface
consumed by both apply flows and implemented by `RepositoryProfiles`. It
recognizes an apply of the assigned profile order or an offer to add one
profile, checks whether exclusions, one-off edits, refused reads, or differing
ownership prevent recording, and verifies the source versions before returning
an applied baseline. Batch review classifies the source before resolving it for
baseline recording, so a profile outside the assignment needs no extra read,
unless it is the batch's one profile, which it may add to that repository's
list. A source of that kind lost after planning is not added, and the apply
refuses it.
Single and batch apply keep their own page state and
write orchestration; neither imports the other's implementation to interpret
an assignment.

Both flows apply what a repository gets from all of its profiles, never from
the applied one alone. `assignedProfilesAround` gives the repository's whole
list, without profiles that were deleted, when the applied profile is in it,
and the engine leaves out what a later one overrides. `comparison.ts` turns
each into a greyed row. A one-time apply of a profile outside the list, or one
that adds it, has nothing after it and applies whole.

`ApplyAfterSave` (`src/app/repositories/apply-after-save.ts`) compares what
each repository gets before and after a save in the profile editor, and
offers the review through the same `reviewProfiles` as the repository list's
notice. It reads every repository, not only those in view, so
`recordNothingToApply` keeps a hidden one's status right too, and asks only
about those in view. The question names repositories once and is not kept:
repositories own their profiles, so a profile's page has no list of them. When
the names of secrets are all that is new, `onlyNamesSecrets` changes its words,
since an apply has nothing to write for a name. A name that is gone gives nothing
to apply.

A save that changes only a shared variable's value (`changedValueOf` in
`variable-reach.ts`) opens a `VariableUpdate` (`src/app/apply/variable-update.ts`)
instead. `reachOf` works out from the files each repository uses where the
variable gives the value that wins, and where something else does. The
repositories in view and the hidden ones come from `Repositories.onceListed`,
so a save made before the first list arrives waits for it.
`VariableUpdate` makes one staged apply for each repository, which holds only
one-off edits with the variable in those places, and plans them as a batch:
the plans tell GitHub's values, what lacks a permission, and which environments
would have to be made first. The staged applies end there. Each repository with
a place selected goes to the apply queue with the changes for those places and
the edits that give them, and no page waits for it, so the queue plans it again
from those edits, and says how it ends.

Before it reads, `VariableUpdate` waits until the queue has nothing more to
write to those repositories, so a value saved twice in a row is compared with
the one GitHub ends up with. An update carries its variable and places
(`VariableUpdateScope`), and the queue lets it replace only a held or failed
update of the same variable in no other places. Any other held or failed apply
of the repository would be refused as out of date after the update, so
`inTheWayOf` makes that repository's rows unselectable instead. An update of
another variable, or an apply that needs a new review anyway, stays beside it.

A row starts selected when GitHub has the value from before the save, or when
the file that gives the variable there was last applied with GitHub's value in
it. Nothing else the repository has yet to apply counts.

A one-off edit doesn't count as applying the profiles, so a finished update
records through `recordNothingToApply`, as the queue's `compared` record, which
leaves ownership alone. It is given only when each place of the repository has
the new value afterwards. It holds the versions of the repository's profiles as
they were at the save (`versions`), and the same with an earlier value of the
variable (`appliedBefore`): the one before the save, or one GitHub has, which
covers a value corrected after **Not now**. When the write ends, `versions` is
saved only if one of `appliedBefore` is what was last applied. So an update
recorded in the meantime counts, and anything else still to be applied keeps the
repository as changed.

`Apply` uses saved ownership when its source list matches the assignment;
an explicit ownership argument overrides it for that apply. The editor offers
the choice only where profiles apply, since it makes them the whole list for a
section, which a one-time apply's edits never are. For the same reason the
editor of one-off edits (`changesOneApply`) speaks of what is changed, where a
profile's speaks of what is managed and saved: its edits go with the apply, and
**Review changes** saves them to it, so it has no **Save**. `BatchApply`
writes each assignment's ownership to its own staged file before planning.
Both carry a snapshot of effective profile order and ownership through the
review and check it after engine revalidation, before writes begin. A changed
assignment refuses the old review. Single review-again rebuilds from the
current assignment; a batch asks for a fresh review. Successful recording
compares the staged ownership with the saved choice, so a one-time override
never advances the assignment baseline. A no-change single apply also
revalidates through the queue before recording. The queue makes that check
and the record for both flows, from what each entry carries, so they still
happen for an entry that is finished after a reload.

A review reads source versions before live planning and checks them against
the versions it would record afterward. A changed source refuses the review,
so its plan and assignment baseline cannot describe different source states.
A successful full apply records the versions and ownership reviewed without
changing the repository's own layers. Batch reviews carry those versions beside each
plan, and record them only for successful or in-line members, without
exclusions, one-off edits, or refused reads. An entirely in-line batch offers
**Mark as applied**, which rechecks each repository through the batch engine
and records versions without writing repository settings.
Its change summary groups exclusion keys into readable
labels using the comparison's setting fields, and retains each affected
repository once per key. That summary includes repositories with locked
changes, marked as needing access; the heading and confirmation list only
the ready repositories with changes and no locks.

`action-pattern-checks.ts` and `action-search.ts` check and search for allowed
action patterns with the engine's `checkActionPatterns` and `findActions`. No
pattern check starts for a profile that is closed, an import that is cancelled,
or own settings that others replaced, even while they load. A closed profile's
check starts when it opens again.

The editor opens on the file's own [draft](architecture.md#drafts) and saves
two ways: **Save** makes every row apply and takes out the draft, and
**Save as draft** keeps as a draft each row that differs from what applies. Each
row has what applies, the draft, and the change over them, and one function
for settings and one for entries turn how a row ends into the engine's
edits for each kind of save, so a preview, a save, and a save as a draft
agree on what a row means.

`keepFiles` (`src/app/storage/kept-files.ts`) keeps files under `/profiles` and
`/queue` across visits: it loads what IndexedDB holds into memory before the
app draws, then writes each change there in order, by the file's path. So a
working copy, with saves that haven't reached GitHub, and the apply queue are
there on the next visit. The engine's temporary files, pending applies and
batches, and branch previews are not kept or restored. In a browser that gives
the site no storage, the files last for the visit, and Settings says so.

What is kept must be the files as they were at one moment, or a later sync
can take a profile the browser lost for one the user deleted. So one tab
keeps the files at a time, under a Web Lock that it holds until it closes,
and a second tab shows a page that says so. And the first change that can't
be kept, such as when storage is full, is the last one tried: a notice says
that changes last until the tab closes. Since a change reaches IndexedDB
after it is made in memory, the page asks the browser to hold the tab open
(`beforeunload`) while any write is pending. The page registers that in
`main.tsx` rather than in a view, so it holds after the view that made the
change is gone. A save doesn't wait for its write: the prompt covers a
closed tab either way, and a crash loses a pending write whether or not the
save has reported back.

The profiles belong to the browser, not to the signed-in account, as a
folder on disk does for the CLI.

### The values of secrets

A review asks for a value of each secret the profiles list, and the promise is
that **a typed value is never saved**: not in a kept file, a staged apply, a
plan, a commit, a log, an error, a toast, an address or JSON.
`tests/apply/secret-leaks.test.ts` types one and looks for it, plain and
encoded, in all of those, through a success, refusals, lost answers, a sign-out and
a reload, and for a batch too. Extend it with any new path a value takes.

- `secret-values.ts` holds what is typed, by secret and place, in a private
  field behind a function, so JSON, a string, a structured clone, and the
  dependencies of a computed signal show nothing. One holder has a value at a
  time: `Apply.secretValues` or `BatchApply.secrets` while the review is open,
  then the queue, which `takeFrom` moves it to. A page that reviews again after
  a failure gets it back (`giveBackSecretValues`). `hasValueFor` changes only
  when a place gets its first value or loses it, so what depends on it alone,
  such as a batch of a hundred repositories, isn't drawn again on every key.
- `secret-groups.ts` makes the review's groups from `Plan.secrets`, and
  `views/apply/secret-fields.tsx` draws them. The field
  (`views/apply/secret-field.tsx`), which a batch uses too, is a `<textarea>`, since a
  password field drops line breaks, masked with `-webkit-text-security`.
  `autocomplete="off"` asks the browser not to remember or restore its text.
- `batch-secrets.ts` makes a batch's rows from the same groups, one for each
  name and place, and keeps which repositories get a value and whether it is one
  for all or one for each. A value for all has no `repository` in its place, and
  a separate one names it, so both ways keep what is typed in them. A selection
  that nobody made follows what GitHub lacks. Once a value is typed for the row,
  the next review keeps every repository in it as it showed, selected or not,
  except one that couldn't be selected, which was nobody's choice, and one that
  was to get filler, which is selected only while it lacks the secret.
  `handOver` gives the queue a holder for each repository, each with its own
  copy of a value for all, and drops the page's. `takeBack`
  puts back what wasn't written, and leaves only those repositories selected.
  Nothing is read from GitHub for the rows beyond the plans.
- What is typed for an environment that is left out stays until it is put back
  (`listedOrLeftOut`), on both pages. It isn't on the review then, so nothing
  counts or writes it. The question before an apply says how many values that
  apply doesn't use, since they go when it finishes.
- `queued-secrets.ts` sets them, once the queue has written the entry's changes
  and started its record. An entry with secrets has a second file,
  `<id>.secrets.json`, with their names and places, and whether each was set,
  and when, as the review saw it. It stands apart from the entry's own file,
  since that one changes hands between the plan and the record while the
  secrets are written. An older version of the app can't read it as an apply,
  and removes it.

For each secret, the queue reads the place's key, and then its list once more,
last, so that little time is left for someone to set it unseen. One that isn't
as the review saw it is left alone until the person tries again, unless an
earlier write got no answer, since the change may then be that write. It then
seals the value, keeps `mayBeWritten` in the file, and sends it.
That mark is how a later visit knows that a write was cut off, and says neither
that the secret is set nor that it isn't. A secret that fails keeps its value
and doesn't stop the others, except after a rate limit. The changes are written
by then, so an entry whose secrets fail ends with a `SecretsNotSetError`, not an
`ApplyError`. The page of a single apply reviews what is left, and a batch says
it in its results and keeps the value for **Review again**. Until a review of
that repository is shown, or the page is left, the queue keeps the names, out of
the card, in case the sign-in or the tab ends first. A batch review that couldn't
compare the repository doesn't count (`shownBy`). A page that was left while it applied moves
on, so the values and the problem stay with the queue. A
secret that is set also leaves the repository's earlier applies, where another
try would write the older value over it.

Names without their entry read as an apply whose changes are written, so the
names are removed before the entry wherever both go, and with an entry that
can't be read.

A value goes when it is written, when its entry is dismissed, and when an entry
is out of date with no page to review it again. Another apply of the repository
replaces an entry whose changes aren't written, with its values. Of one whose
changes are written, it takes only the secrets that its own plan lists, with a
value or not: the review showed those again, and the others keep their values
and their place in the card.
`forgetSecretValues` drops them all when the sign-in ends, however it does. The
signed-in shell calls it as it goes, before it closes the apply's pages, which
drop as shown what the queue still keeps for them. A later visit finds
the names without values, and the header's card asks for them again. The page
asks before it closes while any value is held.

#### The filler value

`fillerValue` in `secret-values.ts` stands in for a value that is still to
come. It takes a typed value's place in `SecretValues`, so the two exclude each
other, and it goes the same way to GitHub. It is no secret, so what guards
typed values leaves it out: `holdsTyped` decides whether leaving asks first.
Only a missing secret can get it (`getsFiller`). The queue looks again before
it writes, and leaves alone one that has a value by then, without another try.

The secrets file marks such a secret with `filler`, which holds no value, so a
later visit writes it: with the entry, or by itself when the changes are
written, unless an hour has passed or the sign-in ended, when it waits for
**Try again**. An older version of the app drops the mark, and asks for a value.
The version before this one, opened over a queue file left behind, also drops a
record of filler that wasn't saved yet, so that secret shows as set.
A write cut off before GitHub's time of it was read can't be told from someone
else's, so the visit says so and writes nothing.

GitHub never says what a secret holds. So the queue reads the secret's
`updated_at` back after the write, and `filler-secrets.ts` records it by
repository, environment and name under the shared key `filler-secrets`. A secret
holds filler while its `updated_at` is the recorded one, which `fillers.holds`
answers for the reviews as they are made, so that a record that a sync brings
selects nothing by itself, and for a comparison and the default settings' row
each time they are drawn. The repository's panel
reads nothing from GitHub, so it doesn't say. The times are to the second, so a
real value that the app writes drops the record by itself, rather than by its
time. Someone else who sets the same secret in the moment between the last look
and the write, or between the write and reading its time, isn't noticed.

An apply drops a record when its plan found the secret set at a later time
(`forgetThoseSetSince`), since a review alone commits nothing. A secret that the
plan found missing keeps its record: the filler may have been written since the
review, and a record never shows for a secret that is gone or was set again.
For the same reason, the records of a deleted environment or repository stay.

An apply with filler commits its records once its own secrets have been tried
(`commitAfter`), so what it applied and what it filled go in one commit. It
waits for no other apply, though records that wait together still share a
commit. Until that is saved, the secrets file keeps the record in
`fillersToRecord`, for the next visit.

#### Sealing a value

GitHub takes a value only as libsodium's sealed box, which no browser has.
`sealed-box.ts` makes one from Noble's X25519, BLAKE2b and XSalsa20-Poly1305
(`@noble/curves`, `@noble/hashes`, `@noble/ciphers`). `libsodium-wrappers` is
many times the size, and its fast form needs the
[Content Security Policy](#headers) loosened for WebAssembly. The test holds an
answer that libsodium made. It is part of `app.js`, of which it is about 18 KB
of 400 KB compressed. Loaded only when a value is written, it could fail to load
once the changes are on GitHub, and a browser may remember a failed `import()`
until the page is reloaded, which would lose the values.

## Headers

`static/_headers` sets a Content Security Policy on every static file: scripts,
styles, fonts, and requests come only from the site, plus requests to
`api.github.com` and images from `avatars.githubusercontent.com`. The page
loads no third-party script, and nothing may frame it. It also sends no
referrer, and tells browsers to use only HTTPS for repotted.dev for two years.
The previews also ask search engines to leave them out.

## Run it locally

Wrangler serves the Worker and the assets together at
`http://localhost:8787`, rebuilding on changes. Sign-in needs a GitHub App that
lists `http://localhost:8787/api/auth/callback` as a callback URL, and a client
secret for it in `packages/web/.dev.vars`, which git ignores. For an App other
than the Repotted App, its client ID goes there too, in place of the one in
`wrangler.jsonc`:

```sh
REPOTTED_APP_CLIENT_SECRET=...
REPOTTED_APP_CLIENT_ID=Iv23...
```

```sh
mise run ts:install
cd packages/web
pnpm run dev
```

Browsers keep `Secure` cookies on `localhost`, though some, such as Safari,
don't, and sign-in there fails.

`mise run ts:web:check` builds the site and runs `wrangler deploy --dry-run`,
which bundles the Worker and reads the assets as a deploy does and uploads
nothing. The gate runs it, and Vitest runs `packages/web/tests`.

## Deploy

The Deploy Web workflow, `.github/workflows/deploy-web.yml`, deploys `main`: the
app, and [the docs site](docs-site.md) beside it. Like the
[release workflow](releasing.md), only the owner starts it, with **Run
workflow** on `main`; no push or other event does, so a merge never changes the
sites by itself. Each site has a job of its own, which runs its check,
`ts:web:check` or `ts:docs:check`, from the locked downloads, then deploys its
Worker. One that fails doesn't stop the other.

Its **Publish** input picks where both go, as Publish picks a test build or a
release in the release workflow:

| Publish          | Command                            | The app                             | The docs                                 |
| ---------------- | ---------------------------------- | ----------------------------------- | ---------------------------------------- |
| Off, the default | `wrangler preview --name <branch>` | <https://main.preview.repotted.dev> | <https://main.docs-preview.repotted.dev> |
| On               | `wrangler deploy`                  | <https://repotted.dev>              | <https://docs.repotted.dev>              |

A preview deploys a Preview named for the run's branch, one of Cloudflare's
[Worker Previews](https://developers.cloudflare.com/workers/previews/), under
each site's own Worker. Deploy Web runs only on main, so today that is the
`main` Preview. Previews of other branches would need the branch rule loosened
in the workflow and the environments, a branch name that is a valid DNS label,
and each of the app's Preview callback URLs added to the Repotted App.

The production sites keep serving their own versions, and each preview replaces
the last one at the same address, which the run's summary and its environment
links give. A Preview keeps its earlier deployments, each at its own address,
such as `<deployment id>-main.preview.repotted.dev`, until it reaches
Cloudflare's limit of 100 and drops the oldest.

The app's Previews take their address from the custom domain
`preview.repotted.dev`, attached to its Worker for Previews only, as
`<preview name>.preview.repotted.dev`. The docs' do the same under
`docs-preview.repotted.dev`. Cloudflare adds a wildcard DNS record and
certificate for each, such as `*.preview.repotted.dev`; the first certificate
can take a while to issue. The previews are public, as the sites are, unless
Cloudflare Access is put in front of them.

The client ID is public, so it is a variable in `wrangler.jsonc`, the same ID
as `repottedGitHubApp.clientId` in `packages/cli/src/auth/sign-in.ts`; a CLI
test fails when they differ. Previews take none of the production variables, so
it is set again in the `previews` block. The client secret is set once as the
Worker secret `REPOTTED_APP_CLIENT_SECRET`, in the dashboard or with
`wrangler secret put`, and once for Previews, as below. Wrangler never deletes
a Worker's secrets: every deploy keeps the ones the version before it had, and
every preview deployment the ones the Preview had, so the workflow never
handles the secret.

A change to the Previews Base reaches only Previews created after it, so
rotating the secret sets it in three places: production, the Previews Base, and
the `main` Preview, with
`wrangler preview secret put REPOTTED_APP_CLIENT_SECRET --name main`.

The sign-in's cookies are named with `__Host-`, so the browser keeps them for
the one host that set them: a sign-in on the preview never reaches
repotted.dev, or the other way round. Production and the preview each keep their
own sign-in and browser storage.

The workflow takes its values from two places. `CLOUDFLARE_ACCOUNT_ID`, the
Cloudflare account that holds the Workers and the `repotted.dev` zone, is a
variable of the repository, since both jobs need it. `CLOUDFLARE_API_TOKEN` is a
secret of each job's environment, `deploy-web` and `deploy-docs`, which allow
only `main`, and each token works only on its own Worker.

A token needs one permission, from Cloudflare's
[Workers roles](https://developers.cloudflare.com/workers/authorization/workers/):
Workers, Editor, scoped to the `repotted` Worker in `deploy-web` and to
`repotted-docs` in `deploy-docs`. That covers deploying the Worker and its
Previews with their assets and variables, and setting the Worker's `workers.dev`
address and Version URLs. Editor can't create a Worker, so each is created once
in the dashboard, before the first deploy replaces it.

The custom domains need zone permissions that a token scoped to Workers can't
have, so they are attached once in the dashboard rather than in
`wrangler.jsonc`. Wrangler changes a Worker's custom domains only for those its
config lists; with none listed, a deploy leaves the dashboard's domains as they
are. Had the config listed them, every deploy would set them again, and in CI
would replace any other DNS record on the names without asking.

A custom domain sends every path on its host to the Worker, and the asset
config answers the app's own paths with `index.html`, so the app needs no
Cloudflare Route. A Route such as `*.repotted.dev/` matches `/`, with no query
string, on every subdomain of the zone, the preview's hosts included. A Route
takes precedence over a custom domain on the same host and always runs the
production version, so the preview's `/`, where sign-in returns, would get
production's page. Add no Route, and delete any that exists.

The Worker keeps nothing on the server between requests, so it needs no KV,
R2, or D1, and the token no permission for them.

Before the first deploy:

1. Add `repotted.dev` to the Cloudflare account and point its nameservers at
   Cloudflare, so the zone is active.
2. Create the `repotted` and `repotted-docs` Workers in the dashboard. In each
   one's **Settings**, under **Domains & Routes**, add its custom domains, and no
   Route:

   | Worker          | Enabled for production | Enabled for Preview         |
   | --------------- | ---------------------- | --------------------------- |
   | `repotted`      | `repotted.dev`         | `preview.repotted.dev`      |
   | `repotted-docs` | `docs.repotted.dev`    | `docs-preview.repotted.dev` |

   Cloudflare's free certificates may not cover a Preview one level deeper, such
   as under `preview.docs.repotted.dev`.

3. Create the two API tokens above.
4. Set up the Repotted App as [Register the App](github-app.md#register-the-app)
   lists, and generate a client secret.
5. In the `repotted` Worker's **Settings**, add the client secret as the secret
   `REPOTTED_APP_CLIENT_SECRET` under both **Production** and **Previews
   Base**, before the first preview.
6. Create the `deploy-web` and `deploy-docs` environments, each limited to
   `main` and with its own token, and the repository variable
   `CLOUDFLARE_ACCOUNT_ID`.
