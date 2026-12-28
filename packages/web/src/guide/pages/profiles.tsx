import type { GuidePage } from '../page.js';
import { GuideLink, Note, Steps, Table, Ui } from '../parts.js';

export const profiles: GuidePage = {
  slug: 'profiles',
  title: 'Make and edit profiles',
  summary: 'Create a profile, choose what it manages, save it or keep a draft, and organize profiles in folders.',
  sections: [
    {
      id: 'make',
      title: 'Make a profile',
      body: (
        <>
          <p>
            Open <Ui>Profiles</Ui>, click <Ui>New profile</Ui>, name it, and choose what it starts from:
          </p>
          <ul>
            <li>
              <Ui>Nothing</Ui>: an empty profile. Use it to manage only a few settings.
            </li>
            <li>
              <Ui>A repository</Ui>: everything Repotted can read from a repository you have. Use it to give other
              repositories the same configuration.
            </li>
            <li>
              <Ui>Duplicate a profile or definition</Ui>, under <Ui>Or reuse a saved file</Ui>: a copy of one you've
              saved.
            </li>
          </ul>
          <p>
            Then click <Ui>Create</Ui>, or <Ui>Capture</Ui> for a repository.
          </p>
          <p>
            For a profile that starts from nothing, leave <Ui>For repositories owned by</Ui> on <Ui>Any owner</Ui>{' '}
            unless you have a reason to change it. A captured one is for the kind of owner its repository has, and a
            copy keeps the kind of the original.{' '}
            <GuideLink to="profiles" part="owner-type">
              Personal accounts and organizations
            </GuideLink>{' '}
            says what it does.
          </p>
        </>
      ),
    },
    {
      id: 'capture',
      title: 'Start from a repository',
      body: (
        <>
          <p>
            A capture reads a repository and changes nothing on it. It goes on in the background, so you can keep
            working. It stops if you close the tab.
          </p>
          <p>
            It leaves out what belongs to that one repository: its description, website, visibility, topics, the domain
            of its Pages site, its variables, and the names of its secrets. If GitHub wouldn't show Repotted a setting,
            the new profile's page says so, and <Ui>Show</Ui> lists what was left out and why, until you reload the
            page.
          </p>
          <p>
            A captured profile manages everything the repository had, down to the name of its default branch, so go
            through it before you apply it elsewhere:
          </p>
          <ul>
            <li>
              Click <Ui>Stop managing</Ui> beside a setting, or <Ui>Stop managing all</Ui> beside a group, for what each
              repository should decide for itself.
            </li>
            <li>
              On the tabs with rulesets, environments, and labels, select what others shouldn't get and click{' '}
              <Ui>Take out</Ui>.
            </li>
            <li>
              If it should work for both personal and organization repositories,{' '}
              <GuideLink to="profiles" part="owner-type">
                change it to any owner
              </GuideLink>
              . Until then, it can't be applied to the other kind.
            </li>
          </ul>
          <p>
            Topics, variables, and secrets aren't in it, but custom properties and autolinks are, and the editor doesn't
            show those. <Ui>Show YAML</Ui> does.
          </p>
        </>
      ),
    },
    {
      id: 'edit',
      title: 'Choose what it manages',
      body: (
        <>
          <p>
            Click a profile to open it. Its tabs follow the parts of a repository's configuration. Under each setting, a
            line says where its value comes from:
          </p>
          <Table headings={['It says', 'What it means']}>
            <tr>
              <td>
                <Ui>Not managed: each repository keeps its own.</Ui>
              </td>
              <td>The profile leaves the setting alone.</td>
            </tr>
            <tr>
              <td>
                <Ui>Set in this profile.</Ui>
              </td>
              <td>
                Repositories that use the profile get this value. <Ui>Stop managing</Ui> goes back to not managing it.
              </td>
            </tr>
            <tr>
              <td>
                <Ui>Not saved yet.</Ui>
              </td>
              <td>
                You changed it since you last saved. It comes after one of the others. <Ui>Reset</Ui> puts it back.
              </td>
            </tr>
          </Table>
          <p>
            To find a setting without knowing its tab, type in <Ui>Find a setting</Ui>. It takes part of a name, a key
            such as <code>allow_squash_merge</code>, or a common word such as "dco". <Ui>Managed</Ui> shows only the
            settings the profile sets. Rulesets, environments, variables, secrets, and labels aren't searched; they stay
            on their own tabs.
          </p>
          <p>
            Some settings only matter while another has a certain value. With <Ui>Actions</Ui> set to <Ui>Off</Ui>, for
            example, the settings under it are hidden. If a choice would drop settings the profile has, Repotted lists
            them and asks first.
          </p>
        </>
      ),
    },
    {
      id: 'save',
      title: 'Save, preview, or keep a draft',
      body: (
        <>
          <ul>
            <li>
              <Ui>Save</Ui> keeps your changes, as the profile that future applies use. No repository changes. If that
              gives repositories something new, Repotted offers to review an apply to them.
            </li>
            <li>
              <Ui>Preview</Ui> shows what saving would change in the profile, line by line.
            </li>
            <li>
              <Ui>Save as draft</Ui> keeps changes that aren't ready. Drafts are saved and synced, but no apply uses
              them. Open the profile again and click <Ui>Save</Ui> to finish the draft, or <Ui>Discard draft</Ui> to
              drop it. <Ui>Save</Ui> always finishes the whole draft along with your other changes. To keep it waiting,
              use <Ui>Save as draft</Ui> again.
            </li>
            <li>
              <Ui>Reset</Ui> goes back to the profile as you saved it.
            </li>
          </ul>
          <p>
            If something isn't valid, <Ui>Save</Ui> waits, and the bar says how many things there are to fix. Click that
            count to see each one, and <Ui>Go to it</Ui> to get there.
          </p>
          <p>
            Changes you haven't saved stay while you look at other pages, and the list marks the profile{' '}
            <Ui>Not saved</Ui>. Closing or reloading the tab loses them, so the browser asks first.
          </p>
        </>
      ),
    },
    {
      id: 'rulesets',
      title: 'Rulesets in a profile',
      body: (
        <>
          <p>
            A{' '}
            <a href="https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets">
              ruleset
            </a>{' '}
            protects branches or tags. To protect the main branch of every repository that uses the profile:
          </p>
          <Steps>
            <li>
              On the <Ui>Rulesets</Ui> tab, click <Ui>New ruleset</Ui> and name it.
            </li>
            <li>
              Under <Ui>Include</Ui>, select <Ui>Default branch</Ui>. That's each repository's own default branch,
              whatever its name.
            </li>
            <li>Select the rules you want, such as blocking force pushes or requiring a pull request.</li>
            <li>
              If someone has to be able to skip the rules, choose <Ui>Manage the bypass list</Ui> and add them.
            </li>
            <li>
              Click <Ui>Save</Ui>.
            </li>
          </Steps>
          <p>
            What you leave alone stays as each repository has it. Three parts are taken whole once you set them: the
            branches it covers, the rules, and the bypass list. Applying then removes any other rule or bypass that the
            ruleset has, and all of them if your list is empty. <Ui>Leave its rules to GitHub</Ui> and{' '}
            <Ui>Leave it to GitHub</Ui> stop managing them instead.
          </p>
          <p>
            Repotted finds a ruleset by its name. If a repository has one with the same name, applying updates it. If
            you rename a ruleset in a profile, applying makes a new one and leaves the old one there. To delete one from
            repositories, open it and choose <Ui>Remove it from the repository</Ui>. Names, renaming, and removing work
            the same way for environments, variables, and Actions policies. Removing an environment also deletes its
            secrets and variables.
          </p>
          <p>
            On GitHub's free plan, private repositories can't have rulesets. An apply skips them there, and the review
            says so.
          </p>
          <Note>
            <p>
              A repository that keeps your profiles gets commits from Repotted straight to its main branch. A ruleset
              that requires pull requests there stops them, unless you bypass it.
            </p>
          </Note>
        </>
      ),
    },
    {
      id: 'allowed-actions',
      title: 'Allow only some GitHub Actions',
      body: (
        <>
          <p>
            On the <Ui>Actions</Ui> tab, set <Ui>Allowed actions</Ui> to <Ui>Selected</Ui>. If your workflows use
            GitHub's own actions, such as <code>actions/checkout</code>, set <Ui>Actions by GitHub</Ui> to <Ui>On</Ui>.
            List others under <Ui>Allowed action patterns</Ui>, one a line: <code>octo-org/*</code> allows every action
            of an owner, <code>docker/build-push-action@v6</code> allows one version, and a <code>!</code> in front
            blocks what the pattern matches.
          </p>
          <p>
            Repotted looks each pattern up on GitHub and says below the box what it matches, so you notice a misspelled
            name. GitHub itself accepts a pattern that matches nothing, and says nothing.{' '}
            <Ui>Find an action on GitHub</Ui> searches for repositories, and <Ui>Add</Ui> beside one puts it on the
            list.
          </p>
        </>
      ),
    },
    {
      id: 'labels',
      title: 'Labels',
      body: (
        <>
          <p>List the labels every repository should have. A label the profile doesn't list stays where it is.</p>
          <p>
            To rename one without losing it on issues, put its old name under <Ui>Renamed from</Ui>. Repotted then
            renames the label where a repository still has the old one. If a repository has both, it updates the new one
            and leaves the old one, since GitHub can't merge two labels.
          </p>
        </>
      ),
    },
    {
      id: 'owner-type',
      title: 'Personal accounts and organizations',
      body: (
        <>
          <p>
            Some settings exist only for repositories that an organization owns, such as teams and push rulesets. A
            profile can be for:
          </p>
          <ul>
            <li>
              <Ui>Personal accounts</Ui>: the editor hides what only organizations have.
            </li>
            <li>
              <Ui>Organizations</Ui>: everything shows.
            </li>
            <li>
              <Ui>Any owner</Ui>: everything shows, and what only organizations have is marked.
            </li>
          </ul>
          <p>
            A profile for one kind can't be applied to a repository of the other kind, or together with a profile of the
            other kind. Click <Ui>Change</Ui> under the profile's name to pick another. Repotted lists what the profile
            would stop managing before it does anything.
          </p>
        </>
      ),
    },
    {
      id: 'organize',
      title: 'Organize profiles in folders',
      body: (
        <>
          <p>
            <Ui>New folder</Ui> makes a folder. A name such as <code>apps/desktop</code> puts it inside another. Move
            profiles by dragging them, or select them and use <Ui>Move to a folder</Ui>. Repositories that use a moved
            profile keep using it.
          </p>
          <p>These folders only sort your profiles. They don't affect which repositories use them.</p>
        </>
      ),
    },
    {
      id: 'delete',
      title: 'Delete a profile',
      body: (
        <p>
          Open it and click <Ui>Delete profile</Ui>. If repositories or folders use it, Repotted lists them, and{' '}
          <Ui>Unassign and delete</Ui> takes it off them too. What was already applied stays on GitHub. If you keep
          profiles in a GitHub repository, its history still has the file. If you keep them in this browser, or in a
          folder on your computer, a deleted profile is gone, and so is its file in the folder.
        </p>
      ),
    },
    {
      id: 'repair',
      title: 'Fix a profile that has a problem',
      body: (
        <>
          <p>
            A profile marked <Ui>Problem</Ui> can't be used until it's fixed, usually because its file was edited by
            hand. Open it to see what's wrong. Most problems can be fixed in the settings themselves. If the file can't
            be read at all, the page shows its text for you to correct.
          </p>
          <p>Saving removes keys that Repotted doesn't know.</p>
        </>
      ),
    },
    {
      id: 'only-in-the-file',
      title: "What the editor doesn't show",
      body: (
        <>
          <p>
            A few things can be set only in the profile's file, such as topics, custom properties, autolinks, and who
            has to approve a deployment to an environment. The editor keeps them, and reviews show what they change.
          </p>
          <p>
            <Ui>Show YAML</Ui> shows the file, but doesn't edit it. To change it, edit the file where you keep your
            profiles, and click <Ui>Sync</Ui>. If you keep them in this browser, <Ui>Export</Ui> the profile, edit the
            file, and <Ui>Import</Ui> it under a new name. <GuideLink to="profile-file">The profile file</GuideLink>{' '}
            describes everything it can hold.
          </p>
        </>
      ),
    },
  ],
};
