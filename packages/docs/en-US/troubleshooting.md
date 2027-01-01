---
title: Troubleshooting
summary: Common problems and messages, what causes them, and how to fix them.
---

## A repository isn't in the list

- Install the Repotted App on it with **Add repositories**, then click **Sync**
  or **Refresh**.
- Check that you're an administrator of it. Repotted lists no others.
- Look for a filter, a hidden owner, or **Show hidden** above the list. Archived
  repositories start out hidden.

## A change says that it needs access

GitHub wouldn't let Repotted make that change. Either the Repotted App hasn't
been given the permission it names, or you aren't an administrator of the
repository. Click **Review App access**, or **Install the App** if it isn't
installed there, have an owner accept the permission, and click **Review
again**. Or leave the change out, and apply the rest.

When Repotted starts to need a new permission, GitHub asks the owner of each
account or organization to accept it. Until then, the **Repositories** page
names the owner and what's missing, and settings that need it are turned off
while you edit an apply. **Review on GitHub** opens the page where an owner can
accept it.

## GitHub refused a change that looked fine

Some limits show only when a change is made. The most common are:

- An organization's own policy forbids the setting.
- The feature needs a paid plan, or a payment method on the account.

What was written before the refusal stays. Leave the refused change out, and
review again to apply the rest.

What Repotted knows beforehand, it leaves out by itself. The review then has a
note that starts with **Skipped**, such as for rulesets on a private repository
on GitHub's free plan.

## It says that the repository changed since the review

Someone, or something, changed a setting between your review and your click.
Nothing was written. If the page shows a new review, look at it and apply that.
Otherwise click **Review again**, or open the repository and start a new apply.

## A row still says that its profile changed

An apply that left something out or had one-off edits doesn't count as complete.
Review an apply again and apply all of it. If there's nothing to change, click
**Mark as applied**.

If you never want that change on this repository, give the repository [own
settings](assigning.md#settings-for-one-repository-only) that say so.

## A setting in a profile doesn't take effect

Another of the repository's profiles, or its own settings, sets it too and wins.
The review shows the setting grayed out, and says what decides it. Change it
there, or change [the order](assigning.md#which-value-wins).

## An apply changed a setting back

Someone changed it on GitHub by hand, and a profile sets it to something else.
If the new value is right, change it in the profile, or in the repository's own
settings.

## The card at the top is red

Something couldn't be written to GitHub. Click the card to see what and why.

- If GitHub couldn't be reached, **Try again** is enough.
- If the commit was refused, a ruleset on your config repository probably
  requires pull requests. Let yourself bypass it.
- If it says **Changed both here and on GitHub**, click **Choose a version**. On
  the **Profiles** page, pick **Keep mine** or **Use GitHub's**, which covers
  every profile named there. To keep both, duplicate yours under another name
  first.
- If it's under **Repository list**, keep the tab open until it's saved. Those
  changes are lost with the tab.

## My profiles are gone

Profiles kept in a browser are only there: not in your other browsers, and not
after you clear the site's data. If you keep them in a GitHub repository and
this browser didn't find it, connect it with **Use a GitHub repository…** in
**Settings**.

To keep it from happening again, [keep them on
GitHub](keeping-profiles.md#create-a-repository-for-them).

## It says that Repotted is open in another tab

Repotted works in one tab at a time. Go on in the other one, or close it and
click **Reload**.

## GitHub's rate limit is used up

Repotted says when you can go on, if GitHub tells it. Nothing is lost while you
wait, but an apply that it stopped doesn't go on by itself. When the time is up,
click **Review again** on the apply's page, or, if you left that page, **Try
again** in the card at the top.
