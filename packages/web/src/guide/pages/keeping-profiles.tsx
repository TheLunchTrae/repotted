import type { GuidePage } from '../page.js';
import { CodeBlock, GuideLink, Note, Steps, Table, Ui } from '../parts.js';

export const keepingProfiles: GuidePage = {
  slug: 'keeping-profiles',
  title: 'Where your profiles are kept',
  summary: 'Store profiles in the browser, in a GitHub repository, or in a local folder, and move between them.',
  sections: [
    {
      id: 'choose',
      title: 'Choose a place',
      body: (
        <>
          <p>
            Profiles start out in your browser. <Ui>Settings</Ui>, in the account menu, shows where they are now and
            moves them.
          </p>
          <Table headings={['Place', 'Good for', 'Keep in mind']}>
            <tr>
              <td>This browser</td>
              <td>Trying Repotted out.</td>
              <td>Nobody else has them, and clearing the site's data deletes them.</td>
            </tr>
            <tr>
              <td>A GitHub repository</td>
              <td>Everyday use. Your profiles follow you to any browser, and every change is a commit.</td>
              <td>Whoever can read the repository can read your profiles.</td>
            </tr>
            <tr>
              <td>A folder on this computer</td>
              <td>Editing the files with other tools, or managing them with Git yourself.</td>
              <td>Only Chrome, Edge, and other Chromium browsers can do it.</td>
            </tr>
          </Table>
          <Note>
            <p>
              <strong>Move before you organize.</strong> When you move your profiles, the profiles come along if you say
              so. Your repository folders, hidden repositories, and the lists of which repository uses which profile
              don't: each place has its own.
            </p>
          </Note>
        </>
      ),
    },
    {
      id: 'create-a-repository',
      title: 'Create a repository for them',
      body: (
        <>
          <Steps>
            <li>
              Open <Ui>Settings</Ui> and click <Ui>Create a repository…</Ui>.
            </li>
            <li>
              Give it a name, and choose who can see it. <Ui>Private</Ui> is selected at first. On GitHub's free plan, a
              private repository can't have rulesets, so its branch can't be protected. In a <Ui>Public</Ui> one, anyone
              can read your profiles, the values of your variables, and the names of your secrets.
            </li>
            <li>Leave the box that adds the profiles from this browser selected, to take them along.</li>
            <li>
              Click <Ui>Create private repository</Ui> or <Ui>Create public repository</Ui>.
            </li>
          </Steps>
          <p>
            Repotted creates it in your own account and starts using it. The App has to be installed on your account for
            this, on any of its repositories. GitHub then gives it access to the new one.
          </p>
          <p>
            If your profiles can't be added right away, Settings says why, and <Ui>Try again</Ui> goes on with the same
            repository. If you already have a repository of that name, nothing is created, and you can choose to use
            that one.
          </p>
        </>
      ),
    },
    {
      id: 'use-a-repository',
      title: 'Use a repository you have',
      body: (
        <>
          <p>
            Click <Ui>Use a GitHub repository…</Ui> in Settings, and type or pick the repository. It can belong to an
            organization, and the profiles can be in a folder of it. The Repotted App has to be installed on it.
          </p>
          <p>
            To take your profiles along, select the box that adds the ones from this browser. It isn't selected at
            first. Then click <Ui>Use this repository</Ui>.
          </p>
          <p>
            An empty repository works. If the repository already has profiles, you get those. Profiles you add from this
            browser join them, except any whose name is taken: that one stays in the browser.
          </p>
          <p>
            Syncs commit straight to the default branch. If a ruleset requires pull requests there, GitHub refuses the
            commits unless you, or the Repotted App, can bypass it.
          </p>
        </>
      ),
    },
    {
      id: 'sync',
      title: 'Sync with it',
      body: (
        <>
          <p>
            What you save goes to GitHub by itself, in the background, and you can go on working. A card at the top says{' '}
            <Ui>Saving</Ui> while something is on its way. Click it to see what.
          </p>
          <p>
            To bring in what changed elsewhere, such as in another browser or by a merged pull request, click{' '}
            <Ui>Sync</Ui> at the top. It also reads your list of repositories again. It never applies anything to a
            repository.
          </p>
          <p>
            If a profile changed in both places, Repotted joins the two. Only when both changed the same thing does the{' '}
            <Ui>Profiles</Ui> page ask which to keep: <Ui>Keep mine</Ui> or <Ui>Use GitHub's</Ui>.
          </p>
          <p>
            If GitHub can't be reached or refuses a save, the card turns red. Click it to see why, and to{' '}
            <Ui>Try again</Ui>. Your profiles are safe in this browser meanwhile. Changes to folders, hidden
            repositories, and assigned profiles last only as long as the tab, so keep it open until they're saved.
          </p>
          <p>
            If a profile was deleted, renamed, or moved elsewhere, a sync drops changes to it that you haven't saved
            here, and closes it if it's open.
          </p>
        </>
      ),
    },
    {
      id: 'another-browser',
      title: 'Open it in another browser',
      body: (
        <>
          <p>
            Sign in on the new browser, and Repotted finds your config repository by itself. It marks the repository
            with the topic <code>repotted-config</code> and a small file named <code>.repotted.json</code>, which says
            which folder the profiles are in.
          </p>
          <p>
            If the browser already holds profiles, several repositories have the topic, or another account or an
            organization owns the repository, Repotted asks first. A browser in which you've already chosen a place
            never switches by itself. If you aren't an administrator of the repository, or Settings says that it
            couldn't be marked, choose it in Settings yourself.
          </p>
          <p>
            If you apply a profile that sets topics to your config repository, list <code>repotted-config</code> in it
            too. A profile replaces all of a repository's topics.
          </p>
        </>
      ),
    },
    {
      id: 'what-is-in-it',
      title: 'What Repotted puts in the repository',
      body: (
        <>
          <Table headings={['File or folder', 'What it holds']}>
            <tr>
              <td>
                <code>base.yaml</code>, <code>Apps/web.yaml</code>
              </td>
              <td>Your profiles, in the folders you made.</td>
            </tr>
            <tr>
              <td>
                <code>definitions/</code>
              </td>
              <td>Reusable rulesets, environments, Actions policies, and variables.</td>
            </tr>
            <tr>
              <td>
                <code>repositories/</code>
              </td>
              <td>
                The own settings of single repositories, as <code>owner/name.yaml</code>.
              </td>
            </tr>
            <tr>
              <td>
                <code>.repotted-preferences.json</code>
              </td>
              <td>Your repository folders, hidden repositories, and which repository uses which profile.</td>
            </tr>
            <tr>
              <td>
                <code>.repotted.json</code>
              </td>
              <td>At the top of the repository: the folder the profiles are in.</td>
            </tr>
          </Table>
          <p>
            Each change is a commit with a message that says what you did, such as{' '}
            <code>Hide repository: octo-org/app</code>. You can edit the files yourself too:{' '}
            <GuideLink to="profile-file">The profile file</GuideLink> says what they can hold.
          </p>
        </>
      ),
    },
    {
      id: 'default-settings',
      title: 'Protect the config repository',
      body: (
        <>
          <p>
            Repotted has default settings for a personal repository that holds only profiles. They keep the main branch
            from being deleted or force pushed, and turn off what such a repository doesn't need: Actions, issues,
            projects, the wiki, discussions, and Pages. Pull requests stay as they are. On GitHub's free plan, a private
            repository can't have rulesets, so there the defaults only turn features off.
          </p>
          <p>
            Right after you create or pick the repository, Settings offers them. Later, use{' '}
            <Ui>Apply default repository settings…</Ui> there, which shows while something is left to apply. Either way,
            you review the changes first.
          </p>
          <p>
            To keep one of these features, or add to the defaults, click <Ui>Edit</Ui> beside them. Your changes are
            saved as that repository's own settings. <Ui>Reset…</Ui> goes back to the defaults, and removes everything
            in that repository's own settings, including what you added elsewhere.
          </p>
          <p>If you use one of these features there, know what turning it off does:</p>
          <ul>
            <li>
              <strong>Issues and the wiki</strong> are hidden, and come back when you turn them on again.
            </li>
            <li>
              <strong>Projects</strong> stay in your account. Only the tab on the repository goes.
            </li>
            <li>
              <strong>Discussions</strong> can't be reached. GitHub doesn't say whether they come back.
            </li>
            <li>
              <strong>Actions</strong> stop running. The workflow files stay. If a ruleset requires a check from a
              workflow, pull requests can't be merged.
            </li>
            <li>
              <strong>Pages</strong> goes offline, and its settings are deleted. The files stay.
            </li>
          </ul>
          <Note>
            <p>
              Don't turn on{' '}
              <GuideLink to="assigning" part="ownership">
                full section ownership
              </GuideLink>{' '}
              of this repository's rulesets. An apply from the <Ui>Repositories</Ui> page doesn't include the defaults,
              so it would delete the rulesets that protect the main branch.
            </p>
          </Note>
          <p>There are no defaults for a repository that an organization owns, or that you don't administer.</p>
        </>
      ),
    },
    {
      id: 'preview-a-branch',
      title: 'Preview a branch before you merge it',
      body: (
        <>
          <p>
            If you keep your profiles in a GitHub repository, and someone, or an AI agent, suggests changes in a pull
            request, you can see what they'd mean first. Click <Ui>Preview</Ui> above the list of profiles and pick the
            branch.
          </p>
          <p>
            The preview lists each profile that would apply something different, with the value before and after, and
            what each new entry holds. <Ui>Compare with a repository</Ui> shows what the branch's version would change
            on a real one. A preview only reads, and saves nothing.
          </p>
          <p>
            If the branch also changes the shared preferences, the preview says which of them, such as assigned profiles
            or hidden repositories. To see those changes themselves, look at the pull request on GitHub.
          </p>
          <p>
            Its address holds the branch's name, so you can put a link to it in the pull request. It works for anyone
            who keeps their profiles in the same repository:
          </p>
          <CodeBlock label="Address of a preview">{'https://repotted.dev/profiles?preview=my-branch'}</CodeBlock>
        </>
      ),
    },
    {
      id: 'a-folder-on-this-computer',
      title: 'Use a folder on this computer',
      body: (
        <>
          <p>
            In <Ui>Settings</Ui>, first select the box that adds your profiles, if you want to take them along. Then
            click <Ui>Choose a folder…</Ui>. Pick one that holds only profiles, since Repotted reads every{' '}
            <code>.yaml</code> and <code>.yml</code> file in it and its subfolders as one. It leaves hidden files, and
            all others, alone.
          </p>
          <p>
            Repotted syncs with the folder when it opens, when you click <Ui>Sync</Ui>, and each time you save. If a
            file changed in both places, it asks which to keep.
          </p>
          <p>
            On a later visit, the browser may want your permission again. Until you click <Ui>Allow access</Ui>, you see
            the profiles as they were, and what you save waits in the browser.
          </p>
          <p>
            Your folders of repositories, hidden repositories, and assigned profiles stay in the browser, not in the
            folder.
          </p>
        </>
      ),
    },
    {
      id: 'move-back',
      title: 'Go back to this browser',
      body: (
        <>
          <p>
            Click <Ui>Use this browser</Ui> in <Ui>Settings</Ui>. The repository or folder keeps every profile it has,
            and Repotted stops using it.
          </p>
          <p>
            Your profiles aren't copied back. You see the ones this browser had before you moved, which can be old, or
            none. To take some along, <GuideLink to="import-and-export">export them first</GuideLink> and import them
            after.
          </p>
          <p>
            On a shared computer, remember that profiles belong to the browser: anyone who signs in to Repotted there
            sees them.
          </p>
        </>
      ),
    },
  ],
};
