# The web app

The Repotted web app runs at <https://repotted.dev>. It needs nothing
installed: it runs in your browser and talks to GitHub from there.

The web app signs in, lists your repositories, and makes, captures, edits,
and deletes profiles. It compares a repository with a profile and applies
the changes you review, to one repository or several. The
[command line](cli.md) does the same from a terminal or a script.

Use Repotted in one tab at a time. A second tab says that Repotted is open
in another one, so that two tabs can't save over each other's profiles;
close the first and click **Reload**.

Successful saves, moves, connections, and explicit refreshes show a brief
confirmation. One for a change that is
[still on its way to GitHub](#saves-to-github) says so. It closes after five
seconds, or when you click **Dismiss**. One for a hidden repository, or one
that says where Repotted found your profiles, stays for 15 seconds. One that
can bring back unsaved changes to a profile stays until you act on it. Later
confirmations show beside one with **Undo** instead of taking its place.
Hovering a confirmation, or reaching its buttons with the keyboard, pauses the
countdown.

Errors, sync conflicts, capture omissions, and apply results stay with the
action that produced them. Batch actions show one confirmation for the whole
action. A successful batch apply confirms once every repository in the batch
and its profile records have finished, with the number of repositories applied
to. While some are left in the batch, its page says how each one ended instead.

The links to the app's pages, at the top or in the menu, open each page at
its top: **Profiles** opens the list rather than the profile you last had
open, and **Repositories** opens with no repository open. That includes the
link to the page you're on. Leaving a page asks first, with **Stay** and
**Leave**, when leaving would lose work: an apply or a batch with one-off
edits, or a new profile with something entered. The browser's back and forward
buttons ask too. Queued applies and captures never ask, since they carry on
wherever you go.

When a search finds no matches, **Clear search** restores results and returns
the keyboard to the search field. Repository filters remain as chosen;
**Clear filters** changes those separately. Empty profile lists offer
**New profile**, and hidden repository lists offer their relevant show action.

While a page or lookup reads from GitHub, a spinner names the work under way.
An initial repository or profile list uses placeholder rows until the read
finishes. Refreshing keeps the current results visible. A batch apply shows
how many repositories have finished.

Buttons that wait for work keep their label and show a spinner beside it.
They keep their width and keyboard focus while waiting, block another
submission, and become available again when their other requirements allow
it.

## Sync and refresh

The button beside your account, at the top of every page, brings in what
changed elsewhere. It says **Sync** when your profiles are kept in a GitHub
repository or a folder on this computer, and **Refresh** when they're kept in
this browser. Where the header has little room, such as on a phone, it is an
icon alone. One press does all of this:

- Syncs your profiles, rulesets, environments, and Actions policies with where
  they're kept, both ways: changes made elsewhere come in, and saved changes
  that haven't been synced go out. Changes you haven't saved stay in the
  editor, unless the profile was deleted elsewhere, which closes it and drops
  them. Nothing is applied to a repository.
- Reads the list of repositories again, with your folders and hidden
  repositories. A change to those that couldn't be saved earlier is saved too.

The icon turns while a sync or a read of the list is under way, including one
a save started. After a press, the button waits 15 seconds before it can be
used again, and counts down while it waits, so that pressing it repeatedly
doesn't use up your GitHub requests. When GitHub answers with its rate limit,
the button waits until GitHub says the next request can go through, or a
minute when GitHub doesn't say. A folder on this computer can still be synced
meanwhile.

If something fails, or a profile changed in both places, a notice says so on
the page you're on.

## Drag a list into order

Drag a row of a list you can reorder, such as the profiles of a repository or
a folder. A line shows where it will go, and a long list scrolls as you near
its edge. **↑** and **↓** do the same from the keyboard.

- **On a computer**: drag the row itself. Press Escape before you
  let go to leave the order as it was.
- **On a phone or tablet**: drag the row by the dots at its start. Its name
  goes along above your finger. To leave the order as it was, bring the row
  back to its place before you let go. Anywhere else on a row, your finger
  scrolls and taps as usual.

Everything below that drags works both ways.

### Drag repositories

On the **Repositories** page, once you have a folder, drag a repository by its
row, or by the dots at its start:

- **Into a folder**: drop it anywhere on the folder, open or closed. A frame
  shows which folder takes it. The drop does what **Move** does, opening the
  same review when the folder applies its profiles to what is moved there.
- **Into order**: drop it between two others in its own folder, where the
  line shows. The order is saved as you let go, as **Save order** does in
  the **Reorder** dialog.

Drag one of the repositories you selected and all of them go, including any
that a search or filter leaves out. If all of them are in the folder already,
they are put together where you drop them; otherwise the drop moves in those
that aren't.

You can put a folder in order while **Sort** is **Name, A to Z**, since any
other sort covers the order. Repositories outside every folder have no order
of their own to change. To take a repository out of its folder, pick
**No folder** in its panel.

### Drag profiles and reusable definitions

The **Profiles**, **Actions policies**, **Rulesets**, **Environments** and
**Variables** pages drag the same way, by a row or its dots, once the page has
a folder:

- **Into a folder**: drop it on the folder, open or closed. With folders
  inside others, the innermost one under the pointer takes it, as the frame
  shows. The drop does what **Move** does, so whatever uses the profile keeps
  working, and the folder opens.
- **Out of a folder**: drop it under **Not in a folder**, which shows at the
  end of the list while you drag.
- **Into order**: drop it between two others in its own folder, where the
  line shows. The order is saved as you let go.

Selected ones go together here too. While a search or the type shown on the
**Rulesets** page leaves some out, what you drop goes right beside the row you
drop it next to, and those left out keep their order. If a drop can't be made,
such as one of a profile that doesn't load, a message says why. A row marked
**Moving…** can be dragged again once GitHub has the move, and no row drags
while your profiles are being synced after you open or refresh the page.

What is outside every folder always shows by name.

### Drag folders

On all of these pages, drag a folder by its heading, or by the dots
before it, to put it between two others. A line shows where it will go, and
the order is saved as you let go. A folder inside another is put in order
among those beside it. A drop never puts one folder in another.

From the keyboard, choose **Reorder folders** in the **Edit** menu of any of
them, move each with **↑** and **↓**, and click
**Save order**. **Sort A to Z** there lists them by name again. A folder made
later goes to the end. The folders keep their order whatever the repositories
in the list are sorted by, and the places where you pick a folder list them in
the same order. It is kept with the folders, so it is there in your other
browsers when your profiles are kept on GitHub.

## On a phone

In a window 760 pixels wide or less, such as a phone's, the app lays itself
out for the narrow screen:

- The header is one row: **Repotted**, the
  [sync button](#sync-and-refresh), then your avatar with a menu icon.
  That menu holds **Repositories**, **Profiles**, **Actions policies**,
  **Rulesets**, **Environments**, **Variables**, and **Settings**, then your
  account, **Add repositories** and **Sign out**.
- A repository's details open as a screen of their own; **Repositories**, at
  its top, or the browser's back returns to the list.
- With repositories selected, their panel follows the list rather than
  sitting beside it.
- With profiles selected, their panel follows the list rather than sitting
  beside it.
- A page's bar of actions, as when applying changes or editing a profile,
  keeps its main action in view and puts the rest under **More**.

## Sign in

Click **Sign in with GitHub** and approve the Repotted App on GitHub. The
sign-in lasts in that browser until you sign out, and each browser signs in
on its own. If GitHub stops accepting the sign-in while the app is open, the
app returns to this page and says so. If the sign-in can't be checked, the
page says what failed, such as Repotted's sign-in service, GitHub's rate
limit, or GitHub itself, and **Try again** checks again. If the sign-in
itself fails, the page says what came back from GitHub where it can, or that
Repotted couldn't connect to GitHub.

To sign out, click your account at the top right, or the menu on a phone,
and choose **Sign out**.
[Sign in](sign-in.md#give-the-app-your-repositories) says how to choose the
repositories the Repotted App reaches.

## Repositories

The **Repositories** page lists the repositories that the Repotted App is
installed on and that you administer. To add repositories to the list, click
**Add repositories**, which opens the Repotted App's install page on GitHub,
then the [sync button](#sync-and-refresh) at the top.

When the Repotted App's installation on an account or organization hasn't
been given every permission the App asks for, the page names that owner and
the missing permissions. **Review on GitHub** opens the installation's
settings, where an owner of that account accepts them; then click the
[sync button](#sync-and-refresh). Until then, Repotted can't read or change
what needs them on that owner's repositories, and turns those settings off
when you edit an apply. When GitHub won't list the repositories of an account
or organization, as when its installation is suspended, the page names that
owner and why, and lists the rest. That owner is in the owner filter below
with no repositories, and an owner you hide there shows no such notice.

To find a repository, type in **Find a repository**, or press <kbd>/</kbd> to
go to it. Escape clears it.

The list is grouped by owner: your own repositories first, then each
organization, or other account, in name order. When there's more than one
owner, the button beside the count, **All owners** until you change it,
chooses whose repositories show. Deselect an owner to hide its repositories, or
click **Only personal** or **Show all**. If every owner is hidden, the list
says so and offers **Show all**. Repotted remembers which owners you hid,
and an owner that's new to the list shows.

To set aside a repository you no longer use, open its panel and click
**Hide from list**, or select several and click **Hide from list** in the
panel for the selected repositories. Hiding deselects them, and **Undo** in the
confirmation brings them back, from any page. Once it closes, or another hide
takes its place, **Show hidden**, beside the count,
shows the hidden repositories among the rest, marked **Hidden**; open one,
or select several, and click **Show in list** to bring them back for good. If
a search or a filter matches only hidden repositories, or every repository is
hidden, the list says so and offers **Show hidden**.

A repository archived on GitHub starts out hidden, including one archived
after you first saw it here. It is listed when it's in a folder, or has
profiles, variables or settings of its own, unless you hide it. To list any
other, click **Show hidden** and then **Show in list** as above. Repotted
remembers the ones you show, and keeps one listed when you take it out of its
folder, delete the folder, or take off its profiles or variables in its panel.
If you delete the last profile or shared variable, or the own settings, that
kept one listed, it can be hidden again.

The **Sort** button, beside **Filter** and named for the order in use,
orders the repositories in each folder and under each owner by **Name, A to
Z**, **Name, Z to A**, **Last pushed, newest first** or **Last pushed, oldest
first**. The owners keep their order. Sorting by last push shows when each
repository was last pushed to, under its name, and a repository GitHub gives
no push time for goes last either way.

**Filter**, after the count and the owners button, narrows the list to
**Public** or **Private** repositories, to those that are **Archived** or
**Not archived**, and to those with any of the topics you select. Each
choice adds a chip under the search box; click a chip to remove that filter,
or click **Clear filters**, in the menu or beside the chips. The button
counts how many filters are on. Filters and a search work together, and a
repository has to pass both to show. While a filter is on, the count counts
only the repositories that pass, folders with nothing in them don't show,
and if nothing passes the list says so and offers **Clear filters**. A panel
you had open closes while its repository is filtered out, and the selection
stays as it was.

To keep repositories together, put them in folders. Click **New folder**
beside the count, name it, and leave the box that puts the selected
repositories in it checked to fill it at once. To move repositories later,
select them, choose a folder under **Move to a folder** in the panel and
click **Move**, or open one repository and pick its **Folder**. You can also
[drag them there](#drag-repositories). Selected
repositories are deselected once they are in the folder; a repository's own
**Folder** leaves the selection as it is. Each open folder with repositories
in it has **Select all** beside its name, which turns into **Deselect all**
once everything in it is selected, and **Deselect all**, beside **New
folder** and in the panel, clears the whole selection. The panel's **×** does
too, and also closes a repository you had open before. A repository is in
one folder at most, and **No folder** takes it out. Folders show above the
owners, by name or in [an order of your own](#drag-folders); click a
folder's name to close or open it, and use
its **Edit** menu to rename or delete it. Deleting a folder puts its
repositories back under their owners, and nothing changes on GitHub. A
search looks in folders too, and a folder whose name matches shows
everything in it.

A folder lists its repositories by name. To put them in an order of your
own, choose **Reorder** in its **Edit** menu, move each with **↑** and
**↓**, or [drag it](#drag-a-list-into-order), and click **Save order**. You
can also [drag them right in the list](#drag-repositories). A repository
added later goes to the end. **Sort A to Z** in the same dialog goes back to
listing them by name. The order is saved with the folder, and
shows while **Sort** is **Name, A to Z**; any other sort covers it until you
switch back. It changes nothing but the list: the order that profiles apply
in is the one under **Profiles**.

Choose **Profiles and variables** in a folder's **Edit** menu to give it profiles in the
order they apply; [drag them](#drag-a-list-into-order) or use **↑** and
**↓** to change it. Each repository in the folder starts with those profiles,
then its own; later profiles override earlier ones, and a profile reached
more than once counts once. Its panel marks the inherited profiles
**From folder**. Change them in the folder's dialog; **Edit** in the
repository's **Profiles** section changes only its own profiles. Folders are
flat, and a repository inherits every profile of its folder.

Under **Variables** in the same dialog, **Add a variable** gives the folder
[shared variables](#share-variables). Every repository in it gets them. One
that a repository sets itself, in its own list or its own settings, wins.

A folder's header shows its profiles as short tags, in the order they apply.
Click the tags to edit that list. Click **+** beside them to pick a profile
and add it immediately, without opening the dialog. This saves the folder's
list and applies nothing to its repositories. **Manage profiles and
variables…** in the picker opens the same dialog. The tags and their count are
of profiles alone.
Desktop shows up to three tags; a longer list shows a count.

On a phone, the tags and **+** sit on the right of the folder's name, on
the same row. When the tags don't fit, one badge gives the count, such as
**4 profiles**; tap it to open the full ordered list. More space shows the
tags again. Long folder names shorten with an ellipsis. **⋯** holds the
folder's **Edit** actions and **Select all in folder**, which becomes
**Deselect all in folder** when all its shown repositories are selected.
When the layout changes while you are using a folder menu, it closes and
returns keyboard focus to its button.
The selection button also returns focus there when it moves into the phone menu.

**Save** keeps the folder's profiles, variables and settings without applying them,
and [goes to GitHub in the background](#changes-to-the-repository-list) when
that is where they are kept.
**Save and apply** saves the settings, then opens a review for every
repository already in the folder, including those hidden by the list's
search or filters. With no unsaved changes, **Apply** opens the same review
using what is saved. One repository opens a single review; several
open one batch review, with each repository's own profiles after the
folder's. Neither apply action changes GitHub until you review and apply.
An empty folder, or one with no profiles or variables, can still be saved, but its apply
actions are unavailable. **Save and apply** waits until GitHub has the
settings. If that fails, the dialog stays open for a retry and no review opens.

**Apply profiles and variables to repositories moved here** is off by default. With it on
and profiles or variables chosen for the folder, moving a repository into it opens a
review of its folder and own profiles. Moving several opens one batch
review, with each repository's own profiles after the folder's. Nothing is
written until you review and apply. A repository already in that folder is
not reviewed again by the move.

Moving out or deleting a folder removes its inherited profiles from future
applies; it does not undo settings on GitHub. A move read from another
browser updates the repository's profile status without opening a review
here. Missing profiles or a failed comparison are reported in the review;
the repository stays in its chosen folder. If your profiles are still being
read, a notice asks you to review the moved repositories from their panels
once that finishes.

When your profiles are kept in a GitHub repository, the owners and
repositories you hid, the archived ones you show, and your folders, are kept
there too, in `.repotted-preferences.json` beside the profiles, so they follow
you to any browser you sign in on. Each change is committed straight to the repository,
with a message that says what changed, such as `Hide repository: octo/app`,
`Move repositories to folder Work: octo/app, octo/api` or
`Apply profile base to repositories: octo/app, octo/api`, and
[**Sync**](#sync-and-refresh) picks up changes made in another browser. The
file also says which profile versions you applied to each repository, and which
of its secrets hold a [filler value](#use-a-filler-value). If you
edit the file yourself, an entry Repotted can't read stays in it as it is, and
a change that would replace that entry isn't saved until you correct or remove
it. While the file isn't valid JSON, no change is saved. When your profiles are kept in this browser or a folder on this computer, this
browser remembers them instead. Choices made in one place don't move to the
other. Which folders are closed, the sort order and the filters are always
remembered by this browser alone, so changing them commits nothing.

Click a repository to open its panel. **Open on GitHub** opens it there, and
**Capture as a new profile** starts [a profile](#make-a-profile) that
describes it. To close the panel, click the **×** in its corner, or the
repository again; [on a phone](#on-a-phone), tap **Repositories** at its top.

### Compare a repository with a profile

Open a repository, pick a profile under **Compare with a profile**, and
click **Compare**. The page shows each difference by section, with what
GitHub has now and what the profile sets. What needs no change is folded
away, and the page says how much does: turn off **Differs from GitHub** to
see each such setting and entry under the differences, marked **No change**.
Nearly always that is a setting GitHub already has as the profile sets it.
It can also be one that doesn't apply with the options chosen, such as a
runner for a code scanning setup that is not configured. What the comparison
couldn't read or left out is listed apart, and is in neither group. The
profile's draft is left out too, and the page names it. Both lists name each
setting as the profile editor labels it. To find something in
a long comparison, type in **Search this comparison**, or click a section's
heading to collapse it; the heading keeps its counts. Comparing only reads
from GitHub. It compares the profile as saved, so save your changes to
the profile first. **Compare again** reads both again, such as after you
save the profile or change the repository.

Under **Secrets**, each [secret the profile lists](#list-secrets) says when it
was last set on GitHub, or **Not set on GitHub**. A missing one always shows,
marked **Missing**, but it isn't a difference, since an apply doesn't change
secrets. So does one with a [filler value](#use-a-filler-value), marked
**Filler value**.

Each difference Repotted can't change says what it needs, such as **Needs
Actions write**. The Repotted App's installation may not have been granted
that permission, or you may not be an admin on the repository. **Review App
access** opens the installation's settings on GitHub, where its owner can
grant what's missing, or **Install the App** when it isn't installed on the
repository. **Can't change**, beside the search, shows only those
differences. Limits of the repository's GitHub plan or its owner's policies
don't show here; GitHub reports them only when a change is made.

A profile for organizations can't compare with a repository that a personal
account owns, nor a personal profile with an organization's repository. The
page says so, and to use the profile's settings there, copy the profile and
change the copy's type.

### Apply changes to a repository

An apply is its own step: it shows what it would change, lets you adjust
that, and writes nothing to GitHub until you confirm.

To start one, open a repository and either:

- pick a profile and click **Apply**, to make the repository match the
  profile
- under **Change settings once**, click **Edit** to change settings without
  a profile, or **Import** to apply what a file sets, also without a profile
  ([import once](#import-settings-once))

The page's title names the repository, with its owner only when you have
another repository of the same name. The confirmation before anything is
written always names both. Under the title is the name of the one profile it
applies, or a line such as **5 profiles and own settings**, which opens on
their names in the order they apply. A one-time change has no such line.

An apply has two steps, and opens on the first.

The first step shows the one-off edits, in the same editor as a profile.
They apply on top of the profile for this apply only, and can't be drafts.
From there you can:

- Click **Review changes** to review the current one-off edits without
  changing the profile. It waits while an edit isn't valid.
- Click **Save edits to profile** to write the one-off edits into the
  profile, which then sets them itself. A value that a later profile or the
  repository's own settings also set can't be saved there, since they would
  override it. An
  apply that starts from own settings alone has no profile to save to, so it
  doesn't offer this. An apply of the
  [default settings for the config repository](#default-settings-for-the-config-repository) has no profile to
  save to either.
- Click **Discard apply** to throw the apply away. The profile stays as it
  is.

What the apply leaves out is listed above the edits with **Put back**, since
a change can't be both left out and edited. **Put back** and **Full section
ownership** wait while an edit isn't valid.

Settings that need a permission the Repotted App's installation hasn't been
given are turned off, with a note that names it and **Review on GitHub**.
A permission every setting on a tab needs is named once at the top of the
tab, one every setting in a group needs under the group's heading, and any
other on the setting itself. A list of rulesets, environments or labels that
needs one can't take a new entry, and its entries open read-only, though
**Put it back**, **Reset** and **Take out of profile** still work. The
editor opens before Repotted has read the installation, so they turn off a
moment later.

The second step shows each change by section, with what GitHub has now and
what it will have after the apply. From there you can:

- **Leave out** a change, for this apply only. The profile keeps it, and it
  shows under **Left out of this apply** with **Put back**.
- Click **Back to edits** to change the edits again. A change that comes from
  a one-off edit is marked **One-off edit**; change or undo it there.
- Click **Edit** beside a review note that names a setting or an entry to go
  back to the edits at it, as **Go to it** does. A setting that another
  setting hides goes to the one that hides it.

- Type in **Search this review** to see whether a setting is being changed. It
  finds settings and entries by name, key, or value, such as `block force
  pushes` in a new ruleset or the value of a variable in an environment, and
  says how many differences match, or that nothing matching is being changed. It also finds what the review otherwise
  leaves off the page, a setting that needs no change, and marks it **No
  change**. It counts what isn't applied, what you left out, and what the
  review notes name. Something removed or left out whole is found only by its
  name. A search changes only what the page shows, never what is applied. Every
  section with a match is open while you search, and what expands every section
  clears the search too.
- Click a section's heading, such as **Security**, to collapse the section, and
  again to expand it. **Collapse all** and **Expand all** do it for every
  section. A heading shows how many differences its section holds, removals
  among them, what needs access, and what isn't applied. A collapsed section
  still applies. Going back to the edits, reviewing again, or an apply that
  comes back to the review expands every section.
- Click **Review again** to read the profile and GitHub again. When the
  repository's profiles, their ownership or its own settings changed meanwhile, the
  apply starts over and says so.

A setting the profile sets that the apply skips, because another setting
turns it off on GitHub, shows greyed out in its section with the value it
would have had and why it isn't applied. It sits under the setting that turns
it off when the apply changes that one, and last in its section otherwise,
as when the repository's own value turns it off. Click its **Edit** to go
back to the edits at it.

A setting that another of the repository's profiles overrides shows greyed
out too, with the value it leaves alone and the profile the repository gets
it from. It sits under what the later profile changes that setting to, if
anything. See [Profiles that override each other](#profiles-that-override-each-other).

A change GitHub would refuse says what it needs, as on a comparison.
**Apply** waits until no such change is left: leave it out, or click
**Review App access**, grant what it needs, and click **Review again**.
Otherwise the apply would stop at that change and leave the ones after it
unwritten.

Click **Apply** and then **Apply now** to write the changes. Repotted checks
GitHub first: if the repository changed since you reviewed it, nothing is
written, and the page shows what the apply needs now. If GitHub refuses a
change partway, the changes before it stay written and nothing after it is.
The page says which change it refused, why, and what was written, and shows
what is left.

Once you click **Apply now**, the apply is [queued](#queued-applies): it
goes on if you leave the page, and carries on if the tab closes.

An in-progress apply lasts only while this flow is open. Leaving the page
or reloading discards its one-off edits, its exclusions and the values you
entered for [secrets](#enter-the-values-of-secrets); starting again
opens a fresh apply. Profile changes you explicitly saved to the profile
stay saved. Writes already under way finish even if you leave the page.

#### Enter the values of secrets

When the repository's profiles list the names of [secrets](profiles.md#secrets),
the review ends with them: **Secrets for** each environment, and **Repository
secrets**. A profile holds only the names, so this is where you give a value.

- A secret GitHub doesn't have is marked **Missing**, and its field is open.
  None of an environment's secrets has a value yet when the apply creates it.
- One that is set shows the date it was last set, since GitHub never gives out
  its value. Click **Change** to replace it, and **Keep it as it is** to leave
  it alone after all. Sections in which every secret is set start collapsed.
- One that Repotted gave a [filler value](#use-a-filler-value) is marked
  **Filler value**, and its field is open like that of a missing one.

You never have to fill one in. An empty field changes nothing on GitHub, and
the rest applies without it. A value is enough for an apply on its own: with
nothing else to change, **Apply** takes the place of **Record as applied**.

A field takes several lines, so you can paste a whole private key. Dots hide
what you type until you click **Show**. The review says so if your browser
can't hide it. Line breaks at the end are left out, as `gh secret set` does.
GitHub takes up to 48 KB a value, and **Apply** waits while one is longer.

**Apply** asks first, and names each secret it sets and each it replaces.
GitHub can't bring a replaced value back. It also says when a value you entered
isn't used, such as one for an environment you left out: that one is gone once
the apply has finished. The secrets are set last, after the
changes, since a new environment has to exist before it can hold one. If a
secret was set, changed or deleted on GitHub after your review, Repotted leaves
it alone and says so, and you decide whether to write yours anyway.

**Repotted never keeps a value.** It stays in the open tab's memory, and your
browser encrypts it for GitHub just before sending it. It is never saved in
your browser, your profiles or a commit. **Review again** and **Back to
edits** keep what you entered, and a value for an environment you leave out
waits until you put the environment back. It is gone once it is set, and when you discard
the apply, leave its page, which asks first, sign out, or close the tab. If you
leave while the apply is writing, it goes on with the values it uses, and only
the others are discarded.

When GitHub refuses a secret, the changes and the other secrets stay written.
The page says which one wasn't set and why, with its value still in the field.
A field is off, with the reason, when the Repotted App or you may not set that
secret; the rest still applies.

When you apply to several repositories, the review asks for each secret
[once for all of them](#enter-secrets-for-several-repositories).

#### Use a filler value

When you don't have a missing secret's value yet, select **Use a filler value
for now** beside its field. The apply then sets the secret to
`REPOTTED_FILLER_REPLACE_ME`. To use one after you entered a value, clear the
field first. When several are missing, a button such as **Use filler values for
3 missing secrets** does it for all of those at once, and **Stop using filler
values** undoes that. It counts only the secrets that you may set and haven't
entered a value for, and in a batch only those with a repository selected.

A workflow that checks for an empty secret stops early when it is missing, but
carries on when it holds a filler value. Leaving the field empty is the safer
choice: the secret stays **Missing**, and later reviews ask for it again.

Filler never replaces a value. It is offered only for a missing secret, and if
someone sets the secret before the apply gets to it, that value stays and the
page says so. Repotted can't notice someone setting it at the very moment that
the filler is written. To replace filler, enter the real value in a later review.

GitHub doesn't say what a secret holds, so Repotted records which ones it gave
filler, with the time that GitHub gives for the write. The record is kept
[with your folders](#repositories), and holds the names of the repository, the
environment and the secret, and never a value. The secret shows **Filler
value** until GitHub gives another time, which means that someone has set it.
If Repotted can't read the time or keep the record, it says so, and the secret
shows as set.

### Queued applies

**Apply now** adds each repository to a queue, which writes to one
repository at a time. The apply's page shows how far it is. Once everything is
written, it returns you to the repositories, or to Settings or the profiles
for an apply started there, with a confirmation. If
something wasn't written, the page stays and says why.

You can keep working while the queue runs. On any other page, a card in the
header shows how far the queue is, as in **Applying 2 of 5**. Click the card
to see each repository and what it waits for. One with nothing to write is
listed there and still checked, but isn't counted while others have changes.
You can also start another apply: it joins the end of the queue, and its page
says how many earlier applies it waits for. The earlier ones carry on, and the
card or a confirmation says how they end.

The queue is kept in this browser. One that gives the site no storage can't
keep it, and asks before you close or reload the tab while the queue runs.
Otherwise, if the tab closes or reloads partway,
open Repotted again and it carries on from where it stopped. Repotted checks
each repository on GitHub first, as it does for any apply, and writes only
the changes you reviewed that are still needed. If a repository needs
anything else by then, nothing more is written to it.

The values of [secrets](#enter-the-values-of-secrets) are the exception, since
Repotted doesn't keep them. The tab asks before it closes while one is still to
be set. A [filler value](#use-a-filler-value) is no secret, so it carries on
with the changes, unless the secret has a value by then. If the tab closes
anyway, the changes carry on at your next visit, and the card
then says **1 secret not finished** and names it: it wasn't set, or
Repotted can't tell whether it was. Click **Enter value** to review the
repository again and enter it, or **Dismiss** to leave it.

When more than an hour has passed since you clicked **Apply now**, Repotted
writes nothing by itself. The header shows **Continue with N changes**
instead, or **N waiting** on a phone: click it to see the repositories and
when you queued them, and then **Continue** to write them or **Discard** to
drop them and leave the repositories as they are.

A repository that couldn't be finished after a reload stays in the card,
with why, and the card turns red. **Open repository** goes to it, where you
can review an apply again. **Try again** writes what is left of a change
GitHub refused or couldn't be reached for, or a secret that wasn't set, while
the tab still has its value. Once a newer apply sets the same secret, the older
one no longer offers to. **Dismiss** removes the entry
and leaves the repository as it is. Applying to the repository again
replaces the entry, or, when only secrets are left in it, takes over those that
the new review lists. [An update of a shared variable](#change-a-shared-variable)
replaces only an earlier update of that variable.

Signing out discards the queue. If GitHub stops accepting your sign-in
while the queue runs, what is left waits, and the header offers to continue
once you sign in again. The values of secrets don't outlast a sign-in, so you
enter those again. The card then says that the sign-in stopped the
queue.

### Saves to GitHub

When your profiles are kept on GitHub, you don't wait for it when you import
or make a profile, save one you edit, or save a repository's own settings.
The change is in this browser at once, and goes to the repository in the
background. You can assign or apply the profile, edit it again or import the
next one meanwhile.

While they are on their way, the card in the header says **Saving N
changes**, or **Saving** on a phone. Click it to see each one. It is the same card that shows
[queued applies](#queued-applies), and lists both when both are under way.
The card goes away once GitHub has everything.

If GitHub can't be reached or refuses the commit, the card turns red and says
**N changes not saved**, on every page, with why. The changes stay in this
browser, also after a reload. **Try again** sends them again, as does the
next change or sync, or opening Repotted again.

If the profile changed on GitHub in the meantime, such as from another browser,
both changes are kept: your changes go into the version that is there. When
both changed the same setting, ruleset, environment or label, neither replaces
the other, and your choice settles only what both changed, unless the rest
doesn't make a valid profile together. When both made a profile of the same
name, or one side deleted or moved a profile that the other changed, you keep
one of the two as it is. The card says **Changed both here and on GitHub**, and
**Choose a version** goes to the **Profiles** page to pick one. To keep both,
duplicate yours under another name first.

Signing out waits until a save under way has finished, and asks first when
something isn't on GitHub. If you move your profiles elsewhere while
something isn't, **Settings** names it: this browser keeps it, and sends it
when you use that repository again.

### Changes to the repository list

What you hide, your folders, and the profiles assigned to repositories and
folders are kept beside your profiles. When that is on GitHub, a change shows
at once and goes there in the background too. The card in the header counts it
with the other saves and lists it under **Repository list**.

If GitHub can't be reached or refuses it, the card turns red and says why, on
every page. **Try again** sends the changes again, as does the next change or
sync. **Discard** drops them and shows the list as GitHub has it. This browser
keeps these changes only while the tab is open, so it asks before you close or
reload the tab with one that isn't saved. Signing out waits for a save under
way, and asks first when one failed. If the tab closes before Repotted could
save that an apply was written, it saves that on the next visit and writes
nothing to the repository again. It leaves the record out when the
repository's profiles were changed, or applied again, since. A change that failed before you moved your
profiles elsewhere waits in the tab until you use that repository again, and
closing the tab or signing out drops it.

### Captures

A capture reads the repository while you go on, wherever your profiles are
kept. You can start others beside it. The list says **Capturing** with the
repository until the profile is there, and so does the card in the header.
**Stop** in the card ends a capture and makes nothing.

A capture that fails makes nothing either, as when its folder was renamed or
your profiles are kept somewhere else by the time it ends. The card says why:
**Try again** makes the same one, **Change** opens the form again with what you
entered, and **Dismiss** drops it. Closing or reloading the tab stops captures,
so it asks first, and signing out stops them.

### Moves and deletes on GitHub

Moving or deleting profiles and reusable definitions, and making, renaming,
reordering or deleting a folder, go to GitHub in the background too. What
Repotted already sees is in the way, such as a folder name that is taken, is
said before the question closes.

The page shows each of these right away, with a deleted profile off the list.
Until GitHub has the commit, which changes files and what is assigned together,
the rows and folders say **Moving…**, **Creating…**, **Renaming…** or
**Reordering…**. A profile that is moving can't be edited or selected.
Everything else can, and you can go on with a folder that isn't on GitHub yet:
move profiles into it, rename it or delete it. Only a new profile, a capture or
an import has to wait for the folder it goes in, or for the profile that had
its name there, and nothing can go into a folder that is being renamed or
deleted. The card in the header counts each change with the saves on their way
and lists it by the name of its commit. Changes are made one at a time, in the
order you asked for them.

If one can't be made, the page takes it back, and nothing of it has changed: a
deleted profile is back on the list, with its unsaved changes. The card turns
red and says why: **Try again** makes the same change, and **Dismiss** drops
it. When what you agreed to has changed since, such as a profile to delete that
was changed on GitHub or assigned to something else, or one to move that is no
longer there, there is only **Dismiss**: look at what changed, then ask for it
again. One that fails doesn't hold back those after it, unless it leaves a
profile in a folder that you then renamed or deleted: that waits until the
profile is out.

This browser doesn't keep changes that are still waiting, so it asks before you
close or reload the tab, and signing out waits for them. One that
had failed is gone after a reload, with everything as it was before it.

### Keep a repository's profiles

A repository can keep a list of the profiles it uses, applied in order, with
later profiles overriding earlier ones. Each one shows as a short tag on the
repository's row. With more than three, or two on a phone, the row says how
many, such as **5 profiles**, and lists them when you hover over it; on a
phone, tap the repository to see them in its panel.

When you apply a profile the repository doesn't use, the review has a
selected box to add it to the repository's profiles when it applies.
Deselect it for a one-time apply, which leaves no record on the repository.
A batch apply of one profile has the same box, for every repository in the
batch that doesn't use the profile yet.
An apply that leaves a change out, has one-off edits, or skips a setting
GitHub refused to show doesn't count as
applying the profiles, so the repository still shows them as not applied or
changed.

The repository's panel lists its profiles under **Profiles**. Click
**Edit** to reorder them, by [dragging](#drag-a-list-into-order) or with
**↑** and **↓**, remove one or add one, then **Save**. Saving changes only
the list: nothing is applied until you review an apply. Click **Review
apply** to apply them all together, in their order.

#### Profiles that override each other

A repository gets each setting from the last profile in its list that sets
it. A folder's profiles come before the repository's own list, and its own
settings come after both. Every apply goes by all of them. When you apply one
profile to a repository that uses it, what a later one sets to another value
is left alone, and shows greyed out in the review, as in **Not applied: this
repository gets it from docs, which applies after base.** A ruleset,
environment, label or list is set as a whole, so a later profile that has one
of the same name overrides all of it. A one-off edit still applies, since it
is made for that apply.

A profile the repository doesn't use has no place in its list, so all it sets
applies, except what the repository's own settings set. **Add** puts it last
in the list, where it overrides the others. Applied once, without adding it,
it can change what the repository's profiles set, and their next apply changes
that back.

#### When a profile changes

Repotted remembers which version of each profile was last applied. When a
profile changes, or one is added, removed or moved, the row says
**Profile changed** and the panel says what changed, with **Review apply**.
When a review finds nothing to write, click **Record as applied** to mark the
current versions as applied. When the profiles of repositories in your list changed, the top
of the list says how many, with **Review apply to N repositories** to review
them all together: one review for one repository, one batch for more. Hidden
repositories aren't counted. A profile that was deleted or can't be read
shows as **Missing profile**; remove it or put it back before applying.
[Shared variables](#a-repositorys-variables) work the same way: the row says
**Variable changed** or **Missing variable**.

You don't need to go back to the repositories to apply a change you save
yourself. When you save a profile or a reusable definition, Repotted asks
whether to apply the change to the repositories it reaches, through their own
profiles or their folder's. It lists only the repositories that get something
new from it, and names each setting that stays as it is because a later
profile sets it. **Review apply** opens the usual review, where nothing is
written until you click **Apply now**. **Not now** leaves the repositories as
they are, with **Profile changed** on their rows.

When a save gives a repository nothing new, because later profiles override
all of what changed, there is nothing new to apply. A message names the profile
the repository gets it from, and a repository that was up to date stays so
rather than showing **Profile changed**. The same goes for a setting you take
out of a profile: it stays on GitHub as it is, unless the repository has full
ownership of its section. **Save as draft** never asks, since a draft doesn't
apply.

When the names of [secrets](#list-secrets) are all that is new, the question
says so: the names alone change nothing on GitHub. A save that only takes names
off a list asks nothing.

A new value for a shared variable has a shorter way:
[you confirm it once](#change-a-shared-variable).

#### Own whole sections

In **Edit**, choose **Full section ownership** to keep ownership for this
repository. It covers the folder's profiles, the repository's own profiles,
and the reusable definitions they use, all together. Folders supply profiles but
never ownership defaults. Two repositories using the same profiles can own
different sections. An owned empty section deliberately removes every
repository-owned entry in that section; leaving ownership off preserves
unlisted entries. You can own Actions policies, rulesets, environments,
variables, and labels, and each choice says what it deletes. **Variables** covers the
repository's own variables, not those of its environments. Autolinks can be owned only from
the [CLI](cli.md#choose-full-section-ownership), because the web app doesn't
edit them; the web app ignores ownership of them saved for a repository and
leaves its unlisted autolinks alone. See [Full section ownership](profiles.md#full-section-ownership)
for what ownership keeps and removes.

**Review apply** starts with the saved ownership, and batch reviews use each
repository's own choices. Changes made in the apply's ownership controls are
for that apply only. Use **Edit**, then **Save** on the repository to keep a
choice. Saving, disabling ownership, or removing an assignment writes no
repository settings. Disabling ownership stops further deletions; it does
not bring back what an earlier apply deleted.

A changed ownership choice appears as **Assignment changed**. Source status
records the configuration last applied, including referenced definitions;
it does not claim that GitHub is still in line. Review again to compare live
state: unexpected resources appear as removals even when no source changed.
An assignment changed during review or revalidation cannot apply the old
review. Review a single repository again, or start a fresh batch review.
Missing sources and refused reads block full ownership rather than imply
an empty section.

The list and ownership choices are kept with your hidden repositories and
folders, so they follow your profiles to their GitHub repository.

#### A repository's variables

Under **Variables**, the panel lists each variable the repository gets, with
the value that wins and where it comes from:

- **From folder**: a shared variable of its folder.
- **Shared**: a shared variable given to this repository, or linked in its own
  settings.
- **Only here**: a value typed in its own settings.
- The name of a profile that sets it.

When two of them set the same variable, the last one applies, and the list
shows only that one. Shared variables you add go after the repository's profiles, so they
win over them. When you apply a single profile that the repository doesn't use yet, that
profile goes last instead and wins over them. Its own settings apply after
everything else. **Edit** adds and removes the repository's shared
variables, and links to its own settings for a value that only it has. Saving
changes nothing on GitHub until you review an apply.

The list comes from your profiles, so opening the panel reads nothing from
GitHub. **Show variables only on GitHub** reads the repository's variables and
lists those that nothing here sets. Repotted leaves them alone, unless the
repository has [full ownership](#own-whole-sections) of **Variables**: then an
apply deletes them, and the panel says so. **Make
shared** beside one opens the **New variable** form with its name and value.
Once it is in your library, give it to the repository with **Edit**. When the
Repotted App lacks the Variables permission, a note says so in place of the
button.

To give one shared variable to several repositories, select them, pick it
under **Add a variable** in the panel, and click **Add**. Repositories that
have it already stay as they are, and nothing is applied.

#### A repository's secrets

Under **Secrets**, the panel lists the names of the
[secrets](profiles.md#secrets) the repository needs, and what lists each: a
profile's name, **Shared** for a reusable environment that its own settings
link, or **Only here** for its own settings. The secrets of an environment are
listed under its name. When two profiles have the same environment, the last
one's list counts.

The list comes from your profiles, so it doesn't say which secrets GitHub has;
[**Compare**](#compare-a-repository-with-a-profile) does. **Edit** opens the
**Secrets** tab of the repository's own settings, for names only it needs.
While no profile lists a secret for it, the panel shows only **List the secrets
it needs**, which opens the same tab.

A public repository's workflows show the names of its secrets already. When the
repository is private and your profiles are kept in a public one, the panel and
the repository's own settings say that anyone can see the names.

### Give a repository its own settings

When one repository needs something its profiles don't have, such as one more
allowed action, click **Add own settings** in its panel. The page has the same
settings as a profile, over what the repository's profiles set, and says
where each value comes from. Change what should differ, then **Save**.
**Preview** shows what an apply will give, profiles included. Saving changes
nothing on GitHub until you review an apply. Changes you haven't saved stay
while you visit other pages in this tab.

The panel then lists **Own settings** last, since they override every
profile, including the folder's. Click **Edit** beside them to change them.
Click **Remove** beside each one to take them away. What an earlier apply set stays
on GitHub until a profile, a one-off change, or full section ownership changes
it. Deleting a profile leaves them as they are. They
count like a profile: the row says when they changed since the last apply,
full section ownership keeps what they name, and a repository can have them
and no profiles.

Under **Actions**, patterns in **Added action patterns** join the allowed
patterns of the repository's profiles. A list in **Allowed action patterns**
replaces theirs.

Under **Variables**, **Use a shared variable** links one from the
[**Variables** library](#share-variables), as in a profile.

Every apply of a profile to the repository, alone or in a batch, puts its own
settings on top. The review of a single apply marks what they set **Own
setting**; **Leave out** skips it for that apply. **Change settings once** and
**Import** apply only what you change there, so with **Full section ownership** on they
can delete what the repository's profiles and own settings hold; the review lists each deletion.
**Compare** shows the profile you pick alone, without them.

To turn a profile that only one repository uses into its own settings, add
what the profile sets there, remove the profile from the repository with **Edit**
beside **Profiles**, review an apply, and then delete the profile. The apply
has nothing to write when both give the same.

Your profiles' place keeps each repository's own settings in
`repositories/<owner>/<name>.yaml`, with a `+` before a name that starts with a
dot. They don't show on the Profiles page. If
you rename or move a repository on GitHub, change `apply_to` in the file and
its name to match.

### Apply a profile to several repositories

A batch apply applies one profile to several repositories, with each
repository's changes reviewed on its own first. Nothing is written to GitHub
until you confirm.

To start one, select the repositories on the **Repositories** page, pick a
profile in the panel, and click **Review apply**. The selection stays while you
search, so you can find repositories one search at a time. Each repository
starts from the selected profile.

The page names the repositories with changes that can be written. **All
repositories** lists each change by its label and names the repositories it
affects, marking those that need access and must wait. **Leave out
everywhere** leaves a change out of every repository's apply; the profile
keeps it, and **Put back everywhere** undoes it. Click the heading of **All
repositories** or of a repository to collapse it, or **Collapse all**; each
heading keeps its status and counts, and a collapsed repository still applies.
**Search this review** searches every repository in the batch and hides those
without a match. A repository that is left out or couldn't be compared stays in
view, and the page says that it isn't searched.

Under it, each repository shows its status: how many changes, **Already in
line**, **Needs access** for a change GitHub would refuse, or **Couldn't
compare** with why, and then its changes, each with **Leave out**. A setting
the repository gets from another of its profiles is greyed out under that
repository and left alone there, while the others get it. When its other
profiles can't be read, the repository is left out of the batch, with why. A
batch doesn't start while the own settings of one of its repositories can't be
read. Deselect **In this batch** to leave a repository out; its apply stays,
and selecting it puts it back. **Remove from batch**, on a repository that is
left out or couldn't be compared, takes it and its pending apply out of the
batch.

Leaving something out or putting it back reads from GitHub again only the
repositories it changes, those that wait for access, and those that couldn't
be compared. **Review again** reads every repository again.

Click **Apply to N repositories** to confirm the list of repositories that
will change, and then **Apply now** to write them, one repository at a time.
Repotted checks each on GitHub first, and writes nothing to one that changed
since you reviewed it. A repository with a
change GitHub would refuse waits, as do those you left out.

Then the page lists the repositories that didn't finish first, with why.
Those that finished, or needed nothing, have left the batch, and the batch ends
with the last of them. Until then the page stays, and **Review again** plans
what is still in the batch, with those you left out to put back. Leaving the
page, reloading, or clicking **Discard batch** discards the pending batch and
the values you entered for secrets.
The repositories you clicked **Apply now** for are [queued](#queued-applies):
they are written even if you leave the page, and the rest carry on if the tab
closes.

#### Enter secrets for several repositories

When the profiles of a batch list the names of [secrets](profiles.md#secrets),
**Secrets** at the top of its review has a row for each name and place: the
repository, or an environment by name. What
[a single review](#enter-the-values-of-secrets) says of fields and values holds
here too.

- **Missing in 2** says how many of the repositories lack the secret. Under the
  field is a checkbox for each repository that lists it. Those that lack it, or
  hold a [filler value](#use-a-filler-value), start selected, and the
  others say when theirs was set. One value goes to
  every repository you select. When there are many, **Select all** selects them
  at once. Once you enter a value, **Review again** keeps your selection, even
  if the secret was set or deleted meanwhile.
- **Set in all 3** means that none lacks it. Click **Change** to replace it in
  the repositories you then select, and **Keep it as it is** to leave it alone
  after all.
- **Separate values** gives each selected repository a field of its own, which
  starts empty. **One value for all** goes back. What you entered the other way
  isn't used, and is still there when you switch back.
- **Use a filler value for now** gives filler to the selected repositories that
  lack the secret. The others keep their value, so their checkboxes are off
  until you deselect it.

An empty field, or no repository selected, changes nothing on GitHub. A
repository that is left out of the batch, couldn't be compared, or whose
environment is left out isn't in the row and gets no value. A checkbox is off, with the
reason, when the Repotted App or you may not set the secret there, or when the
repository waits for access to one of its changes.

A value alone is enough to make a repository part of the apply. **Apply to N
repositories** counts it, and the question that follows names each secret it
sets, and every repository in which it replaces a value. When a secret can't be
set in one repository, the others still get theirs. The page says which one and
why, and **Review again** keeps its value. If you have left the page by then,
[the card in the header](#queued-applies) says so for each repository as soon as
it fails, and **Try again** works while the tab is open.

### Change settings once on several repositories

To make the same change to several repositories without a profile, select
them on the **Repositories** page and click **Edit** under **Change settings
once** in the panel, or **Import** to start from a file
([import once](#import-settings-once)). Like [a change to one repository](#apply-changes-to-a-repository),
it has two steps.

The first step shows the one-off edits, in the same editor as a profile.
Every repository in the batch gets the same edits, and nothing else on them
is touched. Click **Review changes** to review them; it waits while an edit
isn't valid. Settings the Repotted App's installation can't change aren't
turned off here, since the repositories can differ; the review marks them
instead.

The second step is the batch review described above, with each change
marked **One-off edit**. A repository whose apply can't take the edits is
named and left out of the batch. Click **Back to edits** to change the edits for
every repository, then **Review changes** again. Apply works as for any
batch, and the repositories keep no record of the change.

## Profiles

A profile is a YAML file that describes how a repository should be set up.
The **Profiles** page lists every profile, under where they are kept, with
what owns the repositories each is for. Type in
**Find a profile** to narrow the list. Folders show above the profiles that
are in none, with the number of profiles in each, and a folder inside
another shows under it; click a folder's name to close or open it. Folders
open again when you reload the page. A profile Repotted
can't use is marked **Problem**, and opening it says why. One with changes
that aren't saved is marked **Not saved**.

Click a profile to open it. It takes the whole page, and **All profiles**
above it returns to the list where you left it. The
page says what owns the repositories it is for.
**Show YAML** shows the profile's file as it is saved; it starts hidden.

### Organize profiles

Select profiles with the box beside each to work on several at once. A panel
beside the list, or under it on a phone, names them. **Select all** beside
the count selects every profile the list shows, leaving out those in closed
folders, and each open folder has its own **Select all**, which takes in the
open folders inside it; each turns into **Deselect all** once everything it
covers is selected. **Deselect all** in the panel, or its **×**, clears the
selection. The selection stays in this tab, while you open profiles or other
pages, until you reload the page.

Folders work as they do for repositories. Click **New folder** beside the
count and name it; give a path such as `apps/desktop` for a folder inside
another. With profiles selected, leave the box that puts them in it checked
to fill it at once. To move profiles later, select them, choose the folder
under **Move to a folder** in the panel and click **Move**, or
[drag them there](#drag-profiles-and-reusable-definitions). **No folder**
takes them out of every folder. A folder stays in the list with nothing in
it until you delete it.

A folder lists its profiles by name until you choose **Reorder** in its
**Edit** menu, or [drag them](#drag-profiles-and-reusable-definitions), to put
them in an order of your own, as for repositories. A
profile that is moved in or added later follows the ones you ordered.
Folders inside a folder stay above them, by name or in
[the order you give them](#drag-folders). This is only how the list
shows. The order that a repository's profiles apply in is set on the
repository, and doesn't change.

Use a folder's **Edit** menu, or **⋯** on a phone, to rename or delete it.
Every profile in it, with the folders inside it, moves along with a rename.
Deleting a folder deletes no profile: what it held goes to the folder it was
in, or out of every folder.

A profile's folder is where its file is, so each of these moves files. The
repositories and folders of repositories that use a moved profile keep using
it, and a move asks for no new apply. Every reference to a moved
reusable definition, and every reference a moved profile makes, is pointed at
the new place in the same change, so nothing stops loading. When your
profiles are kept on GitHub, all of it is one commit, named after what you
did, such as `Rename profile folder: Apps to Services`, and the files keep
their names and the rest of their text. Folders with nothing in them are kept
in `.repotted-preferences.json`, since Git has none. A profile that an unfinished
apply uses moves once that apply is finished or discarded. Repotted says why and moves nothing when a
profile doesn't load, since what it references is unknown; when a profile
that would move or be pointed elsewhere has changes that aren't saved; when a profile of
the same name, in any case, is already where one would go; when a folder's
name matches a profile's file in any case, or another folder's in another
case; or when a rename would land on a folder that's already there. A
rename that only changes a folder's case is refused too, since some
computers take the two for one folder. If a write fails partway, what was
written is taken back.

### Shared definitions

Open **Actions policies**, **Rulesets**, **Environments**, or **Variables** from the main
navigation to create and edit shared definitions independently of profiles. In
windows where those links need more room, they appear in the account menu. Each
library lists its definitions; opening one shows its settings, **Used by**
profiles, and assigned repositories. **New Actions policy**, **New ruleset**,
or **New environment** in a library makes one from nothing, from a repository,
or as a copy of a saved definition; [Share variables](#share-variables) covers
**New variable**. Enter its file name and, unless it is a
copy, its name on GitHub in **Target name**. Definitions are kept and synced
with your profiles.

In a profile's **Actions policies**, **Rulesets**, or **Environments** tab, use
**Use a reusable Actions policy**, **Use a reusable ruleset**, or
**Use a reusable environment** to select an existing definition. The selector
is separate from **New Actions policy**, **New ruleset**, and **New environment**,
which create named items in the profile. A profile can reference several
Actions policies, rulesets, and environments. **Edit shared definition** opens the original in
its library. **Remove** detaches the reference, and **Save** keeps reference
edits with the profile's other changes. In an apply's edits, references that come
from a listed profile are changed in that profile. Inline entries replace shared entries of the same name.

Reference changes preview the resolved entries before saving. Save those
changes before editing the entries. Create a profile first, then choose
shared definitions in its related tabs. Duplicating a profile keeps its
existing references.

When creating an Actions policy, ruleset, or environment, select
**Also save as a reusable Actions policy**, **Also save as a reusable ruleset**,
or **Also save as a reusable environment** and enter a **Reusable
definition name** to create a separate definition and link it to the profile.
General Actions settings, such as workflow permissions and retention, stay
in the **Actions** tab. **Save** creates the definition in its library and saves the
profile's reference together; the profile keeps no inline copy. Leave the
option clear to keep the configuration in this profile. These choices stay
with unsaved edits when navigating away, and **Reset** clears them. Reusable
definitions require **Save**, rather than **Save as draft**. If a name is
already used or saving fails, the choices stay available to correct and
retry.

Saving a definition updates the profiles linked to it, and a linked profile
that is open for editing keeps its unsaved changes. Saving changes nothing on
GitHub. Before a definition can be deleted, remove the references that use it.
Repositories and folders it is assigned to are listed when you delete it, and
it is [unassigned from them](#delete-a-profile). See
[How references resolve](profiles.md#how-references-resolve) for which entry
wins, and [Import and export](#import-and-export) for moving them between
places.

Each library has folders of its own, which work as
[folders of profiles](#organize-profiles) do: **New folder** beside the
count makes one, each folder's **Edit** menu renames or deletes it, and
selected definitions go into one with **Move to a folder**. Profiles that
reference a definition, and repositories it is assigned to, keep using it
after a move. Selections on other pages stay separate. A definition's file
is in `definitions` in your profiles folder, under its library and its
folder, such as `definitions/ruleset/Branches/main.yaml`. One kept anywhere
else shows under **Not in a folder**.

Each ruleset in the **Rulesets** library is marked **Branch**, **Tag** or
**Push** for what it applies to. **No type** marks one that sets none, only
removes a ruleset, or has a type Repotted can't read. A ruleset that sets no
type keeps the one each repository's ruleset has, and is made for branches
where the repository has no such ruleset. The buttons above the list show only
the rulesets of one type, each with how many there are. **Pushes** and
**No type** show once a ruleset has them. While one is chosen, the count says
how many of the rulesets match, folders with none of them don't show, and
**Select all** takes only what shows. Rulesets you selected before stay
selected, and the panel names them. **All** brings back the whole list, and so
does adding a ruleset or a folder that the chosen type would hide. The choice
stays in this tab until you reload the page.

### Share variables

The **Variables** library keeps values that several repositories use, such as
an Apple team ID, so you change each one in one place. Each row shows a
variable's name and value. **New variable** asks for its **Name**, which is
put in uppercase as GitHub does, and its **Value**. **File name** follows the
name until you change it. To start from a variable that a repository has,
enter its name and choose **A repository**.

In a profile's **Variables** tab, **Use a shared variable** links one, and
**New variable** adds one with a value typed in the profile. **Also save as a
shared variable** puts a new one in the library and links it. A value typed in
the profile is used instead of a linked one of the same name, once it is more
than a draft, and the linked one says so. One set to be removed from the
repository is deleted there, whatever the linked one says. In an apply's one-off edits, **Use a shared variable** copies the
value the variable has now, since the edits apply once.

An environment has **Variables** of its own, for jobs that use it. They win
over the repository's variable of the same name. In an environment's form,
**Use a shared variable** links one, **New variable here** adds one that is
only in that environment, and **Remove** takes one off the list. Click a
variable to edit it.

To give shared variables to a folder, a repository or an environment, select
them in the library, choose where under **Add to** in the panel, and click
**Add**. It adds those that aren't there yet, and says which already were.
One whose name on GitHub a different variable there has, or one you picked
before it, isn't added, and Repotted says why. You can also add them from
[a folder](#repositories) or [a repository](#a-repositorys-variables).

Removing a variable from a profile, an environment, a folder or a repository stops managing it and
leaves it on GitHub. To delete it there, open it and choose **Remove it from
the repository** or **Remove it from the environment**.

**Don't keep secrets here.** A variable is saved with your profiles and shows
in workflow logs. When a value looks like a well-known secret, such as a GitHub
token, **Save** and **Save as draft** wait until you change it or select **It
isn't a secret**. That answer holds for that value while the editor is open. A
value that is saved already isn't asked about again. An import, a capture, and
YAML you correct under **Fix the profile** ask about the values they bring too;
for a capture that stopped, use **Change** on it to answer. A one-time apply
doesn't ask about a value the Repotted App has no permission to write, since it
skips it. A name such as `APP_TOKEN` only gets a hint. When your
profiles are kept in a public repository, the library, a variable's page, and
the **New variable** form say that anyone can see the values.

#### Change a shared variable

When you save a new value for a shared variable, Repotted reads the variable
from GitHub in each repository that gets it, and asks once where to update it.
There is a row for each repository's own variable and for each environment, with
the value GitHub has now and the new one. Select the rows to write, and click
**Update N repositories**. Only that variable is written, and every other
setting stays as it is.

- A row starts selected when GitHub has the value from before the save, or the
  one Repotted last applied.
- It starts deselected when GitHub has another value, or doesn't have the
  variable yet. Select it to replace or add the value.
- One that can't be read or written says why and can't be selected: for
  instance, the Repotted App lacks a permission, or the repository is archived.
- So does one in a repository whose earlier apply failed or waits for you to
  continue it, since the update would leave that apply out of date. Settle it in
  the header's card first. An earlier update of the same variable isn't in the
  way, because the new one replaces it.

If applies to these repositories are still under way, the dialog waits for them
before it reads the values.

Below the rows, the dialog names the places that already have the new value,
and those that stay as they are because something else wins there: the
repository's own settings, a later profile, or a value typed beside the link. An
environment that isn't on GitHub yet isn't made from here: **Review apply**
opens the usual review for its repository, and closes the dialog without
updating the rows you selected. A repository that uses a profile or
variable that is missing is named too, since what it gets isn't known, and
hidden repositories that use the variable are counted.

The updates join the [queue](#queued-applies) as other applies do, and carry on
after a reload. If a value changed on GitHub since the dialog showed it, that
repository gets nothing written, and the card in the header says so. A
repository that was up to date before the save is up to date again once all of
its rows are written. If you leave a row out, or something else was still to be
applied, it keeps showing that its variables or profiles changed. **Not now**
writes nothing and leaves that note on every repository.

Changing a variable's name, or anything else besides its value, offers [the usual review](#when-a-profile-changes) instead.
A variable you rename or delete stays on GitHub under its old name.

### List secrets

A repository's workflows often need [secrets](profiles.md#secrets), such as a
signing certificate. List their names in the **Secrets** tab of a profile, of a
repository's own settings, or of one-off edits. An environment's form has
**Secrets** too, for jobs that use it.

Type a name and click **Add**, or press Enter. To add several, paste them, one a
line or with commas or spaces between: they go on the list at once. A name you
typed and didn't add goes on the list when you save, open another tab, search
the settings, or go back to the environments. One that can't be used waits in
the field. Names are
put in uppercase as GitHub does. **Remove** takes a name off the list, and in a
tab **Put back** undoes that until you save. The [actions for the whole
list](#edit-a-profile) are **Reset all**, **Remove all**, and **Put all back**.

**A profile holds names, never values.** What looks like a well-known secret,
such as a GitHub token, is refused and cleared from the field with any text
around it, and Repotted doesn't keep it. When one of several names can't be
used, the message says which by its place, and none are added. It can't tell every value from a name, so check what you add.

Nothing here deletes a secret from GitHub. A name you remove, and a secret you
never listed, stay there as they are. To delete one, use GitHub.

### Make a profile

Click **New profile** above the list, name it, and choose what it starts
from:

- **Nothing**: an empty profile, which manages nothing until you set
  something.
- **A repository**: Repotted reads the repository's settings, rulesets,
  environments, and labels as they are on GitHub now, and saves them as a
  profile. Capturing only reads from GitHub, and
  [goes on in the background](#captures) once you click **Capture**. If GitHub
  refused to show the capture some settings, the new profile's page says how many; **Show** lists them and what would let
  Repotted read them, such as a permission of the Repotted App or a payment
  method on file. When a permission of the App would, **Review on GitHub**
  opens the App's installation settings, where an owner accepts it.

When there are folders, **Folder** chooses which one the profile goes in, and
**None** keeps it out of them. **New ruleset** and the
other libraries offer only the folders inside that library, and **None**
puts the new item in the library itself, such as `definitions/ruleset`. Under
**For repositories owned by**, choose **Personal accounts**,
**Organizations**, or **Any owner**. A captured profile has the repository's
owner type, and one that duplicates a saved file keeps that file's type, which
you can change once it is created.
[Owner type](profiles.md#owner-type) describes what each type takes.

Repotted never replaces a profile that is already there, whatever the case of
its name.

### Edit a profile

A profile with valid YAML syntax opens in the settings, even if its
configuration is invalid. Errors appear on the affected fields or areas and
in the save problems list. The notice above the settings lists each error by
the setting or entry it is in, as **Wiki in Repository**, and each name goes
to that setting, as **Go to it** does. Correct the values in the forms, or use **Remove
invalid configuration** for a malformed area, such as an `extends` line,
which a profile can't have. For a reusable definition that is gone, it
removes the profile's link to that one and keeps the others. For a shared
variable that is gone from an environment, **Take out this link** does the
same and keeps the rest of the environment. Errors in a
reusable definition it references name the file to open. Unknown keys are ignored on load and removed from this file
when saving. Saving also sets a ruleset bypass actor ID that GitHub ignores,
such as an organization owner's, to the one GitHub keeps, and the preview
names each ruleset this changes. **Save** is available for removing unknown
keys alone; loading changes no files. **Save** checks the corrected profile
and what it references before writing.

If the YAML syntax is invalid, the page offers **Profile YAML** under **Fix
the profile**. Correct the syntax there; **Save** stays off until the YAML
can be read. Saving removes unknown keys, sets bypass actor IDs GitHub ignores
to the ones it keeps, keeps known invalid values for correction, and opens its
settings, where configuration errors can be corrected. If the saved file changes before your
save, Repotted refuses to replace it and keeps your corrections. Copy them
before using **Reload**, which discards unsaved changes and reads the saved
file again.

Corrections stay in this tab while you visit another profile or page, and
the profile is marked **Not saved**. They count as unsaved when changing
where profiles are kept or signing out. Reloading or closing the browser tab
loses corrections you haven't saved. Setting changes made before a profile
became invalid stay unsaved too and return to its settings after repair.

Open a profile to edit it. Its tabs follow the parts of a repository's
setup: **Repository**, **Merge**, **Actions**, **Security**, **Pages**,
**Actions policies**, **Rulesets**, **Environments**, **Variables**, **Secrets**, and **Labels**. A
setting's own options sit indented under it. Names and numbers are typed in a
box; until what you type is valid, the page says what's wrong and won't save,
and **Reset** beside the setting puts it back. A box checks what you type by
the same rules a profile file follows, so a branch name with a space in it, or
two dots in a row, is refused as you type, as are an environment's branch and
tag patterns that git wouldn't take.

While something holds Save back, the bar says how many things, as **2 things
to fix**, and each tab with one shows a count. The count opens a list of each
thing, with where it is and why. **Go to it** opens its tab, or its ruleset,
environment, variable, secret, or label, and puts you in the box, which pulses twice so you can
find it. With reduced motion turned on in your system settings, it is
outlined for a moment instead. **Reset** puts that one back,
and **Reset all**, with more than one, puts them all back. A setting hidden
because of the one above it, such as **Open pull requests allowed** with
**Pull requests** set to **Off**, can't be gone to, so the list offers only
**Reset** for it, and the setting that hides it says so too. When the changes
together can't make a valid profile, the list says why, and **Reset** in the
bar puts the profile back as it was saved.

Under the profile's name, the page says who it is for: personal accounts,
organizations, or any owner. A profile for personal accounts hides the
settings and choices only organizations have, and says how many. A profile
for any owner shows them all and marks each one that only organizations, or
only organizations on GitHub Enterprise Cloud, have; a profile for
organizations marks the Enterprise Cloud ones. **Change** beside it
picks another [owner type](profiles.md#owner-type). Before anything is
written, it lists what the profile sets that the new type doesn't have, since
changing the type stops the profile managing those. It waits until you have
saved or reset your changes. When the type comes from a reusable definition
the profile references, change it in that definition.

**Find a setting** above the tabs searches every settings tab at once. Type
part of a setting's name, its key in a profile such as `allow_squash_merge`,
or a word people know it by, such as "dco" for sign-off. **Managed** shows
only the settings that have a value once you save, from the file or, in an
apply's edits, from a profile it starts from, **Not saved yet** only those with a change you haven't saved,
and **Drafts**, on a profile with a draft, only those in it. The settings
found show in place of the tabs, each under its tab's and group's name, and
stay while you edit them, until you save or search again. **Show every
setting** goes back to the tabs. Rulesets, environments, variables, secrets, and labels are not
searched; they stay on their own tabs.

A profile manages only what it names. A setting that says **Not managed**
keeps whatever value each repository has. In an apply's edits, each setting
says which profile it comes from, and setting it here overrides that profile
for the apply. To stop setting a value here, click **Remove** beside it; in
an apply's edits, the profile's value applies again.

Each group of settings, such as **Code scanning**, has **Reset all** beside
its heading while any of its settings has a change you haven't saved, and
**Remove all** while the profile itself sets any of them. Each says how many
settings it changes. **Remove all** also counts the settings GitHub hides
for the value of one above them, which have no **Remove** of their own;
settings a profile an apply starts from sets aren't counted. Neither saves anything, and
**Undo** in the confirmation brings back exactly what was there. This
confirmation has no countdown: it stays until you dismiss it, change anything
else, save, reset, or leave the profile, or the profile is read again after a
sync. On a phone the actions sit beside the group's heading and wrap when
needed, above its description. Among the settings **Find a setting** finds,
**Reset all** and **Remove all** sit above the groups instead and change only
the settings found, not one shown only for an option found under it.

**Reset** in the save bar puts the whole profile back as saved, and says how
many unsaved changes it discarded, with **Undo** in the same kind of
confirmation to bring them back.

Options that GitHub only offers with a certain value of the setting above
them follow that setting, and so do the options under them. Where GitHub
hides them, the tab does too. With **Actions** set to **Off**, for example,
**Allowed actions** and the options under it are hidden. Where GitHub greys
them out, they stay in place, can't be changed, and say which setting turns
them off. Applying skips these settings, and saving removes them from the
edited file.

Choosing a value that turns off settings the profile sets asks first. A
question opens under the setting, such as **Remove 2 settings?**, and lists
the settings it turns off, which are highlighted below it. Click **Remove**
to choose the value, or **Cancel** to keep the one it had. Any other change
withdraws the question. Afterwards the setting lists the ones that saving
removes, with **Undo** while the change isn't saved. Only settings the open
profile's own file names count. In an apply's edits, the question is **Skip**, and it counts every
setting with a value, since the apply skips them.

On the **Actions** tab, with **Allowed actions** set to **Selected**,
**Allowed action patterns** takes one pattern a line, such as `octo-org/*`,
and a pattern that starts with `!` blocks what it matches. Under the box,
each pattern has what it matches on GitHub beside it, a moment after you stop
typing: the repository, with the folder and the tag, branch, or commit the
pattern names, or the owner for a pattern such as `octo-org/*`. A line is
marked when the repository has no such tag or branch, has no such folder, or
isn't one you can see, which is how a misspelled name shows. A pattern with a
wildcard in the owner can't be checked. Each pattern whose repository or
owner GitHub found is a link to it, which opens in a new tab. The line under
them counts how they came out. The checks only inform: a profile saves and
applies with any pattern GitHub accepts. When GitHub can't be reached, or its
limit is reached, the line says so. **Check again** asks GitHub about every line
again, such as after you make the repository or push the tag. Once some
patterns match nothing, because GitHub found no such owner or repository that
you can see, or refuses the pattern, **Remove those matching nothing** takes
them off the list together, with **Undo**. A private repository you can't see
counts as matching nothing, so check those lines before you save. The list
it leaves has no blank lines, and each pattern is trimmed.

**Find an action on GitHub**, under the patterns, searches GitHub for
repositories by name or description, a moment after you stop typing or when
you press Enter. Each one found is a link to its repository, which opens in a
new tab, and says how many stars it has and whether it has an action file at
its top. **Add** puts `owner/name@*` on a new line of the list, which allows
every action in that repository at any version; edit the line to narrow it.
Escape puts the results away.

On the **Pages** tab, **Take the site down** deletes the Pages site on each
repository that follows the profile. Choosing it takes out the profile's
other Pages settings, and setting any of them takes it out again.

The bar under the settings saves them. **Save** writes your changes to the
profile. Only the settings you changed are written. When profiles are kept on
GitHub, they are [saved there in the background](#saves-to-github), where a
change made elsewhere to another setting stays. If the changes can't make a valid profile, such as one with every
merge method off, the bar's list of things to fix says why and **Save** waits. **Reset** in the bar
puts the whole profile back as it was saved.

Once **Save** or **Save as draft** goes through, the profile closes and the
list comes back, or the library's list for a shared definition. A save that
repairs the profile, saves changed references, or makes a new reusable
definition keeps it open, since the editing goes on from there.

**Save as draft** keeps your changes in the profile without applying them:
a [draft](profiles.md#drafts) is saved, and synced when profiles are kept on
GitHub, but plans leave it out. A draft can be unfinished, so **Save as
draft** needs only that each new ruleset, environment, variable, secret, or label has a name
of its own, and an answer about any value that
[looks like a secret](#share-variables). A profile with a draft says so above its tabs, with how many
changes the draft holds and what stops any of them from applying. The
profile opens on its draft: each setting, ruleset, environment, variable, secret, and label in
it is marked **Draft**, and a setting says what applies now.

**Save** applies the whole draft together with your unsaved changes, so it
waits until the draft is valid. **Preview** shows what saving would change
first: the profile as it applies now against the profile as it would apply,
with a minus beside each line that goes and a plus beside each that comes in. You can save from there. The preview closes if the profile changes under it, as when a sync brings in a change. To take one change out of a draft, set it
back to what applies and save either way. **Discard draft** takes the whole
draft out and leaves what applies; it asks first, and waits until you have
saved or reset any other changes.

Changes you haven't saved stay while you look at another profile, which is
marked **Not saved** in the list. Moving your profiles to another place waits
until you save or reset them, and the browser asks before a reload or a
closed tab discards them. Deleting a profile discards its unsaved changes,
and so does a sync that finds the profile deleted or renamed on GitHub.
The browser also asks in the moment after any change to your profiles,
while it is still storing that change.

**Rulesets**, **Environments**, **Variables**, and **Labels** each list what the profile
names, with **New ruleset**, **New environment**, **New variable**, or **New label**. Each
ruleset is marked with its type, as in the
[**Rulesets** library](#shared-definitions). Click one to open it. Its form
changes only what you edit, so anything it doesn't
show, such as the merge methods a pull request rule allows or a rule the form
has no box for, stays as the profile's file has it. Required reviewers can
be kept as the file has them or cleared. **Leave it to GitHub** clears a choice, so each
repository keeps its own. Choose **Manage it**, or **Remove it from the
repository** to delete it from each repository that follows the profile.
Removing keeps what the entry had, in case you choose **Manage it** again
before saving. **Take out of profile** stops the profile from managing it at
all; **Put it back** in the list undoes that before you save. **Secrets** has no
forms, only [a list of names](#list-secrets).

Under **New Actions policy**, **New ruleset**, **New environment**, **New variable**, or **New label**, **Reset all**
puts every entry in the list with a change you haven't saved back as it was,
**Take out all** takes out every entry the profile names, along with new
ones, and **Put all back** puts back every entry that is taken out. An entry
from a reusable definition, or from a profile an apply starts from, can't be
taken out. As with a group of settings, each
says how many it changes, and **Undo** brings the list back as it was.
Select entries with the box beside each, or **Select all**, and the actions
change only those: **Reset**, **Take out**, and **Put back**. **Deselect
all** brings back the actions for the whole list. Selecting changes nothing
in the profile, and a save or a fresh read after a sync clears it.

A ruleset's **Bypass list** says who can skip its rules. Until you choose
**Manage the bypass list**, each repository keeps its own. Once it is
managed, each repository has exactly the listed ones, and an empty list means
nobody bypasses. **Add bypass** adds the **Repository admin**, **Maintain**,
or **Write** role, **Deploy keys**, or a **GitHub App** by the name in its
address, such as `dependabot` for `github.com/apps/dependabot`, or by its ID.
Applying to one repository takes an app by its ID only. Unless the profile is
for personal repositories, the menu also offers **Organization admin**, and a
team or a custom role by its ID. Each one bypasses **Always** or on **Pull
requests only**, and GitHub records each bypass, or is **Exempt**, which skips
the rules without recording one. Pull requests only works in a branch ruleset
and not for deploy keys, and a profile that sets it there can't be saved
until you choose another mode. When the profile leaves the ruleset's target
to each repository, it works only where that repository's ruleset targets
branches. A list that names someone twice can't be saved either. Select
several to set their mode or remove them together, or choose **Remove all**.
**Leave it to GitHub** stops managing the list.

Until you select a rule, a ruleset leaves each repository's rules as they are.
Once any rule is selected, the ruleset has exactly the selected rules, and
applying removes every other rule it has on a repository. That still holds
once a profile saved with rules has the last one deselected: applying then
removes them all. The form says which holds. **Leave its rules to GitHub**
goes back to leaving them alone.

Each option of a pull request or status check rule, such as **Require review
from code owners**, is **On**, **Off**, or not set, as every rule starts out.
One that isn't set keeps what a repository's ruleset has, and is off where
applying adds the rule. **Leave it to GitHub** goes back to not set.

A ruleset's **Include** and **Exclude** are options you can select together.
**Include** offers **Default branch** (each repository's own default),
**All branches** (or **All tags** in a tag ruleset), and **Branches by
pattern** (or **Tags by pattern**), which shows a box for the patterns, one a
line. **Exclude** offers **Default branch** and the patterns. A pattern
starts with `refs/heads/` for a branch or `refs/tags/` for a tag, as in
`refs/heads/release/*`. When GitHub would refuse a pattern or it would match
nothing, the form says why, and the ruleset can't be saved until you correct
it. Deselecting the pattern option clears its patterns. A push ruleset has no
branch or tag targets, so its form shows none. An option the ruleset doesn't
offer, such as the default branch in a tag ruleset, still shows while the
ruleset names it, so you can deselect it.

An environment that deploys from **Chosen branches and tags** takes
**Branch patterns** and **Tag patterns**, one a line.

A ruleset, environment, variable, or label is saved whole. If it changed elsewhere
since you edited it, such as in a sync with GitHub, the page says so and
doesn't save over that change: **Keep mine** saves your version over it, and
**Reset** shows the new one.

GitHub knows rulesets, environments, and variables by name. If you rename one, applying
the profile creates a new one with the new name and leaves the old one on the
repository, and the form says so. You can rename only an entry that this
file names on its own; one from a reusable definition, or from a profile an
apply starts from, keeps its name, and changing it here overrides that one.

In a label's form, pick one of GitHub's colors or type six hex digits; an
empty color leaves each repository's own. An empty description clears each
repository's description, and **Leave each repository's own description**
leaves it alone. **Renamed from** lists old names, one per line: a repository
that has one of them and not the label has it renamed, so issues and pull
requests keep the label. When you rename a label, **Rename it on GitHub too**
adds its old name there. See [Labels](profiles.md#labels) for what apply does
with renames.

Topics, custom properties, and autolinks are
not edited here yet. A profile keeps those it has, and reviews show what
they change.

A problem already saved in a draft offers **Go to it**. **Reset** only
resets unsaved edits; edit that draft entry or use **Discard draft**.

### Import and export

**Export** on a profile's page, or on a definition's, downloads its saved
file. A profile's file includes each Actions policy, ruleset, and
environment it uses from a library, and each shared variable it or an
environment uses, so it imports where those definitions aren't. A reusable
environment's file includes its shared variables too.

**Import** beside **New profile**, and beside **New Actions policy**,
**New ruleset**, **New environment**, and **New variable** in each library, takes a YAML
file that **Export** made, or one you wrote. **Import** in **Rulesets**
also takes a ruleset that GitHub's **Export ruleset** downloaded, as
JSON. Each page takes only its own kind of file.

When a profile includes reusable definitions, Repotted lists them and
asks how to keep them:

- **Save as reusable**: each goes to its library, and the profile uses it
  from there. A definition of the same name with the same settings is
  used instead of a copy. One with other settings needs another name,
  which you enter there.
- **Keep in the profile**: their settings are written into the profile,
  and nothing is added to the libraries. A definition for one owner type
  makes the profile for that type, as using it did.

The file then opens on its own page, marked **Not saved yet**, with the
usual settings and their problems. Choose its **Name** and change anything
you want. **Folder** shows when there are folders to choose from, and starts
on **None**. **Save** adds it, with any drafts it has applying, as **Save**
does on any profile. **Save as draft** adds it with your changes kept as a
draft and its own drafts left as drafts. Either returns to the list it was
imported from. Nothing is added until then, and leaving the page asks before
it discards the import. Repotted never replaces a file that is already there.
You don't wait for GitHub after **Save**: the import is listed at once and
[saved to GitHub in the background](#saves-to-github).

#### Choose for whoever imports the file

A profile's file can select **Save as reusable** or **Keep in the profile**
itself, with a top-level `keep_bundled` set to `reusable` or `inside`. The
question then starts on that choice, marked **Selected by the import file**,
and you can still change it. Without it, **Save as reusable** is selected.

```yaml
keep_bundled: reusable
references:
  rulesets:
    - ../definitions/ruleset/Main.yaml
bundled:
  ../definitions/ruleset/Main.yaml:
    kind: ruleset
    rulesets:
      - name: Main
        enforcement: active
```

Any other value is refused. In a file that includes no reusable definitions,
`keep_bundled` does nothing. It is only for the import: the saved profile
doesn't have it, and **Export** doesn't add it.

### Import settings once

**Import** under **Change settings once**, on a repository's panel or on
the panel for selected repositories, applies a file once without adding
anything to your profiles or libraries. It takes any file the other
**Import** buttons take: a profile, an Actions policy, a ruleset, an
environment, a variable, or a ruleset that GitHub exported.

The file's settings open as the apply's one-off edits, under a note naming
the file, and the apply goes on as any change of settings once does. A
profile's included definitions are written in, whatever its `keep_bundled`
says. Its drafts are left out, as every apply leaves drafts out. A file that
names reusable definitions it doesn't include, whose settings aren't valid, or
that is a definition setting more than its own section, is refused before the
apply starts, with why. A file for one owner type, such as an organization
profile, fails its review on a repository of the other type.

### Delete a profile

Open the profile and click **Delete profile**, or select profiles in the list
and click **Delete** in the panel. Repotted asks first, naming the files. A profile in the browser can't be brought
back. When your profiles are kept on GitHub, the deletion is one commit, so
the repository's history keeps the files as they were at the last sync.

When a profile is assigned to repositories or folders, the question lists
them, and **Unassign and delete** takes the profile off all of them as it
deletes it. When your profiles are kept on GitHub, both are in the same
commit. If GitHub can't be reached or refuses the commit, nothing is deleted
or unassigned, and the card in the header
[says why](#moves-and-deletes-on-github). Settings that were already applied to the
repositories stay as they are.

If the profile was assigned to anything else since the question opened, nothing is
deleted. For profiles kept in the browser or in a folder, the question says so and
lists it, so you can agree again. For profiles kept on GitHub, the question has
closed by then, so the card says so: check the list, then delete again. The same
goes for a profile that changed on GitHub, or in the folder on your computer,
since your list was last read. The new version is brought in, so you can look at
it before you delete it.

### Keep profiles on GitHub

Profiles are kept in your browser at first, where only that browser has
them, and clearing the site's data deletes them. To have them follow you to
any browser, keep them in a GitHub repository instead: a new one that
[Repotted creates](#create-a-repository-for-your-profiles), or one you have. For
one you have, click **Use a GitHub repository…** in [Settings](#settings), name the
repository, and optionally a folder in it. An empty repository works: select
the box that adds the profiles from this browser to start it with them. In a
repository that already has profiles, one whose name is taken there is left out,
and stays in this browser. The same goes for a reusable item, so a profile
added this way that uses one of a taken name uses the repository's version of
it from then on. The Repotted
App must be installed on the repository with the Contents permission. Under a
public repository's name, the form reminds you that anyone can read what is in it.

From then on, [**Sync**](#sync-and-refresh), at the top of every page, brings
in changes made elsewhere and commits yours to the repository's default branch.
If the same setting of a profile changed both in the browser and on GitHub since the last sync, a
banner asks which version to keep: **Keep mine** commits yours, and **Use
GitHub's** takes the repository's. Changes that don't clash are kept from both
where they fit together. If a sync fails, a banner on the
**Profiles** page says why, and Settings says so too. A ruleset that requires
pull requests on that branch, for example, refuses the commit unless you or the
Repotted App can bypass it.

The browser keeps a copy of the repository's profiles, so they are there when
you come back. Profiles belong to the browser, so anyone who signs in to
Repotted on it sees them; on a shared computer, use a private window or keep
none there. **Use this browser** in Settings goes back to profiles kept in
the browser alone; the repository keeps every profile it has.

### Create a repository for your profiles

In [Settings](#settings), click **Create a repository…**, give the repository
a name, and choose who can see it:

- **Private**, which is picked at first: only you and the people you invite
  can read it. On GitHub's free plan, a private repository can't have the
  rulesets of the
  [default settings](#default-settings-for-the-config-repository).
- **Public**: anyone can read everything in it: your profiles, the values of
  your variables, and the names of your secrets.

The box that adds the profiles you have now starts selected. Repository
folders, hidden repositories, and assigned profiles don't come along: they
stay where your profiles are now. Nothing is
created until you click **Create private repository** or **Create public
repository**. Repotted then creates it, empty, in your own GitHub account, and
keeps your profiles in its root. To use an organization's repository or a
folder, create the repository on GitHub and click **Use a GitHub repository…**
instead.

Creating one needs no more than the permissions the Repotted App already has.
The App has to be installed on your own account, and GitHub gives it access to
each repository it creates, even when you installed it on selected
repositories only. When something goes wrong:

- **You already have a repository of that name:** nothing is created. Choose
  another name, or click **Use that repository…**.
- **The repository is created, but your profiles couldn't be put in it:**
  Settings says why and keeps the new repository there until you
  reload. **Try again** goes on with it and never creates a second one. After **Not
  now** or a reload, connect it with **Use a GitHub repository…**.
- **GitHub didn't confirm it:** the repository may be there. Try again with
  the same name; if it is, Repotted says so, creates nothing, and offers to
  use it.

### Find your config repository from a new browser

While profiles are kept in a repository, Repotted marks it as your config
repository: it adds the `repotted-config` topic, keeping the repository's
other topics, and commits a `.repotted.json` file at its root that names the
profiles folder, such as `{ "folder": "profiles" }`. Moving the profiles to
the browser, a folder on this computer, or another repository takes the
topic off the old one; its `.repotted.json` stays and does nothing without
the topic. If GitHub refuses the topic or the file, Settings says why until
you reload, and a new browser won't find the repository by itself. To try
again, click **Change repository…** in Settings, then **Use this repository**.

A browser that has never chosen where to keep profiles looks for the topic
when your repository list first loads:

- **One repository has it, and the browser holds no profiles:** Repotted
  uses it straight away, in the folder `.repotted.json` names, and a
  confirmation says so.
- **The browser already holds profiles, or several repositories have it:**
  a notice above the page asks which repository to use. Pick one, select the box to add
  the browser's profiles to it if you like, and click **Use this
  repository**. **Keep profiles in this browser** answers for good, so later
  visits don't ask; **Not now** hides the notice until your next visit.
- **Its `.repotted.json` is missing, can't be read, or names no folder
  Repotted can use:** the notice asks for the folder, as **Use a GitHub
  repository…** does.
- **No repository has it:** nothing changes.

A browser that has chosen, even to keep profiles in itself, never moves them
by the topic. An archived repository isn't offered. A profile that sets
`repository.topics` replaces every topic when it is applied, so a profile
applied to your config repository should list `repotted-config` too.

### Default settings for the config repository

Repotted has default settings for a personal repository that keeps your
profiles. They stop the default branch from being deleted or force pushed,
and turn off what Repotted doesn't use there: Actions, issues, projects, the
wiki, discussions, and GitHub Pages. Should Actions be turned on again,
workflows get a read-only token by default and can't approve pull requests.

Pull requests stay as they are, so a change to your profiles, such as one an
agent makes, can still come as one that you [preview](#preview-a-branch). They
are never required, so syncs still commit straight to the branch.

Right after you create a repository, or pick a personal one in **Use a GitHub
repository…**, Settings offers them above the list, when the repository doesn't
already have them all. Click **Review changes…** to see each change before you apply it, or
**Not now** to hide the offer.

While profiles are kept in a personal repository, the **Default repository
settings** row in Settings says **Applied**, or how many changes are left to
review, and how many [secrets](#list-secrets) its own settings list are missing
or hold a [filler value](#use-a-filler-value).
**Apply default repository settings…** opens the review, which also asks for
those; nothing is written before you apply it. If the check fails, the row says why, with
**Check again**. A newer Repotted can add to the defaults, and the row then
shows what is left to review.

A private repository on GitHub's free plan can't have rulesets, so there the
defaults leave the default branch as it is and do the rest, and the row says
so. It also says when the Repotted App may not read a setting. A
repository owned by an organization is offered no defaults yet, and
neither is one you aren't an admin of, since only an admin can change these
settings.

#### Change the defaults

Click **Edit** in the row to change them, such as to keep the wiki on or add a
ruleset. The page shows every setting, with **From Repotted defaults.yaml**
under each that Repotted sets. What you change is saved as the
[repository's own settings](#give-a-repository-its-own-settings), and only what
you change, so a default that a newer Repotted adds or changes still reaches
you. Review an apply to change the repository.

**Reset…** goes back to Repotted's defaults. It removes everything in the
repository's own settings, including what you added from the Repositories page.

The defaults come first, then any profiles the repository or its folder uses,
and its own settings last. A later one wins, so the defaults leave alone what
your profiles set. An apply from the Repositories page applies the profiles
and own settings without the defaults, so with **Full section ownership** of
rulesets it deletes the ones the defaults added.

If a ruleset you add would refuse the commits that syncs make straight to the
default branch, such as one that requires pull requests, the row names it. You
can apply it all the same, but your profiles then can't sync until you change
it or give yourself a bypass.

#### What GitHub keeps when a feature goes off

If you use one of these features there, the review shows it going from **On**
to **Off**, or a Pages site being removed. **Leave out** keeps it for one
apply, and **Edit** in Settings keeps it for good. Turning a feature off does
this to what it holds:

- **Issues and the wiki:** GitHub hides them, and they come back when you turn
  the feature on again.
- **Projects:** the repository's **Projects** tab goes, and the projects stay
  in your account.
- **Discussions:** they can't be reached while the feature is off. GitHub's
  docs don't say whether they come back, so check any you want to keep first.
- **Actions:** no workflow runs, and the workflow files stay. A pull request
  that needs a check from a workflow can't be merged.
- **Pages:** the site goes offline and its settings, such as a custom domain,
  are deleted. The files it was built from stay, but you'd have to set the site
  up again.

### Preview a branch

When your profiles are kept on GitHub, you can see what a branch of the
repository would change before it is merged, such as a branch an agent pushed
for a pull request. Click **Preview** above the profile list and pick a
branch, or type its name. The address of a preview is
`/profiles?preview=<branch>`, so a link to it opens the same preview.

The preview lays the branch's changes over your profiles and lists each
profile that would apply something different: one the branch adds, deletes,
moves, or changes, and one whose own file is the same but a reusable
definition it references changes, marked **Changed by a shared definition**.
Each row shows the value on the default branch and on the branch, and names
the definition it comes from. An entry the branch marks `absent: true` shows
as deleted from repositories. **Show YAML** shows the
file's own lines that change, and **Compare with a repository** compares
the branch's version of a profile with a repository, as
[Compare a repository with a profile](#compare-a-repository-with-a-profile)
does.

Previewing only reads from GitHub: nothing is saved, synced, or kept in the
browser. **Refresh** reads the branch again, and **Exit preview** goes back to
your profiles. Only what the branch itself changes counts, as in a pull
request, and it is laid over the profiles in your browser. So a banner says
when those differ from the default branch: when profiles have changes that
aren't synced, which the preview would show as undone by the branch, and when
the profiles are older than the default branch. Click **Sync** at the top, then
**Refresh** in the preview, to leave both out. A banner also says when the
branch is behind the default branch, where a profile both changed shows as the
branch has it. A profile on the branch that references a file outside the
profiles folder doesn't load. Changes the branch makes to hidden repositories
and folders aren't shown.

### Keep profiles in a folder on this computer

In Chrome, Edge, and other Chromium browsers, profiles can be files in a
folder on your computer, where other tools, such as the `repotted` command
or Git, can read and change them. In [Settings](#settings), click **Choose a
folder…** and pick the folder; select the box first to add the profiles kept
now beside the folder's own. Pick a folder that holds only profiles: Repotted
reads every `.yaml` and `.yml` file in it and its subfolders as a profile.
Other browsers can't give a site a folder, and Settings says so in place of
the button.

Repotted syncs with the folder when it opens, when you click **Sync**, and
each time you save, make, or delete a profile. A profile changed in the
folder shows up in Repotted, and one changed in both since the last sync
asks which version to keep: **Keep mine** or **Use the folder's**. Only
profile files sync, those ending in `.yaml` or `.yml`; Repotted leaves
hidden files and folders and every other file alone.

A profile whose name differs only in case from a file in the folder, such
as `team.yaml` beside `Team.yaml`, is never written there, since some
computers take the two names for one file. It shows as changed in both
places until you click **Use the folder's**, which removes yours.

The browser may ask again on a later visit before a site uses a folder.
Until you click **Allow access** and agree, Repotted shows the profiles as
they were at the last sync and changes nothing in the folder. What you save
meanwhile stays in the browser and goes to the folder at the next sync. If
you choose the folder again, or another one, those changes go with you: a
profile that differs from the folder's asks which version to keep.

**Use this browser** in Settings goes back to profiles kept in the browser
alone; the folder keeps every profile it has. It waits, as does moving to a
GitHub repository, while the folder lacks changes made here.

## Settings

**Settings**, in the account menu at the top right, holds what applies to the
whole app in this browser.

**Account** shows who you're signed in as, with **Add repositories** and
**Sign out**. When a profile has unsaved changes, **Sign out** asks first: **Save and
sign out**, **Discard and sign out**, or **Stay signed in**, since signing
out discards changes that aren't saved. A profile with a draft, or with a
value that isn't valid, is saved from its own page, so the question stays
and says so. If the changes are saved but a sync didn't finish, it asks once
more before signing out. While the [queue](#queued-applies) is writing to
GitHub, **Sign out** does nothing but say so; press it again once it has
finished. **Profiles** shows where your profiles are kept and how the
last sync went, with the buttons that move them to a GitHub repository, new or
not, or back to the browser. When they're kept in a GitHub repository, **Open on
GitHub** opens that repository in a new tab. While they are kept in a personal repository, it also says
whether that repository has the
[default settings](#default-settings-for-the-config-repository).

**About Repotted**, below **Profiles**, links to Repotted's source repository.
**View on GitHub** opens it in a new tab, where you can browse the code,
report an issue, or contribute.
