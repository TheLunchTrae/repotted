import type { ComponentChildren, JSX } from 'preact';

import type { GuidePage } from '../page.js';
import { CodeBlock, GuideLink, Note, Table } from '../parts.js';

function Members({ children }: { readonly children: ComponentChildren }): JSX.Element {
  return <Table headings={['Member', 'What it holds']}>{children}</Table>;
}

function Named({ name, children }: { readonly name: string; readonly children: ComponentChildren }): JSX.Element {
  return (
    <tr>
      <td>
        <code>{name}</code>
      </td>
      <td>{children}</td>
    </tr>
  );
}

export const jsonOutput: GuidePage = {
  slug: 'json-output',
  title: 'JSON output',
  summary: 'What each command prints with --json, member by member, for scripts and other programs.',
  introduction: (
    <p>
      Add <code>--json</code> to a <GuideLink to="command-line">command</GuideLink>, and it prints one JSON document on
      stdout instead of text. Only <code>login</code> prints two, one per line.
    </p>
  ),
  sections: [
    {
      id: 'commands',
      title: 'Commands and exit codes',
      body: (
        <>
          <p>This script says how many changes a repository needs, or why it couldn't find out:</p>
          <CodeBlock label="A script that counts the changes a repository needs">{`
if npx repotted plan octo-org/app --profile app.yaml --json > plan.json; then
  jq '.changes | length' plan.json
else
  jq -r '.error.message' plan.json
fi
`}</CodeBlock>
          <Table headings={['Exit code', 'Meaning']}>
            <Named name="0">It worked.</Named>
            <Named name="1">
              It failed, and the document is a <a href="#failures">failure</a>. Or it ran and something is left for you,
              as listed below.
            </Named>
            <Named name="2">The command was given wrongly, such as with an unknown option.</Named>
          </Table>
          <p>These also exit 1, with their usual document:</p>
          <ul>
            <li>
              <code>plan</code> of a batch, when a repository couldn't be planned
            </li>
            <li>
              <code>apply</code> of a batch, when a repository didn't finish
            </li>
            <li>
              <code>stage --everywhere</code>, when a repository kept its staged apply as it was
            </li>
            <li>
              <code>sync</code>, when a file is in conflict or was kept from GitHub
            </li>
            <li>
              <code>check-actions</code>, when a pattern is invalid, names something GitHub doesn't have, or couldn't be
              checked
            </li>
            <li>
              <code>status</code>, when you're signed out
            </li>
            <li>
              <code>login</code>, when the sign-in fails after the code
            </li>
          </ul>
          <p>
            Repotted itself writes nothing to stderr with <code>--json</code>. What does appear there, such as a
            deprecation notice from the GitHub client, isn't a failure.
          </p>
          <p>
            Every command takes <code>--json</code> except <code>mcp</code>. <code>--help</code> and{' '}
            <code>--version</code> always print text. <code>schema</code> prints the same document with and without it:
            a JSON schema (Draft 7) of a profile file. With <code>--json</code>, it's on one line. An editor can use it
            for{' '}
            <GuideLink to="command-line" part="completion">
              completion
            </GuideLink>
            .
          </p>
          <Note>
            <p>
              Where a table says that a member is there only in some case, the document leaves it out otherwise. A
              member that can be <code>null</code> says so.
            </p>
          </Note>
        </>
      ),
    },
    {
      id: 'capture',
      title: 'Capture',
      body: (
        <>
          <p>
            <code>capture</code> prints a repository's configuration as a profile. With <code>--output</code>, it also
            writes the YAML to that file.
          </p>
          <CodeBlock label="What capture prints">{`
{
  "repository": "octo-org/app",
  "profile": {
    "owner_type": "organization",
    "repository": { "has_wiki": true }
  },
  "warnings": []
}
`}</CodeBlock>
          <Members>
            <Named name="repository">The repository it captured.</Named>
            <Named name="profile">
              The profile, with the same members as the <GuideLink to="profile-file">YAML</GuideLink>. With{' '}
              <code>--kind</code>, it's one reusable definition, and has <code>kind</code> too.
            </Named>
            <Named name="warnings">
              What it left out, as <a href="#warnings">warnings</a>.
            </Named>
          </Members>
          <p>
            Variables and the names of secrets are left out without a warning. <code>--kind variable</code> captures one
            variable.
          </p>
        </>
      ),
    },
    {
      id: 'plan',
      title: 'Plan',
      body: (
        <>
          <p>
            <code>plan</code> prints what would bring a repository in line with a profile. <code>--out</code> saves the
            same document, for <code>apply</code>.
          </p>
          <CodeBlock label="What plan prints">{`
{
  "repository": "octo-org/app",
  "desired": {
    "repository": { "has_wiki": false },
    "secrets": [{ "name": "NPM_TOKEN" }]
  },
  "changes": [
    {
      "section": "repository",
      "action": "update",
      "target": "repository settings",
      "fields": [{ "field": "has_wiki", "from": true, "to": false }],
      "request": {
        "method": "PATCH",
        "path": "/repos/octo-org/app",
        "body": { "has_wiki": false }
      }
    }
  ],
  "secrets": [{ "name": "NPM_TOKEN", "state": "missing" }],
  "skipped": [],
  "warnings": [],
  "source": { "profile": "/home/me/profiles/app.yaml" },
  "access": { "role": "admin", "app": { "status": "unknown" } },
  "locks": []
}
`}</CodeBlock>
          <Members>
            <Named name="repository">The repository it's for.</Named>
            <Named name="desired">The profile that the plan brings it to, without drafts.</Named>
            <Named name="changes">
              Each <a href="#plan-changes">change</a>, in the order that <code>apply</code> writes them. Empty when the
              repository already matches.
            </Named>
            <Named name="secrets">
              Each <a href="#plan-secrets">secret</a> that the profile names. A missing one isn't a change.
            </Named>
            <Named name="skipped">
              The profile's <a href="#plan-skipped">drafts</a>, which the plan leaves out.
            </Named>
            <Named name="warnings">
              What the plan left out, and what a change does beyond its fields, as <a href="#warnings">warnings</a>.
            </Named>
            <Named name="source">
              An object with the absolute path of what was planned: <code>profile</code> for a profile or definition
              file, or <code>staged</code> for a staged apply.
            </Named>
            <Named name="access">
              Your role and the App's <a href="#plan-access">access</a>.
            </Named>
            <Named name="locks">
              The changes that this access <a href="#plan-access">doesn't allow</a>.
            </Named>
            <Named name="authoritative">
              The sections it owns. There only with{' '}
              <GuideLink to="profile-file" part="ownership">
                full section ownership
              </GuideLink>
              .
            </Named>
            <Named name="exclude">
              The keys of what it leaves alone. There only for a staged apply that leaves something out.
            </Named>
          </Members>
          <p>
            <code>apply</code> reads the source and its references again. If you move or delete one, make a new plan.
          </p>
          <h3 id="plan-changes">Changes</h3>
          <Members>
            <Named name="section">
              The section of the profile, such as <code>merge</code> or <code>rulesets</code>.
            </Named>
            <Named name="action">
              <code>create</code>, <code>update</code>, or <code>delete</code>.
            </Named>
            <Named name="target">
              What it writes, for people to read. Two targets can read the same, so find a list's entry by{' '}
              <code>entry</code>.
            </Named>
            <Named name="entry">
              The entry of a list that it acts on. There only for an autolink, Actions policy, ruleset, environment,
              variable, or label.
            </Named>
            <Named name="fields">
              What it changes, each with <code>field</code>, <code>from</code>, and <code>to</code>. A side with no
              value is left out. A <code>create</code> lists what the new entry or site holds. The list is empty for a
              delete, and for a new label with only a name.
            </Named>
            <Named name="request">
              The write to GitHub: <code>method</code>, <code>path</code>, and, when it sends one, <code>body</code>.
            </Named>
          </Members>
          <p>
            <code>entry.name</code> is the name as the profile writes it, or an autolink's key prefix. A change to part
            of an environment names the environment there, and the part beside it:
          </p>
          <CodeBlock label="The entry of a branch policy and of a variable, each in an environment">{`
{ "name": "production", "branch_policy": { "name": "main", "type": "branch" } }
{ "name": "production", "variable": { "name": "REGION" } }
`}</CodeBlock>
          <p>
            A branch policy's <code>type</code> is <code>branch</code> or <code>tag</code>.
          </p>
          <p>
            GitHub can't edit an autolink. A plan changes one with a <code>delete</code> and a <code>create</code> of
            the same <code>entry</code>, and the <code>fields</code> of the <code>create</code> say what differs.
          </p>
          <h3 id="plan-secrets">Secrets</h3>
          <Members>
            <Named name="name">The secret's name, as the profile writes it.</Named>
            <Named name="environment">The environment's name. There only for a secret of an environment.</Named>
            <Named name="state">
              <code>set</code> or <code>missing</code>.
            </Named>
            <Named name="updated_at">When it was last set. There only for one that is set.</Named>
          </Members>
          <p>
            No value is ever in it. Secrets that GitHub wouldn't list aren't here, and a warning says so. See{' '}
            <GuideLink to="profile-file" part="secrets">
              secrets in the profile file
            </GuideLink>
            .
          </p>
          <h3 id="plan-skipped">Skipped drafts</h3>
          <Members>
            <Named name="section">The section of the profile.</Named>
            <Named name="target">A setting's key, an autolink's key prefix, or an entry's name.</Named>
            <Named name="unset">
              <code>true</code> for one that <code>drafts.unset</code> stops managing. There only for those.
            </Named>
          </Members>
          <p>
            See{' '}
            <GuideLink to="profile-file" part="drafts">
              drafts
            </GuideLink>
            .
          </p>
          <h3 id="plan-access">Access and locks</h3>
          <Table headings={['Member of access', 'What it holds']}>
            <Named name="role">
              Your role on the repository: <code>admin</code>, <code>maintain</code>, <code>write</code>,{' '}
              <code>triage</code>, or <code>read</code>. <code>null</code> when GitHub doesn't say.
            </Named>
            <Named name="app.status">
              <code>installed</code> or <code>not_installed</code>, for the Repotted App on this repository.{' '}
              <code>unknown</code> with a token that can't read installations, such as <code>GITHUB_TOKEN</code>.
            </Named>
            <Named name="app.permissions">
              The permissions that the installation was granted, by GitHub's key, such as <code>administration</code>.
              There only when installed.
            </Named>
            <Named name="app.settings_url">The installation's settings page. There only when installed.</Named>
          </Table>
          <p>
            Each of <code>locks</code> has <code>change</code>, an index into <code>changes</code>, and{' '}
            <code>reason</code>, which says what the change needs, such as <code>Needs Pages write</code>. A role other
            than <code>admin</code> locks every change, and so does <code>not_installed</code>. What the access leaves
            unknown locks nothing.
          </p>
          <p>
            <code>apply</code> ignores both for a single repository, and tries every change. In a{' '}
            <a href="#batch">batch</a>, it skips a repository that has locks.
          </p>
          <h3 id="plan-staged">The plan of a staged apply</h3>
          <p>
            With <code>--staged</code>, the document also has these three. The file that <code>--out</code> saves leaves
            them out.
          </p>
          <Members>
            <Named name="staged">
              The staged apply's <code>file</code>, <code>repository</code>, <code>profiles</code>, and{' '}
              <code>exclude</code>, as in <a href="#stage">stage</a>.
            </Named>
            <Named name="exclusions">How to leave each change out of the staged apply.</Named>
            <Named name="overridden">What one of its profiles sets and a later one overrides.</Named>
          </Members>
          <p>
            Each of <code>exclusions</code> has:
          </p>
          <Members>
            <Named name="change">
              The change's index in <code>changes</code>.
            </Named>
            <Named name="field">
              The field that it leaves out. <code>null</code> for a whole entry of a list, or the Pages site.
            </Named>
            <Named name="key">
              What <code>stage --exclude</code> takes. A field inside an object of settings gives the whole object,
              which GitHub writes at once.
            </Named>
            <Named name="edited">
              <code>true</code> when the value is a one-off edit. Undo the edit rather than exclude it.
            </Named>
          </Members>
          <p>
            Each of <code>overridden</code> has:
          </p>
          <Members>
            <Named name="key">
              What is overridden, as <code>stage --exclude</code> takes it, such as <code>repository.has_wiki</code> or{' '}
              <code>rulesets/Main</code>. A field inside an object of settings has its own key here. Environments and
              labels are in lower case, and variables and secrets in upper case.
            </Named>
            <Named name="value">What the earlier profile sets.</Named>
            <Named name="profile">The earlier profile's file.</Named>
            <Named name="overridden_by">The later profile's file.</Named>
          </Members>
        </>
      ),
    },
    {
      id: 'apply',
      title: 'Apply',
      body: (
        <>
          <p>
            <code>apply</code> writes a saved plan and prints the changes it made. With <code>--json</code> it needs{' '}
            <code>--yes</code>, since a program has no terminal to confirm in.
          </p>
          <Members>
            <Named name="repository">The repository.</Named>
            <Named name="applied">
              The <a href="#plan-changes">changes</a> it made, as in the plan. Empty when the plan had none.
            </Named>
          </Members>
          <p>
            If the repository or its profile changed since the plan, or GitHub refuses a write, you get a{' '}
            <a href="#failures">failure</a> of kind <code>stale_plan</code> or <code>apply_failed</code>.
          </p>
        </>
      ),
    },
    {
      id: 'profile',
      title: 'Profile',
      body: (
        <>
          <p>
            <code>profile</code> prints a profile file with everything it references resolved. When you give it edits,
            it saves them first and prints the result.
          </p>
          <Members>
            <Named name="chain">
              The profile file, then each reusable definition that it or one of its environments references. Real paths,
              with links resolved.
            </Named>
            <Named name="profile">What a plan applies: the resolved profile, without its drafts.</Named>
            <Named name="drafts">
              Its <a href="#profile-drafts">drafts</a>.
            </Named>
            <Named name="warnings">
              Sentences, not objects: what stops a draft from applying as it stands, and which variables look like
              secrets.
            </Named>
            <Named name="sources">
              The <a href="#profile-sources">file that sets each value</a>.
            </Named>
            <Named name="owner_source">
              The file in <code>chain</code> that sets the{' '}
              <GuideLink to="profile-file" part="owner-type">
                owner type
              </GuideLink>
              , which is <code>profile.owner_type</code>. <code>null</code> for a profile for any owner.
            </Named>
            <Named name="owner_changes">
              What a <a href="#profile-owner-changes">change of owner type</a> would stop managing.
            </Named>
            <Named name="kind">
              <code>actions-policy</code>, <code>ruleset</code>, <code>environment</code>, or <code>variable</code> for
              a reusable definition, or <code>repository</code> for a repository's{' '}
              <GuideLink to="profile-file" part="own-settings">
                own settings
              </GuideLink>
              . There only for those.
            </Named>
            <Named name="references">
              The{' '}
              <GuideLink to="profile-file" part="references">
                definitions it references
              </GuideLink>
              , as the file lists them. There only when it has any.
            </Named>
            <Named name="linked_environments">
              Each environment that references variables, by its name in lower case, with its <code>references</code> as
              the first file would write them. In <code>profile</code>, the same environment has the variables
              themselves. There only when an environment does this.
            </Named>
          </Members>
          <p>
            With <code>--preview</code>, it saves nothing and prints only <code>before</code> and <code>after</code>:
            what the profile applies before and after the edits, each as a string of profile YAML.
          </p>
          <h3 id="profile-drafts">Drafts</h3>
          <Members>
            <Named name="repository, merge, actions, security, custom_properties, pages">
              An object of draft settings each.
            </Named>
            <Named name="autolinks, actions_policies, rulesets, environments, variables, secrets, labels">
              A list of draft entries each, with <code>draft: true</code> on every entry.
            </Named>
            <Named name="unset">The keys that finishing the draft stops managing.</Named>
          </Members>
          <p>A member with no drafts is left out.</p>
          <h3 id="profile-sources">Sources</h3>
          <CodeBlock label="Part of the sources of a profile">{`
{
  "actions": {
    "enabled": "/home/me/profiles/app.yaml",
    "selected_actions.verified_allowed": "/home/me/profiles/app.yaml"
  },
  "rulesets": { "Main": "/home/me/profiles/rulesets/main.yaml" }
}
`}</CodeBlock>
          <p>
            It has every section, even one with nothing set. Settings go by key, and a key inside an object of settings
            is <code>object.key</code>. Autolinks go by key prefix, and the entries of the other lists by name.{' '}
            <code>drafts</code> holds the same for drafts, and its <code>unset</code> goes by each key it lists.
          </p>
          <p>
            A value whose file is the first of <code>chain</code> is set in the profile itself.
          </p>
          <h3 id="profile-owner-changes">Owner changes</h3>
          <p>
            <code>owner_changes</code> has two lists, <code>user</code> and <code>organization</code>. Each names what
            the first file would no longer manage if you changed it to that type:
          </p>
          <ul>
            <li>
              settings by path, such as <code>repository.allow_forking</code>
            </li>
            <li>
              rulesets and environments by name, such as <code>rulesets/Main</code>
            </li>
            <li>
              drafts with <code>drafts.</code> in front, such as <code>drafts.pages.public</code> or{' '}
              <code>drafts.rulesets/Main</code>
            </li>
          </ul>
        </>
      ),
    },
    {
      id: 'stage',
      title: 'Stage',
      body: (
        <>
          <p>
            <code>stage</code> with a file prints a{' '}
            <GuideLink to="command-line" part="stage">
              staged apply
            </GuideLink>
            , after any edits you give it. With a folder, it prints a <a href="#batch">batch</a>.
          </p>
          <Members>
            <Named name="file">
              The staged apply's real path. It's also the first of <code>chain</code>.
            </Named>
            <Named name="repository">The repository it applies to.</Named>
            <Named name="authoritative">The sections it fully owns, or an empty list.</Named>
            <Named name="profiles">
              The real paths of the profiles it starts from, in the order they apply. Empty when it starts from the
              repository as it is.
            </Named>
            <Named name="exclude">What it leaves out, as the file holds it.</Named>
            <Named name="profile">
              What its plan brings the repository to: the profiles with the one-off edits over them, without what it
              excludes.
            </Named>
            <Named name="drafts">
              The drafts of the profiles it starts from, which its plan leaves out. A staged apply has none of its own.
            </Named>
            <Named name="warnings">
              Sentences, as for <a href="#profile">profile</a>. They also name each exclusion that leaves nothing out,
              and each later profile that removes what an earlier one adds.
            </Named>
            <Named name="sources">
              As for <a href="#profile-sources">profile</a>, without the excluded values. A value whose file is the
              first of <code>chain</code> is a one-off edit.
            </Named>
            <Named name="chain, linked_environments">
              As for <a href="#profile">profile</a>.
            </Named>
          </Members>
          <p>
            With <code>--discard</code>, it prints only <code>discarded</code>, the file's path.
          </p>
        </>
      ),
    },
    {
      id: 'batch',
      title: 'Batches',
      body: (
        <>
          <p>
            <code>stage</code>, <code>plan</code>, and <code>apply</code> print other documents for a{' '}
            <GuideLink to="command-line" part="batch">
              batch
            </GuideLink>
            , one apply to several repositories.
          </p>
          <h3 id="batch-stage">Stage a batch</h3>
          <Members>
            <Named name="folder">The batch folder's real path.</Named>
            <Named name="id">Tells the batch from one started again in the same folder.</Named>
            <Named name="profiles">
              The profiles that new repositories start from, in the order they apply, or an empty list.
            </Named>
            <Named name="members">The repositories in it.</Named>
          </Members>
          <p>
            Each of <code>members</code> has:
          </p>
          <Members>
            <Named name="repository">The repository.</Named>
            <Named name="file">Its staged apply.</Named>
            <Named name="left_out">
              <code>true</code> when it's left out of plans and applies.
            </Named>
            <Named name="joined">
              <code>true</code> for a staged apply that joined the batch as it was.
            </Named>
            <Named name="profiles">
              The profiles it started from, when they are its own rather than the batch's. Otherwise <code>null</code>.
            </Named>
          </Members>
          <p>Some options change what is printed:</p>
          <Table headings={['With', 'It prints']}>
            <Named name="--everywhere">
              The batch, with <code>changed</code>, the repositories whose staged apply changed, and{' '}
              <code>refused</code>, those that kept theirs, each with <code>repository</code> and <code>message</code>.
              A repository with nothing to change is in neither.
            </Named>
            <Named name="--repo">
              That repository's staged apply, as for <a href="#stage">stage</a>.
            </Named>
            <Named name="--repo --discard">
              <code>repository</code>, <code>file</code>, <code>kept</code>, and <code>batch</code>. <code>kept</code>{' '}
              is <code>true</code> for a staged apply that joined the batch, which stays. <code>batch</code> is the
              batch as it is now, or <code>null</code> when it ended.
            </Named>
            <Named name="--discard">
              <code>discarded</code>, the folder's path, and <code>warnings</code>, each with <code>repository</code>,{' '}
              <code>file</code>, and <code>message</code>.
            </Named>
          </Table>
          <p>
            The warnings of <code>--discard</code> are about files that Repotted can't verify as that repository's
            staged apply. They stay where they are, and the batch still ends. A staged apply that joined the batch stays
            too, without a warning.
          </p>
          <h3 id="batch-plan">Plan a batch</h3>
          <p>
            The same document goes to stdout and to the file that <code>--out</code> saves.
          </p>
          <Members>
            <Named name="batch">The batch folder's real path.</Named>
            <Named name="id, profiles">As above.</Named>
            <Named name="plans">One plan for each repository that could be planned.</Named>
            <Named name="left_out">
              Each repository left out of the batch, with <code>repository</code> and <code>file</code>.
            </Named>
            <Named name="failures">
              Each repository that couldn't be planned, with <code>repository</code>, <code>file</code>, and{' '}
              <code>error</code>.
            </Named>
          </Members>
          <p>
            Each of <code>plans</code> is the <a href="#plan-staged">plan of a staged apply</a>, and also has:
          </p>
          <Members>
            <Named name="file">Its staged apply.</Named>
            <Named name="digest">That file's SHA-256 when it was planned.</Named>
            <Named name="batch_profiles">
              The profiles that the batch starts this repository from. <code>staged.profiles</code> can differ, when the
              staged apply joined the batch as it was.
            </Named>
          </Members>
          <p id="batch-error">
            An <code>error</code> has:
          </p>
          <Members>
            <Named name="kind">
              <code>signed_out</code>, <code>owner_mismatch</code>, or <code>error</code>, as for any{' '}
              <a href="#failures">failure</a>.
            </Named>
            <Named name="message">What went wrong.</Named>
            <Named name="status">
              The HTTP status that GitHub answered with, or 500 when GitHub couldn't be reached. <code>null</code> when
              the failure had nothing to do with a request.
            </Named>
          </Members>
          <h3 id="batch-apply">Apply a batch</h3>
          <Members>
            <Named name="batch">The batch folder's path.</Named>
            <Named name="results">One result for each repository it was asked to apply, in order.</Named>
          </Members>
          <p>
            Each result has <code>repository</code>, <code>status</code>, and <code>ended</code>, which is{' '}
            <code>true</code> when the repository's staged apply ended and it left the batch. The status says what else
            it has:
          </p>
          <Table headings={['Status', 'Meaning and members']}>
            <Named name="applied">
              Done. <code>applied</code> has the changes made.
            </Named>
            <Named name="in_line">The plan had no changes, and planning again found none either.</Named>
            <Named name="left_out">
              Not tried. The batch no longer holds it as you reviewed it: it was left out or taken out, or the batch
              ended or started again.
            </Named>
            <Named name="locked">
              Not tried. <code>locks</code> says why, as in the plan.
            </Named>
            <Named name="changed">Not tried. Its staged apply changed after the review.</Named>
            <Named name="stopped">
              Not tried. With <code>--stop-on-failure</code>, an earlier one was <code>stale</code>,{' '}
              <code>apply_failed</code>, or <code>failed</code>.
            </Named>
            <Named name="stale">
              The repository or its profiles changed since the plan. Has <code>message</code> and <code>current</code>,
              as for <code>stale_plan</code>.
            </Named>
            <Named name="apply_failed">
              A write failed partway. Has <code>message</code>, <code>applied</code>, <code>failed</code>,{' '}
              <code>reason</code>, and, for a rate limit, <code>rate_limited</code>, as for the{' '}
              <a href="#failures">failure</a> of that kind.
            </Named>
            <Named name="failed">
              Something else went wrong. <code>error</code> is as in the plan's <a href="#batch-error">failures</a>.
            </Named>
          </Table>
          <p>
            <code>apply</code> exits 0 only when every status is <code>applied</code>, <code>in_line</code>, or{' '}
            <code>left_out</code>.
          </p>
        </>
      ),
    },
    {
      id: 'profiles',
      title: 'Profiles',
      body: (
        <>
          <p>
            <code>profiles</code> lists the <code>.yaml</code> and <code>.yml</code> files in a folder and its
            subfolders. It exits 0 even when some have problems.
          </p>
          <CodeBlock label="What profiles prints">{`
{
  "profiles": [
    {
      "name": "web",
      "folder": "team/apps",
      "file": "/home/me/profiles/team/apps/web.yaml",
      "problem": null,
      "owner_type": "organization"
    }
  ]
}
`}</CodeBlock>
          <Members>
            <Named name="name">The file name without its extension.</Named>
            <Named name="folder">
              The subfolder, with <code>/</code> between its parts, or an empty string for the folder itself.
            </Named>
            <Named name="file">The absolute path. For a file without a problem, links are resolved.</Named>
            <Named name="problem">
              Why the file can't be used, or <code>null</code>.
            </Named>
            <Named name="owner_type">
              <code>user</code> or <code>organization</code>. <code>null</code> for any owner, or a file with a problem.
            </Named>
            <Named name="kind">
              As for <a href="#profile">profile</a>. There only for a reusable definition or a repository's own
              settings.
            </Named>
            <Named name="repository">
              The <code>owner/name</code> that the own settings are for. There only for those.
            </Named>
            <Named name="ruleset_target">
              <code>branch</code>, <code>tag</code>, or <code>push</code>. There only for a reusable ruleset whose file
              sets its <code>target</code>.
            </Named>
            <Named name="variable">
              The variable's <code>name</code> and <code>value</code>. There only for a reusable variable.
            </Named>
            <Named name="references">
              The absolute paths of the definitions that it and its environments reference, in one list. There only when
              it has any.
            </Named>
          </Members>
          <p>
            <code>ruleset_target</code> and <code>variable</code> are there even for a file with a problem, when they
            can be read, but not for one that only removes the ruleset or variable.
          </p>
          <p>
            A folder's own files come first, by file name, then each subfolder's, by name. Subfolders whose names start
            with a dot, and links to folders, are left out.
          </p>
        </>
      ),
    },
    {
      id: 'sync',
      title: 'Sync',
      body: (
        <>
          <p>
            <code>sync</code> prints what it{' '}
            <GuideLink to="command-line" part="sync">
              moved between a folder and GitHub
            </GuideLink>
            . It exits 1 when <code>conflicts</code> or <code>refused</code> isn't empty.
          </p>
          <Members>
            <Named name="repository">The config repository.</Named>
            <Named name="path">The folder in that repository, or an empty string for its root.</Named>
            <Named name="branch">The branch it synced with.</Named>
            <Named name="commit">
              The branch's commit after the sync, or <code>null</code> for an empty repository.
            </Named>
            <Named name="pulled, pushed">The files it took from GitHub, and those it sent, deletes included.</Named>
            <Named name="conflicts">The files that changed on both sides.</Named>
            <Named name="refused">
              The files it left as they are on both sides, each with <code>file</code> and <code>reason</code>: those
              over 1 MB, and those kept from GitHub because their <code>secrets</code> hold more than names.
            </Named>
          </Members>
          <p>Files go by their path in the folder.</p>
        </>
      ),
    },
    {
      id: 'repos',
      title: 'Repositories',
      body: (
        <>
          <p>
            <code>repos</code> lists the repositories that your account administers.
          </p>
          <Members>
            <Named name="source">
              <code>installations</code> or <code>admin</code>, which says how the list was made.
            </Named>
            <Named name="repositories">The repositories, by name.</Named>
            <Named name="missing_permissions">
              The installations of the App that haven't accepted every permission it asks for.
            </Named>
            <Named name="refused_installations">
              The installations whose repositories GitHub won't list, such as a suspended one. Their repositories aren't
              in the list.
            </Named>
          </Members>
          <p>
            With a Repotted App sign-in, <code>source</code> is <code>installations</code>, and the list has only
            repositories that the App is installed on. Any{' '}
            <GuideLink to="command-line" part="use-a-token">
              other token
            </GuideLink>{' '}
            gets <code>admin</code> and every repository that the account administers, though the token itself may not
            be allowed to change them. The last two members are then empty.
          </p>
          <Table headings={['Member of a repository', 'What it holds']}>
            <Named name="full_name">
              The repository, as <code>owner/name</code>.
            </Named>
            <Named name="private, archived">
              <code>true</code> or <code>false</code>.
            </Named>
            <Named name="topics">A list of its topics.</Named>
            <Named name="pushed_at">
              When it was last pushed to, or <code>null</code> when GitHub doesn't say.
            </Named>
          </Table>
          <Table headings={['Member of an installation', 'What it holds']}>
            <Named name="owner">The account that the App is installed on.</Named>
            <Named name="permissions">
              In <code>missing_permissions</code>: the permissions to accept, by their names on the App's settings page.
            </Named>
            <Named name="reason">
              In <code>refused_installations</code>: GitHub's own words.
            </Named>
            <Named name="settings_url">
              The installation's settings page, where an owner can{' '}
              <GuideLink to="troubleshooting" part="needs-access">
                accept permissions
              </GuideLink>
              .
            </Named>
          </Table>
          <p>
            <code>missing_permissions</code> names only installations that hold a listed repository.
          </p>
        </>
      ),
    },
    {
      id: 'check-actions',
      title: 'Check actions',
      body: (
        <>
          <p>
            <code>check-actions</code> looks up what each{' '}
            <GuideLink to="command-line" part="check-actions">
              allowed action pattern
            </GuideLink>{' '}
            names. It exits 0 only when every status is <code>match</code>, <code>owner</code>, or{' '}
            <code>unchecked</code>.
          </p>
          <CodeBlock label="What check-actions prints">{`
{
  "checks": [
    {
      "pattern": "actions/checkout@v6",
      "blocks": false,
      "status": "match",
      "repository": "actions/checkout",
      "archived": false,
      "ref": "v6",
      "ref_kind": "tag"
    }
  ]
}
`}</CodeBlock>
          <p>
            There is one check for each pattern, in order. Each has <code>pattern</code> and <code>status</code>. Every
            one but <code>invalid</code> has <code>blocks</code>, which is <code>true</code> for a pattern that starts
            with <code>!</code>.
          </p>
          <Table headings={['Status', 'Meaning and members']}>
            <Named name="match">
              The repository exists. <code>repository</code> is its name as GitHub spells it, which follows a rename,
              and <code>archived</code> says whether it's archived.
            </Named>
            <Named name="owner">
              The owner exists, and the repository part has a wildcard. Has <code>owner</code>, <code>owner_type</code>{' '}
              (<code>organization</code> or <code>user</code>), and <code>all_repositories</code>, which is{' '}
              <code>true</code> for <code>owner/*</code>.
            </Named>
            <Named name="unchecked">
              There's nothing to look up. <code>why</code> is <code>everything</code> for <code>*</code> alone, or{' '}
              <code>wildcard_owner</code> for an owner with a wildcard.
            </Named>
            <Named name="invalid">
              The text isn't a pattern. <code>message</code> says why in words, and <code>reason</code> is one of those
              below.
            </Named>
            <Named name="not_found">
              GitHub has none that your sign-in can see. <code>missing</code> is <code>owner</code> or{' '}
              <code>repository</code>, and <code>name</code> is what it looked for.
            </Named>
            <Named name="missing_ref">
              The <code>repository</code> exists, but not the <code>ref</code>.
            </Named>
            <Named name="missing_path">
              The <code>repository</code> exists, but not the <code>path</code>.
            </Named>
            <Named name="error">
              The lookup failed. Has <code>message</code> and <code>rate_limited</code>.
            </Named>
          </Table>
          <p>
            A <code>match</code> has two more pairs of members, each there only when the pattern names that part without
            a wildcard:
          </p>
          <ul>
            <li>
              <code>ref</code>, and <code>ref_kind</code>: <code>tag</code>, <code>branch</code>, or <code>commit</code>
            </li>
            <li>
              <code>path</code>, and <code>path_kind</code>: <code>folder</code> or <code>file</code>. It's looked for
              at that ref, or on the default branch without one.
            </li>
          </ul>
          <p>
            The <code>reason</code> of an <code>invalid</code> pattern is <code>empty</code>, <code>space</code>,{' '}
            <code>several_refs</code>, <code>empty_ref</code>, <code>empty_name</code>, <code>missing_repository</code>,
            or <code>invalid_characters</code>.
          </p>
          <p>
            Once GitHub's rate limit stops one lookup, no more requests are sent. Every pattern whose lookup isn't
            finished gets <code>error</code>, with <code>rate_limited</code> as <code>true</code>.
          </p>
        </>
      ),
    },
    {
      id: 'find-actions',
      title: 'Find actions',
      body: (
        <>
          <p>
            <code>find-actions</code> searches GitHub for repositories to allow. It prints <code>results</code>, at most
            ten, most starred first.
          </p>
          <Members>
            <Named name="repository">
              The repository, as <code>owner/name</code>.
            </Named>
            <Named name="description">
              Its description, or <code>null</code>.
            </Named>
            <Named name="stars">How many stars it has.</Named>
            <Named name="action_file">
              <code>action.yml</code> or <code>action.yaml</code>. <code>null</code> when the top of the repository has
              neither, or GitHub couldn't list it.
            </Named>
          </Members>
        </>
      ),
    },
    {
      id: 'sign-in',
      title: 'Login, status, and logout',
      body: (
        <>
          <h3 id="sign-in-login">Login</h3>
          <p>
            <code>login</code> prints one document per line. The first has the code to enter on GitHub, and the second
            comes once that's done:
          </p>
          <CodeBlock label="What login prints">{`
{"event":"code","verification_uri":"https://github.com/login/device","user_code":"ABCD-1234","expires_at":"2026-01-01T12:15:00.000Z"}
{"event":"signed_in","install_url":"https://github.com/apps/repotted-app/installations/new","token_variable":null}
`}</CodeBlock>
          <p>
            <code>install_url</code> and <code>token_variable</code> are as for <code>status</code>.
          </p>
          <p>
            If the sign-in fails after the code, such as when the code expires, the second line has the{' '}
            <code>event</code> <code>error</code>, and an <code>error</code> with <code>kind</code> and{' '}
            <code>message</code>. If it fails before the code, the only line is an ordinary{' '}
            <a href="#failures">failure</a>, with no <code>event</code>.
          </p>
          <h3 id="sign-in-status">Status</h3>
          <p>
            <code>status</code> says which account Repotted uses. It exits 1 when you're signed out, or GitHub rejects
            the token.
          </p>
          <Members>
            <Named name="signed_in">
              <code>true</code> or <code>false</code>.
            </Named>
            <Named name="login, name">
              The account's login, and its name or <code>null</code>. There only when signed in.
            </Named>
            <Named name="reason">
              <code>not_signed_in</code> or <code>rejected</code>. There only when signed out, as are the next two.
            </Named>
            <Named name="message">The same in words.</Named>
            <Named name="problems">
              A list of reasons why a sign-in couldn't be used, such as a keychain that can't be read or a sign-in that
              expired. Often empty.
            </Named>
            <Named name="token_variable">
              <code>GITHUB_TOKEN</code> or <code>GH_TOKEN</code>, when one is set and so used before the sign-in.
              Otherwise <code>null</code>.
            </Named>
            <Named name="install_url">
              The Repotted App's install page. <code>null</code> when <code>REPOTTED_GITHUB_CLIENT_ID</code> names
              another App.
            </Named>
          </Members>
          <p>
            When <code>signed_in</code> is <code>false</code> and <code>token_variable</code> isn't <code>null</code>,
            the rejected token is the one in that variable.
          </p>
          <h3 id="sign-in-logout">Logout</h3>
          <p>
            <code>logout</code> prints <code>removed</code>, which is <code>false</code> when there was no sign-in to
            remove. It removes only the sign-in made by <code>repotted login</code>, not a token variable or the GitHub
            CLI's sign-in.
          </p>
        </>
      ),
    },
    {
      id: 'warnings',
      title: 'Warnings',
      body: (
        <>
          <p>
            <code>capture</code> and <code>plan</code> give each warning as an object. Here a profile sets which actions
            are allowed, but Actions is off:
          </p>
          <CodeBlock label="A warning">{`
{
  "section": "actions",
  "key": "allowed_actions",
  "cause": "not_applicable",
  "message": "it only applies while Actions is enabled"
}
`}</CodeBlock>
          <p>
            Without <code>--json</code>, the same warning is a line of text:{' '}
            <code>Skipped actions.allowed_actions: it only applies while Actions is enabled</code>.
          </p>

          <Members>
            <Named name="message">The reason, in words. It's the only member that every warning has.</Named>
            <Named name="cause">Why something was left out. A warning without it leaves nothing out.</Named>
            <Named name="section">The section it's about.</Named>
            <Named name="key">The setting's key, or the entry's name.</Named>
            <Named name="field">The one field of that setting or entry that it's about.</Named>
            <Named name="remedy">
              What would lift a refusal. There only with the cause <code>refused</code>, when Repotted knows.
            </Named>
            <Named name="inactive_while">
              The <code>key</code> of another setting in the same section, and the <code>values</code> of it that turn
              this one off. There only with the cause <code>not_applicable</code>, when that is the whole reason.
            </Named>
            <Named name="exclusion">
              In the plan of a staged apply: an exclusion that leaves nothing out, as the staged apply lists it.
            </Named>
          </Members>
          <Table headings={['Cause', 'Meaning']}>
            <Named name="refused">
              GitHub refused to show it, for want of a permission, the admin role, or a payment method on file.
            </Named>
            <Named name="unavailable">
              The repository doesn't offer it, as on a GitHub plan without the feature. Only in <code>plan</code>:{' '}
              <code>capture</code> leaves these out without a warning.
            </Named>
            <Named name="not_applicable">
              It doesn't apply with the{' '}
              <GuideLink to="profile-file" part="dependent-settings">
                other settings
              </GuideLink>
              . Only in <code>plan</code>.
            </Named>
            <Named name="unloadable">
              A profile can't hold what GitHub reports, such as an option newer than Repotted, or a setting that this
              type of owner doesn't have. Only in <code>capture</code>.
            </Named>
          </Table>
          <Table headings={['Kind of remedy', 'What it needs']}>
            <Named name="permission">
              The Repotted App permission in <code>permission</code>, by its name on the App's settings page, such as{' '}
              <code>Code scanning alerts read</code>.
            </Named>
            <Named name="admin_role">The admin role on the repository.</Named>
            <Named name="payment_method">A payment method on the account.</Named>
          </Table>
          <p>
            A warning without a <code>cause</code> says what else to know, such as what changing the visibility does,
            that a variable looks like a secret, or that a later profile removes a ruleset that an earlier one adds.
          </p>
          <Note>
            <p>
              The <code>warnings</code> of <a href="#profile">profile</a> and <a href="#stage">stage</a> are plain
              strings, not these objects.
            </p>
          </Note>
        </>
      ),
    },
    {
      id: 'failures',
      title: 'Failures',
      body: (
        <>
          <p>
            A command that fails prints an <code>error</code> in place of its document, and exits 1, or 2 for misuse:
          </p>
          <CodeBlock label="A failure">{`
{
  "error": {
    "kind": "signed_out",
    "message": "Not signed in to GitHub. Run repotted login, or set GITHUB_TOKEN."
  }
}
`}</CodeBlock>
          <Table headings={['Kind', 'Meaning']}>
            <Named name="usage">The command was given wrongly. The only kind that exits 2.</Named>
            <Named name="signed_out">
              There's no sign-in, or GitHub rejects the sign-in or token. <a href="#sign-in-status">status</a> says
              which.
            </Named>
            <Named name="owner_mismatch">
              The profile is for the other{' '}
              <GuideLink to="profile-file" part="owner-type">
                owner type
              </GuideLink>{' '}
              than the repository's. From <code>plan</code> and <code>apply</code>.
            </Named>
            <Named name="stale_plan">
              The repository or its profile changed since the plan, and nothing was written. From <code>apply</code>.
            </Named>
            <Named name="apply_failed">
              A write failed partway. The changes before it stay, and nothing after it was tried. From{' '}
              <code>apply</code>.
            </Named>
            <Named name="error">
              Anything else, such as an invalid profile, a network error, or a keychain that wouldn't open.
            </Named>
          </Table>
          <p>
            Beside <code>kind</code> and <code>message</code>, an error can have:
          </p>
          <Members>
            <Named name="rate_limited">
              <code>true</code> when it was GitHub's rate limit. Try again later. There only then.
            </Named>
            <Named name="current">
              For <code>stale_plan</code>: the <a href="#plan">plan</a> that the repository needs now, without{' '}
              <code>access</code> and <code>locks</code>, and without <code>source</code> unless it's a staged apply.
            </Named>
            <Named name="applied">
              For <code>apply_failed</code>: the changes already made.
            </Named>
            <Named name="failed">
              For <code>apply_failed</code>: the change that failed.
            </Named>
            <Named name="reason">
              For <code>apply_failed</code>: why GitHub refused it.
            </Named>
          </Members>
          <p>
            <code>reason</code> says something when GitHub refused the change for good, with a <code>402</code>,{' '}
            <code>403</code>, or <code>422</code>. It names the missing permission, or gives GitHub's words, such as for
            a plan that doesn't support the setting. It's <code>null</code> otherwise, as for a rate limit.
          </p>
        </>
      ),
    },
  ],
};
