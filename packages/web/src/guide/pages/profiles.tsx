import type { GuidePage } from '../page.js';
import { GuideLink, Ui } from '../parts.js';

export const profiles: GuidePage = {
  slug: 'profiles',
  title: 'Profiles',
  summary:
    'What a capture leaves out, how drafts work, and how rulesets, labels, and other entries are matched and replaced.',
  sections: [
    {
      id: 'capture',
      title: 'Capture a repository',
      body: (
        <>
          <p>
            A capture reads a repository into a new profile and changes nothing on it. It leaves out what belongs to
            that one repository: its description, website, visibility, topics, the domain of its Pages site, its
            variables, and the names of its secrets. If GitHub wouldn't show Repotted a setting, the new profile's page
            says so.
          </p>
          <p>
            A captured profile manages everything else the repository had, down to the name of its default branch.
            Before you apply it elsewhere, use <Ui>Stop managing</Ui> and <Ui>Take out</Ui> for what each repository
            should decide for itself. Custom properties and autolinks are captured too, but the editor doesn't show
            them:{' '}
            <GuideLink to="profiles" part="only-in-the-file">
              take those out in the file
            </GuideLink>
            .
          </p>
        </>
      ),
    },
    {
      id: 'save',
      title: 'Drafts',
      body: (
        <>
          <p>
            <Ui>Save as draft</Ui> keeps changes that aren't ready. Drafts are saved and synced, but no apply uses them.{' '}
            <Ui>Save</Ui> always finishes the whole draft along with your other changes. To keep it waiting, use{' '}
            <Ui>Save as draft</Ui> again.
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
            What you leave alone in a ruleset stays as each repository has it. Three parts are taken whole once you set
            them: the branches it covers, the rules, and the bypass list. Applying then removes any other rule or bypass
            that the ruleset has, and all of them if your list is empty. <Ui>Leave its rules to GitHub</Ui> and{' '}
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
        </>
      ),
    },
    {
      id: 'allowed-actions',
      title: 'Allowed action patterns',
      body: (
        <>
          <p>
            GitHub accepts a pattern that matches nothing, and says nothing. Repotted looks up each pattern under{' '}
            <Ui>Allowed action patterns</Ui> on GitHub, and says below the box what it matches, so you notice a
            misspelled name.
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
            A new profile is for any owner unless you choose otherwise, and a captured one is for the kind of owner its
            repository has. A profile for one kind can't be applied to a repository of the other kind, or together with
            a profile of the other kind. <Ui>Change</Ui> under the profile's name picks another, and lists what the
            profile would stop managing first.
          </p>
        </>
      ),
    },
    {
      id: 'delete',
      title: 'Delete a profile',
      body: (
        <>
          <p>
            Deleting a profile takes it off the repositories and folders that use it. What was already applied stays on
            GitHub. If you keep profiles in a GitHub repository, its history still has the file. If you keep them in
            this browser, or in a folder on your computer, it's gone.
          </p>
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
          <p>Saving in the editor removes keys that Repotted doesn't know.</p>
        </>
      ),
    },
  ],
};
