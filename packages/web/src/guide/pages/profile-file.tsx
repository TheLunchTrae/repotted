import type { GuidePage } from '../page.js';
import { CodeBlock, GuideLink, Note, Ui } from '../parts.js';

export const profileFile: GuidePage = {
  slug: 'profile-file',
  title: 'The profile file',
  summary: 'The YAML format of a profile, for editing it by hand or using the command line.',
  introduction: (
    <p>
      You don't need this page to use the web app, which writes these files for you. It helps when you edit one in your
      config repository, set something the editor doesn't show, or work with{' '}
      <GuideLink to="command-line">the command line</GuideLink>.
    </p>
  ),
  sections: [
    {
      id: 'short-example',
      title: 'A short profile',
      body: (
        <>
          <p>
            A profile is a YAML file with a section for each part of a repository's configuration. Every section is
            optional. The file can be at most 1 MB.
          </p>
          <CodeBlock label="A profile with repository settings, merge methods, and a ruleset">{`
repository:
  delete_branch_on_merge: true
merge:
  allow_merge_commit: false
  allow_squash_merge: true
rulesets:
  - name: main
    conditions:
      ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] }
    rules:
      - type: deletion
      - type: non_fast_forward
`}</CodeBlock>
          <p>
            Repositories that use it delete a branch once it's merged, allow squash merges and not merge commits, and
            protect their default branch from being deleted or force pushed. Everything else on them stays as it is.
          </p>
          <p>
            Repotted's own repository has a longer example, in two files:{' '}
            <a href="https://github.com/TheLunchTrae/repotted/blob/main/examples/base.yaml">a shared profile</a>, and{' '}
            <a href="https://github.com/TheLunchTrae/repotted/blob/main/examples/repotted.yaml">
              what one repository adds to it
            </a>
            .
          </p>
        </>
      ),
    },
    {
      id: 'sections',
      title: 'What each section holds',
      body: (
        <>
          <p>
            Keys have the names that <a href="https://docs.github.com/en/rest">GitHub's REST API</a> gives them, so
            GitHub's documentation describes each one. Some hold an object with the fields of that part of the API, such
            as <code>{'artifact_and_log_retention: { days: 30 }'}</code>.
          </p>
          <dl class="guide-terms">
            <div>
              <dt>
                <code>repository</code>
              </dt>
              <dd>
                <code>description</code>, <code>homepage</code>, <code>visibility</code>, <code>default_branch</code>,{' '}
                <code>topics</code>, <code>is_template</code>, <code>allow_forking</code>, <code>has_issues</code>,{' '}
                <code>has_projects</code>, <code>has_wiki</code>, <code>has_discussions</code>,{' '}
                <code>has_pull_requests</code>, <code>pull_request_creation_policy</code>,{' '}
                <code>pull_request_creation_cap</code>, <code>allow_auto_merge</code>, <code>allow_update_branch</code>,{' '}
                <code>delete_branch_on_merge</code>, <code>web_commit_signoff_required</code>,{' '}
                <code>immutable_releases</code>
              </dd>
            </div>
            <div>
              <dt>
                <code>merge</code>
              </dt>
              <dd>
                <code>allow_merge_commit</code>, <code>allow_squash_merge</code>, <code>allow_rebase_merge</code>,{' '}
                <code>merge_commit_title</code>, <code>merge_commit_message</code>,{' '}
                <code>squash_merge_commit_title</code>, <code>squash_merge_commit_message</code>
              </dd>
            </div>
            <div>
              <dt>
                <code>actions</code>
              </dt>
              <dd>
                <code>enabled</code>, <code>allowed_actions</code>, <code>selected_actions</code>,{' '}
                <code>sha_pinning_required</code>, <code>default_workflow_permissions</code>,{' '}
                <code>can_approve_pull_request_reviews</code>, <code>access_level</code>, <code>approval_policy</code>,{' '}
                <code>fork_pr_workflows_private_repos</code>, <code>artifact_and_log_retention</code>,{' '}
                <code>max_cache_retention_days</code>, <code>max_cache_size_gb</code>,{' '}
                <code>oidc_customization_sub</code>
              </dd>
            </div>
            <div>
              <dt>
                <code>security</code>
              </dt>
              <dd>
                <code>security_and_analysis</code>, <code>vulnerability_alerts</code>,{' '}
                <code>automated_security_fixes</code>, <code>private_vulnerability_reporting</code>,{' '}
                <code>code_scanning_default_setup</code>, <code>code_scanning_ai_scan</code>,{' '}
                <code>code_quality_setup</code>, <code>dependabot_runner_settings</code>
              </dd>
            </div>
            <div>
              <dt>
                <code>custom_properties</code>
              </dt>
              <dd>The organization's custom properties, by name, each with the repository's value.</dd>
            </div>
            <div>
              <dt>
                <code>pages</code>
              </dt>
              <dd>
                The GitHub Pages site: <code>build_type</code>, <code>source</code>, <code>cname</code>,{' '}
                <code>https_enforced</code>, <code>public</code>
              </dd>
            </div>
            <div>
              <dt>
                <code>autolinks</code>
              </dt>
              <dd>
                A list: <code>key_prefix</code>, <code>url_template</code>, <code>is_alphanumeric</code>
              </dd>
            </div>
            <div>
              <dt>
                <code>actions_policies</code>
              </dt>
              <dd>
                A list: <code>name</code>, <code>enforcement</code>, <code>conditions</code>, <code>rules</code>
              </dd>
            </div>
            <div>
              <dt>
                <code>rulesets</code>
              </dt>
              <dd>
                A list: <code>name</code>, <code>target</code>, <code>enforcement</code>, <code>bypass_actors</code>,{' '}
                <code>conditions</code>, <code>rules</code>
              </dd>
            </div>
            <div>
              <dt>
                <code>environments</code>
              </dt>
              <dd>
                A list: <code>name</code>, <code>wait_timer</code>, <code>prevent_self_review</code>,{' '}
                <code>can_admins_bypass</code>, <code>reviewers</code>, <code>deployment_branch_policy</code>,{' '}
                <code>branch_policies</code>, <code>variables</code>, <code>secrets</code>
              </dd>
            </div>
            <div>
              <dt>
                <code>variables</code>
              </dt>
              <dd>
                A list: <code>name</code>, <code>value</code>
              </dd>
            </div>
            <div>
              <dt>
                <code>secrets</code>
              </dt>
              <dd>
                A list: <code>name</code>. Never a value.
              </dd>
            </div>
            <div>
              <dt>
                <code>labels</code>
              </dt>
              <dd>
                A list: <code>name</code>, <code>color</code>, <code>description</code>, and Repotted's own{' '}
                <code>renamed_from</code>
              </dd>
            </div>
          </dl>
          <p>
            Take care with <code>visibility</code>. Making a repository public shows its history and its issues to
            everyone. Making it private detaches its public forks, and drops the stars and watchers of people who can't
            see it anymore.
          </p>
          <p>
            An editor can complete keys and mark mistakes as you type:{' '}
            <GuideLink to="command-line" part="completion">
              set up completion
            </GuideLink>
            . Repotted ignores keys it doesn't know, and removes them when it saves the file. In{' '}
            <GuideLink to="profile-file" part="secrets">
              a secret
            </GuideLink>{' '}
            and in{' '}
            <GuideLink to="profile-file" part="references">
              references
            </GuideLink>
            , it refuses them instead.
          </p>
          <p>
            Repotted can't set everything on GitHub's settings pages, since GitHub's API lacks a few options.{' '}
            <a href="https://github.com/TheLunchTrae/repotted/blob/main/docs/developer/settings-coverage.md#settings-with-no-api">
              Settings with no API
            </a>{' '}
            lists them. It also doesn't rename or archive a repository.
          </p>
        </>
      ),
    },
    {
      id: 'only-what-it-names',
      title: 'What it leaves out stays',
      body: (
        <>
          <p>
            A setting that the profile doesn't name keeps the value each repository has. A ruleset, environment,
            variable, label, or autolink that it doesn't list stays too. So you can start small and add to it later.
          </p>
          <p>
            The same goes inside a ruleset, environment, or label: a key you leave out keeps its value on GitHub. A list
            that you do write, such as a ruleset's <code>rules</code> or an environment's <code>reviewers</code>,
            replaces the whole list there.
          </p>
          <p>
            A name can't hold a control or invisible character, such as a zero-width space, except the ones that join
            emoji or spell words. An environment or a label can't be named <code>.</code> or <code>..</code>, since
            GitHub's API has no address for it. A capture leaves out an entry with such a name, and says so.
          </p>
        </>
      ),
    },
    {
      id: 'delete',
      title: 'Delete something from the repository',
      body: (
        <>
          <p>
            Taking an entry out of the file leaves it on GitHub. To delete it there, keep the entry and say that it
            should be absent:
          </p>
          <CodeBlock label="Deleting a ruleset, a variable, an autolink, and the Pages site">{`
rulesets:
  - name: Old protection
    absent: true
variables:
  - name: OLD_TEAM_ID
    absent: true
autolinks:
  - key_prefix: JIRA-
    absent: true
pages:
  absent: true
`}</CodeBlock>
          <p>
            Environments, Actions policies, and labels work the same way. Deleting an environment also deletes its
            secrets and variables, and deleting a label takes it off its issues and pull requests. To clear a custom
            property, set it to <code>null</code>. A secret can't be deleted this way.
          </p>
        </>
      ),
    },
    {
      id: 'rulesets',
      title: 'Rulesets',
      body: (
        <>
          <p>
            A ruleset is found by its exact name. A new one protects branches and is active, with nobody on its bypass
            list, unless the file says otherwise with <code>target</code>, <code>enforcement</code>, and{' '}
            <code>bypass_actors</code>.
          </p>
          <p>
            When you list <code>rules</code>, rules that aren't in the list are removed. A rule you do list keeps the
            parameters you leave out. New <code>pull_request</code>, <code>required_status_checks</code>, and{' '}
            <code>update</code> rules get GitHub's defaults, and the review shows each value. Other rules need their
            required parameters in the file.
          </p>
          <p>
            In <code>ref_name</code>, branch patterns start with <code>refs/heads/</code>, and tag patterns with{' '}
            <code>refs/tags/</code>, as in <code>refs/heads/release/*</code>. <code>~DEFAULT_BRANCH</code> and{' '}
            <code>~ALL</code> have no such prefix.
          </p>
          <p>
            <code>enforcement: disabled</code> isn't a{' '}
            <GuideLink to="profile-file" part="drafts">
              draft
            </GuideLink>
            . GitHub gets a disabled ruleset, turned off. A draft isn't sent at all.
          </p>
        </>
      ),
    },
    {
      id: 'environments',
      title: 'Environments',
      body: (
        <>
          <CodeBlock label="An environment that waits, needs a reviewer, and deploys only version tags">{`
environments:
  - name: production
    wait_timer: 15
    prevent_self_review: true
    reviewers:
      - { type: User, id: 123 }
    deployment_branch_policy:
      protected_branches: false
      custom_branch_policies: true
    branch_policies:
      - { name: 'v*', type: tag }
`}</CodeBlock>
          <ul>
            <li>
              <code>name</code> matches in any case, so <code>production</code> updates an existing{' '}
              <code>Production</code>.
            </li>
            <li>
              <code>reviewers</code> are users and teams by their ID, not their name.
            </li>
            <li>
              <code>branch_policies</code> are the branches and tags that may deploy, and <code>type</code> is{' '}
              <code>branch</code> unless you set it. They need the <code>deployment_branch_policy</code> shown here.
              Ones that aren't in the list are removed.
            </li>
            <li>
              <code>prevent_self_review: true</code> needs at least one reviewer.
            </li>
            <li>
              <code>can_admins_bypass: false</code> makes administrators wait like everyone else.
            </li>
          </ul>
          <p>
            A new environment has no wait timer and no reviewers, lets every branch deploy, and lets administrators
            bypass its rules, unless the file says otherwise.
          </p>
        </>
      ),
    },
    {
      id: 'variables',
      title: 'Variables',
      body: (
        <>
          <CodeBlock label="A variable for the whole repository, and one for an environment">{`
variables:
  - name: APPLE_TEAM_ID
    value: A1B2C3D4E5
  - name: BUILD_NUMBER
    value: '42'
environments:
  - name: app-store
    variables:
      - name: ASC_KEY_ID
        value: K1L2M3N4P5
`}</CodeBlock>
          <p>
            A name is letters, digits, and underscores. It can't start with a digit or with <code>GITHUB_</code>, and
            case doesn't matter. A value is text of up to 48 KB. Put quotes around a number, <code>true</code>, or{' '}
            <code>false</code>, since YAML doesn't read those as text.
          </p>
          <p>
            Don't put a secret in a variable. Anyone who can read the file can read it, and Git keeps it after you
            change it.
          </p>
        </>
      ),
    },
    {
      id: 'secrets',
      title: 'Secrets',
      body: (
        <>
          <CodeBlock label="The names of the secrets a repository and an environment need">{`
secrets:
  - name: NPM_TOKEN
environments:
  - name: app-store
    secrets:
      - name: ASC_API_KEY
`}</CodeBlock>
          <p>
            Only names go here, by the same rules as a variable's. If there's a value beside one, Repotted refuses the
            file, and never repeats what was written.
          </p>
          <p>
            A review then says which secrets are missing. You can{' '}
            <GuideLink to="variables-and-secrets" part="enter-values">
              enter their values
            </GuideLink>{' '}
            there in the web app, or set them with the GitHub CLI, which asks for the value:
          </p>
          <CodeBlock label="Setting secrets with the GitHub CLI">{`
gh secret set NPM_TOKEN --repo octo-org/app
gh secret set ASC_API_KEY --repo octo-org/app --env app-store
`}</CodeBlock>
        </>
      ),
    },
    {
      id: 'labels',
      title: 'Labels',
      body: (
        <>
          <CodeBlock label="A renamed label, a new one, and one to delete">{`
labels:
  - name: 'type: feature'
    color: 'a2eeef'
    description: New feature or request
    renamed_from: [enhancement]
  - name: 'priority: high'
    color: 'b60205'
  - name: wontfix
    absent: true
`}</CodeBlock>
          <p>
            Names match in any case. <code>color</code> is six hex digits. Quote it, because YAML reads{' '}
            <code>000000</code> as a number. <code>description: ''</code> clears a description.
          </p>
          <p>
            <code>renamed_from</code> lists a label's old names. Where a repository has the old one and not the new one,
            Repotted renames it, so its issues keep it. Where it has both, the new one is updated and the old one stays.
            An old name can't be a label that the profile lists too.
          </p>
        </>
      ),
    },
    {
      id: 'actions-policies',
      title: 'Actions policies',
      body: (
        <>
          <p>
            An Actions policy says who or what may start a workflow. On GitHub, they're in a repository's{' '}
            <strong>Settings</strong>, under <strong>Actions</strong> and then <strong>Policies</strong>.
          </p>
          <CodeBlock label="A policy that lets only releases and manual runs start the release workflow">{`
actions_policies:
  - name: Release
    enforcement: active
    conditions:
      workflow_path:
        include: ['.github/workflows/release.yml']
        exclude: []
    rules:
      - type: restrict_action_events
        parameters:
          allowed_events: [release, workflow_dispatch]
`}</CodeBlock>
          <ul>
            <li>
              <code>enforcement</code> is <code>active</code>, <code>disabled</code>, or <code>evaluate</code>, which
              needs GitHub Enterprise.
            </li>
            <li>
              Without <code>conditions</code>, a new policy covers every workflow. <code>include: ['~ALL']</code> says
              so outright.
            </li>
            <li>
              <code>restrict_action_events</code> takes <code>allowed_events</code>, and{' '}
              <code>restrict_actions_actors</code> takes <code>allowed_actors</code>, each with an <code>id</code> and a{' '}
              <code>type</code>. <a href="https://docs.github.com/en/rest/actions/policies">GitHub's documentation</a>{' '}
              lists the types.
            </li>
          </ul>
        </>
      ),
    },
    {
      id: 'autolinks-and-pages',
      title: 'Autolinks and Pages',
      body: (
        <>
          <p>
            An autolink is found by its <code>key_prefix</code>. GitHub can't change one, so a different one is deleted
            and made again, and the review shows both. Leaving out <code>is_alphanumeric</code> means <code>true</code>.
          </p>
          <p>
            A <code>pages</code> section makes the site if the repository has none. A site built from a branch needs{' '}
            <code>source.branch</code>. GitHub may refuse HTTPS until a new site has its certificate, so you may have to
            apply once more later.
          </p>
        </>
      ),
    },
    {
      id: 'security',
      title: 'Security settings',
      body: (
        <>
          <p>
            <code>vulnerability_alerts</code> is Dependabot alerts, and <code>automated_security_fixes</code> is
            Dependabot security updates, which need the alerts.
          </p>
          <p>
            <code>security_and_analysis</code> holds GitHub's Advanced Security features, most of them as{' '}
            <code>{'{ status: enabled }'}</code> or <code>{'{ status: disabled }'}</code>.
          </p>
          <p>
            <code>code_scanning_default_setup</code> and <code>code_quality_setup</code> run on standard runners unless
            you name another <code>runner_type</code>. A <code>runner_label</code> works only with labeled runners.
          </p>
        </>
      ),
    },
    {
      id: 'dependent-settings',
      title: 'Settings that need another one',
      body: (
        <>
          <p>
            Some settings do nothing while another has a certain value. With <code>allow_merge_commit: false</code>, for
            example, the merge commit title and message don't matter. Repotted leaves such settings out of an apply, and
            takes them out of the file when it saves it. What counts is the profile's value, or the repository's when
            the profile doesn't set it.
          </p>
          <p>
            A setting also has to fit the repository. When Repotted can tell that the repository's plan or owner doesn't
            have it, the apply skips it, and the review says why. Otherwise GitHub refuses it, and the apply stops
            there.
          </p>
          <p>
            Two rules hold for merge settings. At least one merge method stays on, and each pair of commit title and
            message is one that GitHub's settings page offers.
          </p>
        </>
      ),
    },
    {
      id: 'drafts',
      title: 'Drafts',
      body: (
        <>
          <p>
            A draft is saved with the profile and never applied. An entry in a list is a draft when it has{' '}
            <code>draft: true</code>. Settings go under <code>drafts</code>:
          </p>
          <CodeBlock label="A profile with a draft setting, a setting to stop managing, and a draft ruleset">{`
repository:
  has_wiki: false
  has_projects: true
drafts:
  repository:
    has_wiki: true
  unset:
    - repository.has_projects
rulesets:
  - name: Tags
    draft: true
    target: tag
`}</CodeBlock>
          <p>
            For now, this keeps the wiki off and projects on, and there's no <code>Tags</code> ruleset. Finishing the
            draft turns the wiki on, stops managing projects, and adds the ruleset. <code>unset</code> lists what the
            profile should stop managing: a setting such as <code>repository.has_wiki</code>, or an entry such as{' '}
            <code>rulesets/Legacy</code>.
          </p>
          <p>
            A draft can be unfinished. Only its name has to be valid, or an autolink's prefix. To finish it, click{' '}
            <Ui>Save</Ui> in the web app. By hand, move the settings out of <code>drafts</code>, remove{' '}
            <code>draft: true</code> from entries, and take out what <code>unset</code> names, along with its line
            there.
          </p>
        </>
      ),
    },
    {
      id: 'several-profiles',
      title: 'Several profiles on one repository',
      body: (
        <>
          <p>
            A profile can't build on another profile. Keep what every repository needs in one, keep what differs in
            others, and give a repository both. They apply in order, and a later one changes only what it sets:
          </p>
          <ul>
            <li>
              Settings merge key by key, and so do the keys inside an object such as <code>selected_actions</code>.
            </li>
            <li>
              A ruleset, environment, Actions policy, variable, label, or autolink replaces an earlier one of the same
              name as a whole. An environment brings its own variables and secret names, and none of the earlier one's.
            </li>
          </ul>
          <p>
            Repotted warns when a later profile deletes, with <code>absent: true</code>, what an earlier one adds. A
            file that has <code>extends</code>, which older profiles could, doesn't load until you remove that line.
          </p>
        </>
      ),
    },
    {
      id: 'own-settings',
      title: "A repository's own settings",
      body: (
        <>
          <p>
            Settings for a single repository don't need a profile. They go in a file that names the repository, at{' '}
            <code>repositories/octo-org/app.yaml</code> among your profiles:
          </p>
          <CodeBlock label="The settings of one repository">{`
kind: repository
apply_to: octo-org/app
actions:
  selected_actions:
    additional_patterns_allowed: [octo-org/build@*]
`}</CodeBlock>
          <p>
            The file can hold what a profile can, except drafts. It comes after every profile the repository uses, so it
            wins. For the web app, it has to be at that path: when the file there is for another repository, or can't be
            read, nothing applies to the repository until you fix it. If the repository's name starts with a dot, put a{' '}
            <code>+</code> before it, as in <code>repositories/octo-org/+.github.yaml</code>.
          </p>
          <p>
            <code>additional_patterns_allowed</code> works only here and in one-off edits. It adds to the allowed action
            patterns that the profiles set, or that GitHub has if they set none. <code>patterns_allowed</code> replaces
            the whole list.
          </p>
        </>
      ),
    },
    {
      id: 'references',
      title: 'Reusable definitions',
      body: (
        <>
          <p>
            A <GuideLink to="shared-definitions">reusable</GuideLink> ruleset, environment, Actions policy, or variable
            is a file of its own that holds exactly one of them, and says so with <code>kind</code>:
          </p>
          <CodeBlock label="A reusable ruleset">{`
kind: ruleset
rulesets:
  - name: Main
    target: branch
    conditions:
      ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] }
    rules: [{ type: deletion }, { type: non_fast_forward }]
`}</CodeBlock>
          <p>
            The other kinds are <code>environment</code>, <code>actions-policy</code>, and <code>variable</code>. A
            profile lists the files it uses by their path from its own folder:
          </p>
          <CodeBlock label="A profile that uses reusable definitions">{`
references:
  rulesets: [main-ruleset.yaml]
  environments: [production.yaml]
  actions_policies: [release.yaml]
  variables: [APPLE_TEAM_ID.yaml]
`}</CodeBlock>
          <p>
            An environment can list shared variables too, under its own <code>references</code>, with{' '}
            <code>variables</code> alone.
          </p>
          <ul>
            <li>An entry written in the profile itself wins over a reusable one of the same name.</li>
            <li>
              A path is relative, with forward slashes on Windows too, such as <code>../shared/main-ruleset.yaml</code>.
              One that starts with a slash or a drive letter is refused.
            </li>
            <li>Two references in one profile can't bring the same name.</li>
            <li>If a file is missing or invalid, the profile can't be used until you fix it.</li>
            <li>
              Removing a reference leaves the ruleset, or whatever it was, on GitHub. To delete it there, write{' '}
              <GuideLink to="profile-file" part="delete">
                <code>absent: true</code>
              </GuideLink>
              .
            </li>
          </ul>
          <p>
            The <code>name</code> inside is what it's called on GitHub, and the file's name is what it's called in
            Repotted. Changing <code>name</code> makes a new one on GitHub and leaves the old one.
          </p>
        </>
      ),
    },
    {
      id: 'owner-type',
      title: 'Owner type',
      body: (
        <>
          <p>
            <code>owner_type: user</code> makes a profile for repositories of personal accounts, and{' '}
            <code>owner_type: organization</code> for those of organizations. Without it, the profile is for any owner,
            and GitHub refuses what an owner doesn't have when you apply.
          </p>
          <p>
            Repotted refuses a <code>user</code> profile that has something only organizations have, such as a team or a
            push ruleset. It never applies a profile to the other kind of owner, or together with a profile of the other
            kind. If a reusable definition has an owner type, a profile that uses it and has none takes that one.{' '}
            <a href="https://github.com/TheLunchTrae/repotted/blob/main/docs/developer/settings-coverage.md#owners">
              What only some owners have
            </a>{' '}
            lists the differences.
          </p>
        </>
      ),
    },
    {
      id: 'ownership',
      title: 'Full section ownership',
      body: (
        <>
          <p>
            Full section ownership isn't part of a profile. You choose it for a repository, or for one apply. In the
            sections you choose, an apply of all the repository's profiles deletes every entry on GitHub that they don't
            list. If you turn it on for an apply of a single profile, that apply deletes too. It works for{' '}
            <code>actions_policies</code>, <code>rulesets</code>, <code>environments</code>, <code>variables</code>, and{' '}
            <code>labels</code>, and from the command line or an agent for <code>autolinks</code> too.{' '}
            <GuideLink to="assigning" part="ownership">
              Full section ownership
            </GuideLink>{' '}
            says how to turn it on in the web app, and{' '}
            <GuideLink to="command-line" part="ownership">
              the command line
            </GuideLink>{' '}
            has an option for it.
          </p>
          <Note>
            <p>
              If you own a section and no profile lists anything in it, the apply deletes everything there. The review
              shows each removal. <Ui>Leave out</Ui> keeps an entry.
            </p>
          </Note>
          <ul>
            <li>An entry that's kept still keeps the values you leave out.</li>
            <li>A draft doesn't protect the entry on GitHub. Leave it out of the apply to keep it.</li>
            <li>Rulesets and policies that an organization sets for its repositories are never touched.</li>
            <li>
              Owning <code>variables</code> covers the repository's variables, not those of its environments. Secrets
              can't be owned.
            </li>
          </ul>
        </>
      ),
    },
    {
      id: 'order',
      title: 'The order changes are written in',
      body: (
        <>
          <p>An apply writes the sections in this order:</p>
          <ol>
            <li>repository and merge settings</li>
            <li>security settings</li>
            <li>Actions settings</li>
            <li>custom properties, Pages, and autolinks</li>
            <li>Actions policies</li>
            <li>rulesets</li>
            <li>environments with their variables, then the repository's variables</li>
            <li>labels</li>
            <li>the values you entered for secrets in the web app</li>
          </ol>
          <p>
            Within a section, the repository stays protected throughout: a new ruleset exists before an old one is
            deleted. A setting that needs another one comes after it, so Actions is turned on before code scanning is
            set up.
          </p>
        </>
      ),
    },
  ],
};
