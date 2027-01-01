---
title: Import and export
summary: >-
  Export a profile as a YAML file, import one, or apply a file once without
  saving it as a profile.
---

## Export a profile

The file holds everything the profile needs, including the reusable rulesets,
environments, policies, and variables it links to. It holds the profile as you
last saved it, with the values of variables and only the names of secrets.

## Import a profile

If the profile brings reusable definitions, **Save as reusable** adds them to
your libraries, and **Keep in the profile** writes their settings into it.

An import never replaces a file you have. The **Rulesets** page also takes the
JSON file that GitHub's own **Export ruleset** downloads.

## Apply a file once

To use a file on a repository without keeping it, open the repository, or select
several, and click **Import** under **Change settings once**. Its settings
become the one-off edits of an apply, which you
[review](applying.md#read-the-review) as usual. Nothing is added to your
profiles.

## Set the default for people who import it

If you give a file to others, it can say which of the two choices starts out
selected. Add `keep_bundled` at the top level, as `reusable` or `inside`:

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
