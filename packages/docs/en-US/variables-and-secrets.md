---
title: Variables and secrets
summary: >-
  Manage the values of GitHub Actions variables, list the secrets a repository
  needs, and set missing ones.
---

Repotted keeps the name and the value of a variable, but only the name of a
secret.

## Share a variable

A variable on the **Variables** page can be added to folders, repositories, and
reusable environments, with **Add to**, or linked in a profile, with **Use a
shared variable** on its **Variables** tab. Then review and apply, as for a
profile.

## Change its value everywhere

Open the shared variable, change its value, and save. Repotted looks up each
repository and environment that gets it, and shows the value there now beside
the new one. Select where to write it, and click **Update N repositories**. Only
that variable is written. Repositories of owners you don't show aren't included,
nor are hidden ones unless **Show hidden** is on.

A place where someone set another value on GitHub starts deselected, so you
don't overwrite it by accident. So does a place that doesn't have the variable
yet: select it to add it there. A row you can't select says why.

## See which value a repository gets

A repository's panel lists its variables with the value that wins and where it
comes from. The repository's own settings win over variables you add to it, and
those win over its profiles and its folder.

**Show variables only on GitHub** reads the ones that nothing in Repotted sets.
**Make shared** beside one starts a shared variable from it.

## Stop using a variable

Taking a variable out of a profile, folder, or repository leaves it on GitHub,
unless the repository has [full section
ownership](assigning.md#delete-what-the-profiles-dont-list) of variables: then
the next apply deletes it.

To delete it yourself, open the **Variables** tab of a profile. If the variable
isn't typed there, click **New variable** and enter its name. Choose **Remove it
from the repository**, save, and apply. That deletes it from every repository
that uses the profile.

## List the secrets a repository needs

On the **Secrets** tab of a profile, type the names of the secrets that its
repositories need. An environment has a list of its own. From then on, each
review says which ones are missing on GitHub.

For a secret that only one repository needs, use **List the secrets it needs**
in its panel.

Taking a name off the list doesn't delete the secret. Repotted never deletes
one, except along with an environment that you delete.

## Enter their values

Each listed secret has a line in the review: at the end for one repository, and
under **Secrets** near the top for several. A missing one, marked **Missing**,
has an open field. For one that's set, you see when, and **Change** replaces it.
GitHub can't bring back a value you replaced. You can leave any field empty, and
the rest still applies.

The value stays in this tab until it's written. Your browser encrypts it for
GitHub, and Repotted saves it nowhere. That's also why it's lost if you close
the tab first.

When you apply to several repositories, you enter each secret once, and select
which repositories get it. **Separate values** gives each its own field.

## When you don't have the value yet

You can leave the field empty. The secret stays missing, and later reviews ask
again. That's the safer choice.

If something needs the secret to exist, select **Use a filler value for now**.
Repotted sets it to the text `REPOTTED_FILLER_REPLACE_ME`, marks it **Filler
value**, and goes on asking for the real one. Workflows that check only whether
the secret is empty will run with the filler. Filler never replaces a value
that's there.

## Who can see the names and values

Whoever can read your [config repository](keeping-profiles.md) can read the
values of variables and the names of secrets in it. If it's public, that's
everyone. Repotted reminds you on the pages where it matters.
