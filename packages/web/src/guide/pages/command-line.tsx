import type { GuidePage } from '../page.js';
import { CodeBlock, GuideLink, Note, Table } from '../parts.js';

export const commandLine: GuidePage = {
  slug: 'command-line',
  title: 'The command line',
  summary:
    'Capture, plan, and apply from a terminal or a script, with profiles stored as local files, and the permissions that the Repotted App asks for.',
  introduction: (
    <>
      <p>
        The <code>repotted</code> command does the same work as the app: it reads a repository into a profile, shows
        what a profile would change, and applies it. These are the steps from sign-in to apply:
      </p>
      <CodeBlock label="From signing in to applying">{`
npx repotted login
npx repotted capture octo-org/app --output app.yaml
# edit app.yaml: keep what you want to manage, and change it
npx repotted plan octo-org/app --profile app.yaml --out plan.json
npx repotted apply plan.json
`}</CodeBlock>
      <p>
        Only the last command changes anything on GitHub, and it asks first. The sections below go through each step,
        and then through what else the command can do.
      </p>
      <p>
        The command works on the files you name. It doesn't know which profiles you gave to which repositories in the
        app.
      </p>
    </>
  ),
  sections: [
    {
      id: 'install',
      title: 'Install it',
      body: (
        <>
          <p>
            You need <a href="https://nodejs.org/">Node.js</a> 22 or later. The examples run Repotted with{' '}
            <code>npx</code>. After <code>npm install --global repotted</code>, leave that out.
          </p>
          <p>The examples on this page are written for bash and zsh.</p>
        </>
      ),
    },
    {
      id: 'sign-in',
      title: 'Sign in',
      body: (
        <>
          <p>
            <code>npx repotted login</code> prints a code to enter at{' '}
            <a href="https://github.com/login/device">github.com/login/device</a>, and a link to install the Repotted
            App on your repositories, if you haven't done that for the web app. Then check that it worked:
          </p>
          <CodeBlock label="Check the sign-in">{`
npx repotted status
npx repotted repos
`}</CodeBlock>
          <p>
            <code>status</code> says which GitHub account you're signed in as. <code>repos</code> lists the repositories
            you can manage: those that have the App and that you administer. It also names each owner who still has to
            accept a permission, and each one whose repositories GitHub won't list, such as when the App is suspended
            there.
          </p>
          <p>
            The sign-in is kept in your system's keychain: Keychain on macOS, Credential Manager on Windows, and the
            Secret Service on Linux, such as GNOME Keyring or KWallet. It lasts as long as you use Repotted at least
            once every six months. The web app signs in separately, but the{' '}
            <GuideLink to="agents">MCP server</GuideLink> shares this sign-in.
          </p>
          <p>
            <code>npx repotted logout</code> removes the sign-in from this computer. If you also have a token or the
            GitHub CLI set up, Repotted goes on with that. To end every sign-in at once, in every browser too, revoke
            the Repotted App under <strong>Authorized GitHub Apps</strong> in your GitHub settings. That doesn't
            uninstall it.
          </p>
        </>
      ),
    },
    {
      id: 'use-a-token',
      title: 'Use a token instead',
      body: (
        <>
          <p>
            In CI, or on a Linux computer without a Secret Service, use a token. Repotted takes the first of these that
            it finds:
          </p>
          <ol>
            <li>
              the environment variable <code>GITHUB_TOKEN</code>, then <code>GH_TOKEN</code>
            </li>
            <li>
              the sign-in from <code>repotted login</code>
            </li>
            <li>
              the GitHub CLI's sign-in for github.com, from <code>gh auth login</code>, if <code>gh</code> is on your{' '}
              <code>PATH</code>
            </li>
          </ol>
          <p>
            A token in a variable wins over your sign-in, so remove it if Repotted uses the wrong account.{' '}
            <code>status</code> names the variable when one is in use. A token with a space or a line break inside it is
            refused before anything is sent.
          </p>
          <p>What the token needs:</p>
          <Table headings={['Token', 'What it needs']}>
            <tr>
              <td>Fine-grained, to apply</td>
              <td>
                The same repository permissions as <a href="#permissions">the App</a>. Leave out Contents unless you{' '}
                <a href="#sync">sync profiles</a>.
              </td>
            </tr>
            <tr>
              <td>Fine-grained, only to capture and plan</td>
              <td>The same permissions, with read access.</td>
            </tr>
            <tr>
              <td>Classic</td>
              <td>
                The <code>repo</code> scope.
              </td>
            </tr>
          </Table>
          <p>
            Read access has a gap. GitHub shows some settings only to a token with write access to{' '}
            <strong>Administration</strong>: Actions policies, the code quality setup, the cap on open pull requests,
            and who can bypass a ruleset. Without it, a capture or plan leaves those out and says so.
          </p>
          <p>
            In GitHub Actions, the token that a workflow gets by itself can't have the <strong>Administration</strong>{' '}
            permission. Store a token of your own as a secret, and pass it on:
          </p>
          <CodeBlock label="A step of a GitHub Actions workflow">{`
- run: npx --yes repotted plan octo-org/app --profile app.yaml
  env:
    GITHUB_TOKEN: \${{ secrets.REPOTTED_TOKEN }}
`}</CodeBlock>
          <p>
            With a token, <code>repos</code> lists every repository your account administers, even those that the token
            can't change.
          </p>
        </>
      ),
    },
    {
      id: 'permissions',
      title: 'Permissions',
      body: (
        <>
          <p>The Repotted App asks for these, for the web app and the command line alike:</p>
          <Table headings={['Permission', 'What Repotted uses it for']}>
            <tr>
              <td>Administration, read and write</td>
              <td>
                Read and change repository settings and rulesets. Create a repository for your profiles, only when you
                ask.
              </td>
            </tr>
            <tr>
              <td>Contents, read and write</td>
              <td>
                Keep your profiles in a GitHub repository. Repotted reads and writes only its own files there, never
                your code.
              </td>
            </tr>
            <tr>
              <td>Actions, read and write</td>
              <td>
                Read environments and Actions limits, and set how workflows identify themselves to other services.
              </td>
            </tr>
            <tr>
              <td>Variables, read and write</td>
              <td>Manage a repository's Actions variables.</td>
            </tr>
            <tr>
              <td>Environments, read and write</td>
              <td>
                Manage the variables of environments, see the names of their secrets, and set a secret when you enter
                its value.
              </td>
            </tr>
            <tr>
              <td>Secrets, read and write</td>
              <td>
                See which secrets a repository has, by name, and set one when you enter its value. GitHub never shows an
                app a secret's value.
              </td>
            </tr>
            <tr>
              <td>Pages, read and write</td>
              <td>Manage GitHub Pages.</td>
            </tr>
            <tr>
              <td>Custom properties, read and write</td>
              <td>Set a repository's custom property values.</td>
            </tr>
            <tr>
              <td>Issues, read and write</td>
              <td>Manage labels.</td>
            </tr>
            <tr>
              <td>Code scanning alerts, read</td>
              <td>Read one code scanning setting.</td>
            </tr>
            <tr>
              <td>Metadata, read</td>
              <td>GitHub requires it for every app.</td>
            </tr>
          </Table>
        </>
      ),
    },
    {
      id: 'capture',
      title: 'Capture a repository',
      body: (
        <>
          <CodeBlock label="Capture a repository">{`npx repotted capture octo-org/app --output app.yaml`}</CodeBlock>
          <p>
            This reads the repository's configuration and writes it as a profile. It changes nothing on GitHub. Without{' '}
            <code>--output</code>, it prints the profile. With it, it replaces a file of that name.
          </p>
          <p>Some things stay out:</p>
          <ul>
            <li>
              what belongs to this one repository: its description, website, topics, and visibility, so the profile
              suits others too
            </li>
            <li>
              variables, and the names of secrets. You can{' '}
              <a href="#reusable-definitions">capture a variable on its own</a>.
            </li>
            <li>
              what GitHub won't show you, or reports in a form that a profile can't hold. The command prints a warning
              for each.
            </li>
            <li>what the repository doesn't have, such as rulesets on a GitHub plan without them</li>
          </ul>
          <p>
            Now open the file and delete what you don't want to manage. A profile changes only what it defines, so a
            short one is easier to review. <GuideLink to="profile-file">The profile file</GuideLink> describes what can
            be in it.
          </p>
          <p>
            The profile also says whether it's for an organization or a personal account, after the repository it came
            from. Repotted refuses to apply it to the other kind. If it should suit both,{' '}
            <a href="#profiles">change its owner type</a> to <code>any</code>.
          </p>
        </>
      ),
    },
    {
      id: 'plan-and-apply',
      title: 'Plan and apply',
      body: (
        <>
          <CodeBlock label="Plan and apply">{`
npx repotted plan octo-org/app --profile app.yaml --out plan.json
npx repotted apply plan.json
`}</CodeBlock>
          <p>
            <code>plan</code> compares the repository with the profile and lists each change, with the value now and the
            value after. It writes nothing to GitHub. <code>--out</code> saves the plan for <code>apply</code>. If
            there's nothing to change, it says <code>octo-org/app matches the profile.</code> Otherwise, a plan looks
            like this:
          </p>
          <CodeBlock label="A plan with two changes and a missing secret">{`
octo-org/app: 2 changes
  ~ update repository settings
      delete_branch_on_merge: false -> true
  + create GitHub Pages site (locked: Needs Pages write)
      build_type: unset -> "workflow"
  ? missing secrets, which Repotted leaves for you to set:
      gh secret set NPM_TOKEN --repo octo-org/app
`}</CodeBlock>
          <p>
            <code>apply</code> shows the saved plan again and asks before it writes. <code>--yes</code> skips the
            question.
          </p>
          <p>
            A control or invisible character in a name or value, such as a line break or a zero-width space, prints as
            an escape, such as <code>\n</code> or <code>\u200b</code>. The ones that join emoji or spell words print as
            they are.
          </p>
          <p>
            Before it writes, it plans once more from the same profile. If the repository or the profile changed so that
            other changes are needed, it writes nothing and shows you what's needed now. Plan again, and read the new
            plan. That also means that the profile has to stay where it was when you planned.
          </p>
          <p>
            If GitHub refuses a change partway, <code>apply</code> stops there and lists the changes it already made.
            Those stay. The error names the permission if one is missing, and links to GitHub's docs when GitHub gives a
            link. Plan again to see what's left.
          </p>
          <h3>What the notes in a plan mean</h3>
          <Table headings={['Note', 'What it means']}>
            <tr>
              <td>
                <code>(locked: ...)</code>
              </td>
              <td>
                GitHub would refuse this change. The note says what's missing: a permission of the App, the App itself,
                or that you administer the repository. <code>apply</code> tries it all the same, but in a batch, it
                skips the repository.
              </td>
            </tr>
            <tr>
              <td>
                <code>? missing secrets</code>
              </td>
              <td>
                The profile lists a secret that the repository doesn't have. That's not a change, and <code>apply</code>{' '}
                leaves it alone. Set it with the command shown, which asks for the value. When the name of its
                environment would need quotes in a shell, the plan names the secret and the environment instead.
              </td>
            </tr>
            <tr>
              <td>
                <code>· skip draft</code>
              </td>
              <td>
                The profile has a{' '}
                <GuideLink to="profile-file" part="drafts">
                  draft
                </GuideLink>
                , which never applies.
              </td>
            </tr>
            <tr>
              <td>
                <code>! Skipped</code>
              </td>
              <td>
                The repository doesn't have a setting that the profile names, GitHub won't show it, or another setting
                turns it off. The rest is planned. When a permission is missing, the line names it.
              </td>
            </tr>
            <tr>
              <td>
                <code>!</code> and anything else
              </td>
              <td>Something to know before you apply, such as what a deletion takes with it.</td>
            </tr>
          </Table>
          <p>
            With a token instead of the App's sign-in, Repotted can't see which permissions the token has, so it locks
            only what your role rules out. Limits of your GitHub plan, and policies of the organization, show only when{' '}
            <code>apply</code> fails.
          </p>
          <p>
            If you reach GitHub's rate limit, the command stops with GitHub's message, rather than leave something out
            without telling you.
          </p>
          <Note>
            <p>
              <strong>No Repotted command takes a secret's value.</strong> Your shell's history would keep it. Set it
              with the GitHub CLI, on GitHub, or{' '}
              <GuideLink to="variables-and-secrets" part="enter-values">
                in the web app
              </GuideLink>
              .
            </p>
          </Note>
        </>
      ),
    },
    {
      id: 'stage',
      title: 'Change something for one apply only',
      body: (
        <>
          <p>
            Sometimes one repository needs something different, just this once. A staged apply is a file that holds one
            apply to one repository: the profiles it starts from, and your changes on top. The profiles stay as they
            are.
          </p>
          <CodeBlock label="Stage, plan, and apply">{`
npx repotted stage setup.yaml --new octo-org/app --profile app.yaml
npx repotted stage setup.yaml --set repository.has_issues=false
npx repotted stage setup.yaml --exclude repository.has_wiki
npx repotted plan --staged setup.yaml --out plan.json
npx repotted apply plan.json
`}</CodeBlock>
          <p>
            The first line starts the file. The next two turn issues off for this apply, and leave the profile's wiki
            setting out of it. Then you plan and apply as usual.
          </p>
          <h3>What it starts from</h3>
          <ul>
            <li>
              <strong>One profile:</strong> give <code>--profile</code>.
            </li>
            <li>
              <strong>Several profiles:</strong> give <code>--profile</code> more than once. They{' '}
              <GuideLink to="profile-file" part="several-profiles">
                apply in that order
              </GuideLink>
              , and later ones win.
            </li>
            <li>
              <strong>The repository as it is:</strong> leave <code>--profile</code> out. Only your own changes are
              planned.
            </li>
          </ul>
          <p>
            If the repository has{' '}
            <GuideLink to="profile-file" part="own-settings">
              settings of its own
            </GuideLink>
            , name that file as the last <code>--profile</code>, such as{' '}
            <code>--profile repositories/octo-org/app.yaml</code>. The command doesn't look for it.
          </p>
          <p>
            The file names its profiles by relative paths, or by whole ones on another Windows drive. For a profile on a
            network share, give its path on a mapped drive, such as <code>Z:\profiles\app.yaml</code>, or put the file
            on the same share.
          </p>
          <p>
            <code>--new</code> never replaces a file that's there. If something in the command is wrong, it leaves no
            file behind.
          </p>
          <h3>Change it</h3>
          <p>
            <code>stage setup.yaml</code> without options shows the result: everything this apply will ask for. These
            options change it. The ones that edit settings and entries, such as <code>--set</code> and{' '}
            <code>--ruleset</code>, work as they do <a href="#profiles">in a profile</a>, except that there are no
            drafts here.
          </p>
          <Table headings={['Option', 'What it does']}>
            <tr>
              <td>
                <code>--set</code>, <code>--unset</code>
              </td>
              <td>Set a value for this apply, or take back the one you set.</td>
            </tr>
            <tr>
              <td>
                <code>--ruleset</code>, <code>--environment</code>, <code>--variable</code>, <code>--label</code>
              </td>
              <td>
                Use this entry instead of the profile's entry of that name. Give all of it, since nothing is taken from
                the profile's. <code>--drop-ruleset name</code>, and so on, takes it back.
              </td>
            </tr>
            <tr>
              <td>
                <code>--exclude key</code>
              </td>
              <td>Leave something in the profile out, so the repository keeps what it has.</td>
            </tr>
            <tr>
              <td>
                <code>--include key</code>
              </td>
              <td>Take an exclusion back.</td>
            </tr>
            <tr>
              <td>
                <code>--save-to-profile</code>
              </td>
              <td>Move your changes into the profile, for every later apply.</td>
            </tr>
            <tr>
              <td>
                <code>--authoritative</code>, <code>--partial</code>
              </td>
              <td>
                Delete what the profiles don't list, or stop doing so. See{' '}
                <a href="#ownership">Delete what a profile doesn't list</a>.
              </td>
            </tr>
            <tr>
              <td>
                <code>--discard</code>
              </td>
              <td>Delete the staged apply. The profile stays.</td>
            </tr>
          </Table>
          <h3>What you can exclude</h3>
          <Table headings={['To leave out', 'The key']}>
            <tr>
              <td>One setting</td>
              <td>
                <code>repository.has_wiki</code>
              </td>
            </tr>
            <tr>
              <td>A group of settings</td>
              <td>
                <code>actions.selected_actions</code>
              </td>
            </tr>
            <tr>
              <td>One entry of a list</td>
              <td>
                <code>rulesets/Main</code>, <code>environments/production</code>, <code>variables/APPLE_TEAM_ID</code>,{' '}
                <code>secrets/NPM_TOKEN</code>, <code>labels/bug</code>, <code>autolinks/JIRA-</code>, or{' '}
                <code>actions_policies/Release</code>
              </td>
            </tr>
            <tr>
              <td>A whole section</td>
              <td>
                <code>pages</code>
              </td>
            </tr>
          </Table>
          <p>
            Rulesets, autolinks, and Actions policies have to be spelled exactly as in the profile. For the others,
            upper and lower case don't matter. A key that leaves nothing out is refused, since it's most likely a typo.
            You can't exclude and edit the same thing.
          </p>
          <h3>Save your changes to the profile</h3>
          <p>
            <code>--save-to-profile</code> works when the staged apply starts from exactly one profile. Shared variables
            and the repository's own settings don't count. Exclusions aren't saved, since a profile can't hold them.
          </p>
          <p>It refuses, and changes nothing, in two cases. Edit the profile's file yourself then:</p>
          <ul>
            <li>Your changes include autolinks, or switch between having a Pages site and having none.</li>
            <li>
              A shared variable, or the repository's own settings, would win over your change once it's in the profile.
            </li>
          </ul>
        </>
      ),
    },
    {
      id: 'batch',
      title: 'Apply to several repositories',
      body: (
        <>
          <p>
            A batch is a folder with a staged apply for each repository, all from the same profiles. You plan and apply
            them together, and can still change one on its own.
          </p>
          <CodeBlock label="Stage, plan, and apply a batch">{`
npx repotted stage rollout --batch --new octo-org/app --new octo-org/web --profile app.yaml
npx repotted plan --staged rollout --out plans.json
npx repotted apply plans.json
`}</CodeBlock>
          <p>
            The first line makes the folder <code>rollout</code>, with <code>batch.yaml</code> and a file for each
            repository, such as <code>rollout/octo-org/app.yaml</code>. As with one repository, you can give several
            profiles, or none.
          </p>
          <h3>Change a batch</h3>
          <p>
            <code>stage rollout</code> lists the repositories in it. Add options to change it:
          </p>
          <Table headings={['Option', 'What it does']}>
            <tr>
              <td>
                <code>--new octo-org/api</code>
              </td>
              <td>Add a repository, from the batch's profiles.</td>
            </tr>
            <tr>
              <td>
                <code>--join setup.yaml</code>
              </td>
              <td>
                Add a staged apply that you already have, as it is. Use it when <code>--new</code> says that the
                repository already has one.
              </td>
            </tr>
            <tr>
              <td>
                <code>--staged-dir folder</code>
              </td>
              <td>
                Put the files of the repositories that you add with <code>--new</code> in another folder.
              </td>
            </tr>
            <tr>
              <td>
                <code>--leave-out octo-org/web</code>
              </td>
              <td>Keep a repository in the batch, but don't plan or apply it.</td>
            </tr>
            <tr>
              <td>
                <code>--put-back octo-org/web</code>
              </td>
              <td>Plan and apply it again.</td>
            </tr>
            <tr>
              <td>
                <code>--repo octo-org/web</code>
              </td>
              <td>
                Show or change one repository. It takes every option of <a href="#stage">one staged apply</a>, such as{' '}
                <code>--set repository.has_wiki=true</code>. With <code>--discard</code>, it takes the repository out of
                the batch.
              </td>
            </tr>
            <tr>
              <td>
                <code>--exclude rulesets/Main --everywhere</code>
              </td>
              <td>
                Leave something out of the apply to every repository. <code>--include</code> takes it back everywhere.
              </td>
            </tr>
            <tr>
              <td>
                <code>--discard</code>
              </td>
              <td>End the batch and delete its staged applies.</td>
            </tr>
          </Table>
          <p>
            With <code>--everywhere</code>, a repository where you edited that same value is left as it is. The command
            names it and exits with 1.
          </p>
          <p>
            Discarding never deletes a staged apply that you added with <code>--join</code>. It also keeps a file that
            isn't the staged apply it should be, and warns you. Move that file before you start a new one there.
          </p>
          <h3>Plan and apply it</h3>
          <p>
            <code>plan</code> plans every repository that isn't left out. If one can't be planned, for example because
            it doesn't have the App, the command says so, plans the rest, and exits with 1.
          </p>
          <p>
            <code>apply</code> asks once for all of them, and then writes them one at a time. Each is checked again
            first, as a single plan is. It skips:
          </p>
          <ul>
            <li>a repository with a locked change</li>
            <li>one whose staged apply you changed after you planned</li>
            <li>one that you left out, or took out of the batch, after you planned</li>
          </ul>
          <p>
            When one fails, the others still go on. <code>--stop-on-failure</code> stops there instead, and{' '}
            <code>--only octo-org/app</code> applies only the repositories you name.
          </p>
          <p>
            A repository that's done leaves the batch, and its staged apply is deleted, even one that you added with{' '}
            <code>--join</code>. After the last one, the batch itself is gone. If a repository failed, or was skipped
            for another reason than that you left it out, <code>apply</code> exits with 1. Plan the folder again to see
            what's left.
          </p>
        </>
      ),
    },
    {
      id: 'ownership',
      title: "Delete what a profile doesn't list",
      body: (
        <>
          <p>
            Normally, Repotted leaves alone the rulesets, labels, and other entries that a profile doesn't mention. With{' '}
            <code>--authoritative</code>, a section of the profile becomes the complete list, and the apply deletes
            everything else in it:
          </p>
          <CodeBlock label="Own the rulesets for one plan">{`
npx repotted plan octo-org/app --profile app.yaml --authoritative rulesets --out plan.json
`}</CodeBlock>
          <p>
            It takes <code>autolinks</code>, <code>actions_policies</code>, <code>rulesets</code>,{' '}
            <code>environments</code>, <code>variables</code>, or <code>labels</code>. Give it once for each section.
          </p>
          <Note>
            <p>
              <strong>Read the deletions in the plan.</strong> If the profile has nothing for a section that you own,
              everything in it goes. Deleting an environment deletes its secrets and variables too, and deleting a label
              takes it off issues and pull requests.
            </p>
          </Note>
          <p>For a staged apply, set it on the file, and then plan without the option:</p>
          <CodeBlock label="Own sections in a staged apply">{`
npx repotted stage setup.yaml --authoritative rulesets --authoritative labels
npx repotted stage setup.yaml --exclude labels/bug
npx repotted stage setup.yaml --partial
`}</CodeBlock>
          <ul>
            <li>
              <code>--authoritative</code> replaces the sections you chose before, so name them all.
            </li>
            <li>
              <code>--exclude</code> keeps an entry that would be deleted, even one that no profile mentions.
            </li>
            <li>
              <code>--partial</code> goes back to deleting nothing.
            </li>
          </ul>
          <p>
            In a batch, add <code>--repo octo-org/web</code> to set it for one repository.{' '}
            <GuideLink to="profile-file" part="ownership">
              The profile file
            </GuideLink>{' '}
            has the exact rules.
          </p>
        </>
      ),
    },
    {
      id: 'profiles',
      title: 'Work with profile files',
      body: (
        <>
          <CodeBlock label="List and show profiles">{`
npx repotted profiles my-profiles
npx repotted profile my-profiles/app.yaml
`}</CodeBlock>
          <p>
            <code>profiles</code> lists the profiles and reusable definitions in a folder and its subfolders. One in a
            subfolder shows with its path, such as <code>team/oss</code>. It says who each one is for, and why any of
            them can't be used. It leaves out hidden folders, such as <code>.git</code>, and linked ones.
          </p>
          <p>
            <code>profile</code> shows one profile as it applies, with everything that it{' '}
            <GuideLink to="profile-file" part="references">
              references
            </GuideLink>
            .
          </p>
          <h3>Edit a profile</h3>
          <p>
            You can edit the file in any editor. For scripts and quick changes, <code>profile</code> takes options, and
            saves only if the result is a valid profile:
          </p>
          <CodeBlock label="Edit a profile">{`
npx repotted profile app.yaml --set repository.has_wiki=false
npx repotted profile app.yaml --label '{"name":"bug","color":"d73a4a"}'
`}</CodeBlock>
          <Table headings={['Option', 'What it does']}>
            <tr>
              <td>
                <code>--set section.key=value</code>
              </td>
              <td>
                Set one setting of <code>repository</code>, <code>merge</code>, <code>actions</code>,{' '}
                <code>security</code>, <code>custom_properties</code>, or <code>pages</code>. The value is JSON, or a
                plain word.
              </td>
            </tr>
            <tr>
              <td>
                <code>--unset section.key</code>
              </td>
              <td>Take a setting out, so repositories keep their own.</td>
            </tr>
            <tr>
              <td>
                <code>--ruleset json</code>, <code>--environment json</code>, <code>--variable json</code>,{' '}
                <code>--label json</code>
              </td>
              <td>
                Add an entry, or replace the one of that name. Give all of it, with its <code>name</code>.
              </td>
            </tr>
            <tr>
              <td>
                <code>--drop-ruleset name</code>, <code>--drop-environment name</code>,{' '}
                <code>--drop-variable name</code>, <code>--drop-label name</code>
              </td>
              <td>
                Take an entry out of the file. If the profile references a definition with an entry of that name, that
                one applies again.
              </td>
            </tr>
            <tr>
              <td>
                <code>--preview</code>
              </td>
              <td>
                Show the result without saving it. With <code>--json</code>, you get the profile before and after.
              </td>
            </tr>
            <tr>
              <td>
                <code>--owner-type type</code>
              </td>
              <td>
                Make the profile for <code>user</code>, <code>organization</code>, or <code>any</code>. What that kind
                of{' '}
                <GuideLink to="profile-file" part="owner-type">
                  owner
                </GuideLink>{' '}
                doesn't have is taken out. Use it without other edits: it saves at once.
              </td>
            </tr>
          </Table>
          <p>
            More that <code>--set</code> can do:
          </p>
          <ul>
            <li>
              For a setting inside a group, write the whole path, such as{' '}
              <code>--set actions.selected_actions.github_owned_allowed=true</code> or{' '}
              <code>--set security.code_scanning_default_setup.state=configured</code>.
            </li>
            <li>
              For autolinks, secret names, and Actions policies, which have no option of their own, it replaces the
              whole list, such as <code>{`--set 'secrets=[{"name":"NPM_TOKEN"}]'`}</code>. An environment's variables
              and secret names go in the environment's JSON.
            </li>
          </ul>
          <h3>Rename an entry</h3>
          <p>
            Drop the old name and write the new one right after it, in one command. The entry then keeps its place in
            the file:
          </p>
          <CodeBlock label="Rename a label">{`
npx repotted profile app.yaml --drop-label bug --label '{"name":"defect","color":"d73a4a","renamed_from":["bug"]}'
`}</CodeBlock>
          <p>
            This renames it in the profile, not on GitHub. GitHub knows rulesets, environments, and variables by name,
            so the next apply makes a new one and leaves the old one there, unless you{' '}
            <GuideLink to="profile-file" part="delete">
              delete it with <code>absent: true</code>
            </GuideLink>
            . A label is renamed on GitHub, and stays on its issues, when its old name is in{' '}
            <GuideLink to="profile-file" part="labels">
              <code>renamed_from</code>
            </GuideLink>
            .
          </p>
          <h3>Edit drafts</h3>
          <p>
            A{' '}
            <GuideLink to="profile-file" part="drafts">
              draft
            </GuideLink>{' '}
            is saved even when it isn't finished or valid. The command prints what's still wrong as warnings.
          </p>
          <ul>
            <li>
              Settings: put <code>drafts.</code> in front, as in <code>--set drafts.repository.has_wiki=false</code> or{' '}
              <code>--unset drafts.repository.has_wiki</code>.
            </li>
            <li>
              Entries: add <code>"draft": true</code> to the JSON. <code>--drop-draft-ruleset</code>,{' '}
              <code>--drop-draft-environment</code>, <code>--drop-draft-variable</code>, and{' '}
              <code>--drop-draft-label</code> take one out.
            </li>
            <li>
              To finish a draft entry, drop the draft and right after it write the entry without{' '}
              <code>"draft": true</code>, in one command.
            </li>
            <li>
              To plan what the profile stops managing once the draft is finished, set a list, as in{' '}
              <code>{`--set 'drafts.unset=["repository.has_projects","rulesets/Legacy"]'`}</code>.{' '}
              <code>--unset drafts.unset</code> empties it.
            </li>
          </ul>
          <h3>What an edit does to the file</h3>
          <ul>
            <li>
              Only what you change is changed. Your comments stay, though quotes and the indentation of lists may come
              out differently.
            </li>
            <li>A section that an edit leaves empty is removed, along with a comment right above it.</li>
            <li>
              Settings that{' '}
              <GuideLink to="profile-file" part="dependent-settings">
                depend on
              </GuideLink>{' '}
              one you turn off are removed.
            </li>
            <li>
              Settings and lists that share parts through YAML anchors and aliases can't be edited this way. Edit the
              file yourself.
            </li>
          </ul>
        </>
      ),
    },
    {
      id: 'reusable-definitions',
      title: 'Reuse one ruleset, environment, variable, or policy',
      body: (
        <>
          <p>
            A <GuideLink to="shared-definitions">reusable definition</GuideLink> is a file with one entry that several
            profiles can use. Capture one from a repository that has it already:
          </p>
          <CodeBlock label="Capture reusable definitions">{`
npx repotted capture octo-org/app --kind ruleset --name Main --output main-ruleset.yaml
npx repotted capture octo-org/app --kind environment --name production --output production.yaml
npx repotted capture octo-org/app --kind variable --name APPLE_TEAM_ID --output team-id.yaml
npx repotted capture octo-org/app --kind actions-policy --name release --output release.yaml
`}</CodeBlock>
          <p>
            <code>--name</code> is the name on GitHub. Spell a ruleset's or an Actions policy's exactly. If there's no
            such entry, or more than one, the command fails and writes no file.
          </p>
          <ul>
            <li>A ruleset has to be the repository's own. One that the organization set isn't captured.</li>
            <li>An environment comes without its variables and the names of its secrets. Add them in the file.</li>
            <li>A variable that looks like a password or a token gets a warning.</li>
          </ul>
          <h3>Use it in a profile</h3>
          <p>
            Add the file to the profile's references, as a path from the profile's own folder. This replaces the whole
            list, so name every ruleset file that the profile uses:
          </p>
          <CodeBlock label="Reference a ruleset from a profile">{`
npx repotted profile service.yaml --set references.rulesets='["main-ruleset.yaml"]'
`}</CodeBlock>
          <p>
            The other lists are <code>references.environments</code>, <code>references.variables</code>, and{' '}
            <code>references.actions_policies</code>. <code>--unset references.rulesets</code> empties one, which
            changes nothing on GitHub. If the profile has an entry of the same name itself, that one wins:{' '}
            <GuideLink to="profile-file" part="references">
              References
            </GuideLink>{' '}
            has the details.
          </p>
          <h3>Apply it on its own</h3>
          <p>
            A definition works wherever a profile does, so you can give it to <code>plan</code> or <code>stage</code>{' '}
            with <code>--profile main-ruleset.yaml</code>.
          </p>
          <h3>Change it</h3>
          <p>
            Edit its file, or replace the entry with <code>profile main-ruleset.yaml --ruleset</code> and the complete
            JSON. An Actions policy is replaced with <code>--set actions_policies=</code> and a list of one. What you
            leave out is gone from the file. The profiles that reference it use the new version from their next plan on.
          </p>
        </>
      ),
    },
    {
      id: 'check-actions',
      title: 'Check allowed actions',
      body: (
        <>
          <p>
            A{' '}
            <GuideLink to="profile-file" part="actions-policies">
              list of allowed actions
            </GuideLink>{' '}
            takes{' '}
            <a href="https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository#allowing-select-actions-and-reusable-workflows-to-run">
              GitHub's patterns
            </a>
            , such as <code>docker/build-push-action@v6</code>. GitHub saves a pattern with a typo without a word, and
            then it allows nothing. So check them first:
          </p>
          <CodeBlock label="Check patterns">{`
npx repotted check-actions 'actions/*' 'docker/build-push-action@v6' '!octo-org/old-deploy@*'
`}</CodeBlock>
          <CodeBlock label="What it prints">{`
actions/*: any repository from actions, an organization
docker/build-push-action@v6: docker/build-push-action, tag v6
!octo-org/old-deploy@*: blocks octo-org/old-deploy, archived
`}</CodeBlock>
          <ul>
            <li>
              The command looks up every part that has no *. If the repository has one, it checks only the owner. If the
              owner has one, it checks nothing.
            </li>
            <li>A private repository that you can't see looks the same as one that doesn't exist.</li>
            <li>
              It exits with 1 when a pattern is malformed, names something that GitHub doesn't have, or couldn't be
              checked, for example because you reached GitHub's rate limit.
            </li>
          </ul>
          <p>To look for an action to allow, search for it:</p>
          <CodeBlock label="Search for actions">{`npx repotted find-actions setup node`}</CodeBlock>
          <p>
            This lists up to ten repositories that aren't archived, the ones with the most stars first, and says which
            have an <code>action.yml</code> or <code>action.yaml</code>. GitHub can't search for actions alone, so a
            result may be something else. It allows 30 searches a minute.
          </p>
        </>
      ),
    },
    {
      id: 'completion',
      title: 'Get completion in your editor',
      body: (
        <>
          <p>
            Repotted can describe the profile file to your editor, which then completes names and values and marks
            mistakes. It works in editors that use the YAML language server, such as Visual Studio Code with the Red Hat
            YAML extension.
          </p>
          <ol>
            <li>
              Save the schema beside your profiles: <code>npx repotted schema &gt; profile.schema.json</code>
            </li>
            <li>
              Put this comment on the first line of each profile, with a blank line after it. For a profile in a folder
              below, write the path from there, such as <code>../profile.schema.json</code>.
            </li>
          </ol>
          <CodeBlock label="A profile that names its schema">{`
# yaml-language-server: $schema=profile.schema.json

repository:
  delete_branch_on_merge: true
`}</CodeBlock>
          <p>
            Keep the blank line. Without it, the comment belongs to the first section, and goes when an edit removes
            that section.
          </p>
          <p>
            The schema can't check rules between settings, such as which commit titles and messages go together, or two
            rulesets with the same name. Repotted reports those when it reads the profile.
          </p>
          <p>
            Save the schema again after you update Repotted. A <a href="#sync">sync</a> leaves this file out, so save it
            on each computer.
          </p>
        </>
      ),
    },
    {
      id: 'sync',
      title: 'Sync profiles with GitHub',
      body: (
        <>
          <p>
            Keep a folder of profiles in a GitHub repository, your{' '}
            <GuideLink to="keeping-profiles">config repository</GuideLink>, and you have the same ones on each computer
            and in the web app, with their history.
          </p>
          <CodeBlock label="The first sync, and later ones">{`
npx repotted sync my-profiles --repository octo-org/repotted-config
npx repotted sync my-profiles
`}</CodeBlock>
          <p>
            Create the repository on GitHub first. It can be empty: the first sync then fills it with your profiles.
          </p>
          <p>
            The first line connects the folder with the repository, and makes the folder if it isn't there. If the
            profiles are in a folder of the repository, name it with <code>--path</code>. The folder remembers all this
            in <code>.repotted-sync.json</code>, so later you name only the folder. A folder syncs with one repository.
          </p>
          <p>
            A sync works both ways, on the repository's default branch. Changes on GitHub come to your folder, and yours
            go to GitHub as one commit. That includes files you deleted. Repotted writes a commit message that says what
            changed, or you give your own with <code>--message</code>.
          </p>
          <p>
            You need the App on that repository, with write access to Contents. Read access is enough while only
            GitHub's side changes. If a ruleset or branch protection requires pull requests on the branch, GitHub
            refuses the commit unless you or the Repotted App may bypass it.
          </p>
          <h3>When a file changed on both sides</h3>
          <p>
            Repotted leaves both versions as they are, names the file, and exits with 1. Look at them, and then say
            which to keep:
          </p>
          <CodeBlock label="Settle conflicts">{`
npx repotted sync my-profiles --prefer remote --only app.yaml
npx repotted sync my-profiles --prefer local
`}</CodeBlock>
          <p>
            <code>remote</code> keeps GitHub's version and <code>local</code> keeps yours. With <code>--only</code>,
            that counts for one file, and you can give it more than once. Without it, it counts for every conflict.
          </p>
          <p>
            A first sync never deletes anything. If a file is on both sides and differs, that's a conflict. The same
            goes when the branch no longer has the commit that you last synced, for example after a force push or when
            the repository was made again.
          </p>
          <h3>What stays out</h3>
          <ul>
            <li>
              Everything but <code>.yaml</code> and <code>.yml</code> files, and everything hidden, such as{' '}
              <code>.github</code>. Staged applies and batches are YAML too, so keep them outside this folder, or a sync
              sends them to GitHub.
            </li>
            <li>
              A file with a control or invisible character in its path, other than one that joins emoji or spells words.
            </li>
            <li>
              Links. A sync never follows one, and stops with an error if it would have to write through a linked
              folder.
            </li>
            <li>
              A file whose list of secrets holds more than names. It stays on your computer, the others sync, and the
              command says which file it was and exits with 1.
            </li>
            <li>
              A file over 1 MB, on either side, unless both have it and one renamed it. Both sides keep what they have,
              and the command says which file it was and exits with 1.
            </li>
          </ul>
          <Note>
            <p>
              <strong>Never put a secret's value anywhere in a profile.</strong> That check looks only at the lists of
              secrets, not at the rest of the file.
            </p>
          </Note>
          <p>
            Two names that differ only in upper and lower case, such as <code>App.yaml</code> and <code>app.yaml</code>,
            stop the sync, since macOS and Windows can't keep both. Rename one.
          </p>
        </>
      ),
    },
    {
      id: 'scripts',
      title: 'Use it in scripts',
      body: (
        <>
          <p>
            Add <code>--json</code> to get one JSON document instead of text. It works with every command except{' '}
            <code>mcp</code>. <code>login</code> prints several documents, one on each line.{' '}
            <GuideLink to="json-output">JSON output</GuideLink> describes them all.
          </p>
          <CodeBlock label="Plan and apply from a script">{`
npx repotted plan octo-org/app --profile app.yaml --out plan.json --json
npx repotted apply plan.json --yes --json
`}</CodeBlock>
          <p>
            <code>apply</code> can't ask a question in a script, so it needs <code>--yes</code>.
          </p>
          <Table headings={['Exit code', 'What it means']}>
            <tr>
              <td>
                <code>0</code>
              </td>
              <td>It worked.</td>
            </tr>
            <tr>
              <td>
                <code>1</code>
              </td>
              <td>
                Something failed or isn't finished: GitHub refused, the repository changed since the plan, a sync has a
                conflict, a repository of a batch is left, or an action pattern is wrong. Also when you answer no to{' '}
                <code>apply</code>, and when <code>status</code> finds no sign-in.
              </td>
            </tr>
            <tr>
              <td>
                <code>2</code>
              </td>
              <td>The command was written wrong, such as an unknown option.</td>
            </tr>
          </Table>
          <p>
            <code>plan</code> exits with 0 whether or not there's something to change. To find out, look at{' '}
            <code>changes</code> in its{' '}
            <GuideLink to="json-output" part="plan">
              JSON
            </GuideLink>
            . In the same way, <code>profiles</code> exits with 0 when a file in the folder can't be used.
          </p>
        </>
      ),
    },
  ],
};
