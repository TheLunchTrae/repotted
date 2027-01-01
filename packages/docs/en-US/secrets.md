---
title: Secrets
summary: >-
  Repotted saves the names of the secrets that repositories need, never their
  values, and asks for the missing ones when you apply.
---

A name listed in a profile says that its repositories need that secret, and each
[review](applying.md) says where it's missing.

## Where you can list a name

- **In a profile**, on its **Secrets** tab, for every repository that uses it.
- **In an environment**, for the secrets of that environment. In a [reusable
  environment](environments.md), the names come along to every profile that
  links to it.
- **In a repository's own settings**, for what only that repository needs.

A secret name isn't a reusable definition of its own. To reuse a set of names,
list them in a profile or a reusable environment.

## What's saved

The file holds the name, and nothing else. Repotted refuses a file with a value
beside a secret's name.

Whoever can read your [config repository](storage.md) can read the names. If
it's public, that's everyone.

## When you enter the values

The review of an apply lists each secret, as one of these:

| Status       | What it means                                                                                  |
| ------------ | ---------------------------------------------------------------------------------------------- |
| Missing      | The repository or environment doesn't have it. The review has a field for its value.           |
| Set          | It has one, and the review says since when. **Change** replaces it, and the old value is lost. |
| Filler value | Repotted set the filler value below, and the secret still needs its real one.                  |

Any field can stay empty. The rest still applies, and the next review asks
again. When you apply to several repositories, you enter each value once and
select the repositories that get it. **Separate values** gives each a field of
its own.

A value you enter stays in the browser tab until it's written. Your browser
encrypts it with the key GitHub has for the repository, and Repotted saves it
nowhere, so it's lost if you close the tab first.

## The filler value

If something needs a secret to exist before you have its value, **Use a filler
value for now** sets it to the text `REPOTTED_FILLER_REPLACE_ME`. Repotted
remembers where it did, marks those secrets **Filler value**, and asks for the
real value in every review until someone sets one. Filler never replaces a value
that's there.

A workflow that checks only whether the secret is empty runs with the filler.

## When a name is removed

Taking a name off a profile's list leaves the secret on GitHub. Repotted deletes
a secret only when you delete it, or its environment, in [Change settings
once](applying.md#changes-for-one-apply), or along with an environment that an
apply of profiles deletes.
