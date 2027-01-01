# Context

- **Profile**: YAML that describes the setup a repository should have. It
  names only what it manages; anything it leaves out is unmanaged unless an
  apply explicitly owns that section.
- **Own settings**: the settings one repository has for itself, in a file of
  their own that names the repository. They apply over every profile it uses
  and to no other repository.
- **Actions policy**: a named GitHub workflow policy with enforcement, workflow
  targeting, and rules for allowed triggering actors and events. A repository
  can have several policies. General Actions settings, such as allowed actions
  and token permissions, are separate settings, not policy definitions.
- **Section**: one area of a repository's setup that a profile can manage:
  repository settings, merge methods, Actions settings, Actions policies, security settings,
  custom properties, GitHub Pages, autolinks, rulesets, deployment
  environments, variables, secrets, or labels. Each section has one adapter that reads it and plans its
  writes.
- **Variable**: a GitHub Actions variable, a name and a value that workflows
  read, of a repository or of one of its environments. It isn't hidden, so it is
  never a secret. A **shared variable** is one in a file of its own that profiles
  and environments reference, so its value changes in one place. Saving a new
  value offers a **variable update**, which writes that variable alone in the
  places selected.
- **Secret name**: the name of a GitHub Actions secret that a repository or one
  of its environments needs. A profile lists names and never values, and a plan
  says whether each is **set** or **missing** on GitHub. A missing secret is not
  a change or drift. The web app's review asks for a **value**, which is held in
  the open tab alone, never saved, and set after the apply's changes. A missing
  secret can get the **filler value** instead, a fixed text that is no secret.
  Repotted records where it is, and it still counts as something to do. An apply
  deletes a secret only when a staged apply asks for it by name, or along with
  its environment.
- **Full section ownership**: an explicit apply choice that makes the complete
  resolved combination the desired set for selected list sections: autolinks,
  Actions policies, rulesets, environments, variables, or labels. It removes unlisted
  repository entries. Retained entries keep omitted fields, and exclusions
  protect their targets. Secret names can't be owned. Partial management remains the default.
- **Owner type**: what owns the repositories a profile is for, a personal
  account (`user`) or an organization. A profile without one is for any
  owner. A typed profile takes only what that owner has, and plans refuse a
  repository whose owner is the other kind.
- **Config repository**: a GitHub repository that holds a folder of profiles.
  **Sync** brings a local folder and the config repository in line.
  It is marked with the `repotted-config` topic and a root `.repotted.json`
  naming its profiles folder, so a new browser can find it.
- **Branch preview**: what a branch of the config repository changes since it
  left the default branch, laid over the profiles in the browser and read
  without syncing.
- **Capture**: reading a repository into a profile that describes it as it is.
- **Plan**: the changes, in order, that bring a repository in line with a
  profile, with the writes each one makes. Planning only reads.
- **Change**: one create, update, or delete of one target, such as the merge
  methods or a ruleset, with the fields it changes. A change to an autolink,
  ruleset, environment, variable, or label names that entry.
- **Apply**: making a reviewed plan's changes. Apply plans again first and
  writes only when that yields the same changes.
- **Apply queue**: the web app's list of reviewed plans waiting to be
  written, one for each repository, kept in the browser so that an apply cut
  off by a closed tab carries on.
- **Stale plan**: a plan the repository has drifted from since it was made.
  Apply refuses it.
- **Staged apply**: one apply to one repository, prepared as a file: the
  profiles it starts from, if any, in the order they apply, later ones
  overriding earlier ones, **one-off edits** laid over those profiles
  for this apply only, and **exclusions**, the values of the profile this apply
  leaves out. Its plan is reviewed and applied like any other, and the
  profile changes only when its edits are saved to it. Its optional section
  ownership choices stay separate from source profiles.
- **Batch**: profiles applied to several repositories, as a folder of
  staged applies, one for each, listed in a manifest. A repository can start
  from profiles of its own rather than the batch's. Each repository is
  reviewed and applied as its staged apply is, one at a time, and a
  repository **left out** stays in the batch but out of its plans.
- **Drift**: a difference between a repository and its profile.
- **Draft**: an autolink, ruleset, environment, variable, secret name, label, or setting saved in a
  profile but left out of plans until it is finished. It may be unfinished
  or invalid.
