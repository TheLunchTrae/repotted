import type { GuidePage } from '../page.js';
import { GuideLink, Note, Steps, Table, Ui } from '../parts.js';

export const assigning: GuidePage = {
  slug: 'assigning',
  title: 'Give repositories their profiles',
  summary: 'Choose which profiles a repository uses, alone or through its folder, and what wins when they disagree.',
  introduction: (
    <p>
      Nothing on this page changes a repository on GitHub. You choose what each one should use, and then{' '}
      <GuideLink to="applying">review and apply</GuideLink> it.
    </p>
  ),
  sections: [
    {
      id: 'one-repository',
      title: 'Give one repository its profiles',
      body: (
        <>
          <p>
            Open the repository and click <Ui>Edit</Ui> beside <Ui>Profiles</Ui>. Add profiles, put them in order, and
            click <Ui>Save</Ui>. To apply them all together, click <Ui>Review apply</Ui>, and then{' '}
            <Ui>Review changes</Ui> on the page that opens.
          </p>
          <p>
            You can also do it while you apply. When you apply a profile that the repository doesn't use yet, the review
            has a selected box that adds it. Deselect the box to use the profile just this once.
          </p>
        </>
      ),
    },
    {
      id: 'folders',
      title: 'Give a folder its profiles',
      body: (
        <>
          <Steps>
            <li>
              In the folder's <Ui>Edit</Ui> menu, choose <Ui>Profiles and variables</Ui>.
            </li>
            <li>Add profiles, and put them in order.</li>
            <li>
              Click <Ui>Save</Ui> to keep the list, or <Ui>Save and apply</Ui> to go straight to a review of every
              repository in the folder.
            </li>
          </Steps>
          <p>
            Each repository in the folder now starts with those profiles, marked <Ui>From folder</Ui> in its panel, and
            then its own. A new repository only has to be moved into the folder and applied.
          </p>
          <p>
            With <Ui>Apply profiles and variables to repositories moved here</Ui> on, moving a repository in also opens
            its review. It's off at first.
          </p>
          <p>Taking a repository out of the folder ends that, but doesn't undo what was applied.</p>
        </>
      ),
    },
    {
      id: 'order',
      title: 'Which value wins',
      body: (
        <>
          <p>Profiles apply in the order they're listed, and a later one wins. The full order is:</p>
          <ol>
            <li>the folder's profiles</li>
            <li>the repository's own list of profiles</li>
            <li>
              the repository's{' '}
              <GuideLink to="assigning" part="own-settings">
                own settings
              </GuideLink>
            </li>
            <li>one-off edits, for one apply</li>
          </ol>
          <p>
            Single settings are decided one by one. A ruleset, environment, Actions policy, variable, or label is taken
            whole: if two profiles have a ruleset named <code>Main</code>, the later one's is used, and nothing of the
            earlier one's.
          </p>
          <p>
            If you apply just one of a repository's profiles, what a later profile overrides is left alone. The review
            shows it greyed out, and says which profile the repository gets it from. A profile that the repository
            doesn't use yet applies whole, over its other profiles.
          </p>
        </>
      ),
    },
    {
      id: 'own-settings',
      title: 'Settings for one repository only',
      body: (
        <>
          <p>
            When one repository needs something its profiles don't have, don't make a profile for it. Click{' '}
            <Ui>Add own settings</Ui> in its panel. The editor is the same as for a profile, and says where each value
            comes from now. Change what should differ, and click <Ui>Save</Ui>.
          </p>
          <p>
            Own settings come last, so they win over every profile. They're part of every apply of a profile to that
            repository.
          </p>
          <p>
            For allowed actions, patterns under <Ui>Added action patterns</Ui> join the ones from the profiles instead
            of replacing them, or the ones on GitHub if no profile lists any.
          </p>
          <p>
            Repotted knows a repository by its name. If you rename or move one on GitHub, put it in its folder and give
            it its profiles again. If it has own settings, change <code>apply_to</code> in{' '}
            <GuideLink to="keeping-profiles" part="what-is-in-it">
              their file
            </GuideLink>{' '}
            to the new name, and rename the file to match.
          </p>
        </>
      ),
    },
    {
      id: 'when-a-profile-changes',
      title: 'When a profile changes',
      body: (
        <>
          <p>
            When you save a profile, Repotted lists the repositories that would get something new from it, except hidden
            ones and those of owners you don't show, and asks whether to review an apply. You can do it later: their
            rows say <Ui>Profile changed</Ui>, and a line above the list offers <Ui>Review apply to N repositories</Ui>{' '}
            for all of them together.
          </p>
          <p>
            If a review finds nothing to change, click <Ui>Record as applied</Ui>, or <Ui>Mark as applied</Ui> for
            several repositories. The row then stops saying that something changed.
          </p>
          <Note>
            <p>
              Taking a setting out of a profile doesn't reset it on GitHub. The repositories keep the value they have,
              and nobody manages it anymore.
            </p>
          </Note>
        </>
      ),
    },
    {
      id: 'ownership',
      title: "Delete what the profiles don't list",
      body: (
        <>
          <p>
            Normally, Repotted leaves alone the rulesets, environments, variables, labels, and Actions policies that
            your profiles don't mention. With <Ui>Full section ownership</Ui>, you make the profiles the complete list
            for one of these. When you apply all of a repository's profiles together, everything else in it is deleted.
          </p>
          <p>
            Turn it on for a repository with <Ui>Edit</Ui> beside its <Ui>Profiles</Ui>, or for one apply on the page of
            one-off edits. Think before you do:
          </p>
          <ul>
            <li>Deleting an environment deletes its secrets and variables.</li>
            <li>Deleting a label takes it off issues and pull requests.</li>
            <li>If the profiles list nothing for a section you own, everything in that section goes.</li>
            <li>
              If you turn it on under <Ui>Change settings once</Ui>, only your one-off edits count as the list. The
              apply can then delete what the repository's own profiles hold.
            </li>
          </ul>
          <p>
            The review lists each deletion, and <Ui>Leave out</Ui> keeps an entry. It never deletes a secret of the
            repository, a variable inside an environment that stays, or a ruleset that the organization set.
          </p>
        </>
      ),
    },
    {
      id: 'an-example',
      title: 'An example setup',
      body: (
        <>
          <p>For someone with a few apps and some personal projects:</p>
          <Table headings={['Where', 'What', 'What it does']}>
            <tr>
              <td>
                Folder <code>Apps</code>
              </td>
              <td>
                <code>base</code>, <code>protected-main</code>, <code>labels</code>
              </td>
              <td>What every app gets: merge settings, a ruleset for the main branch, and the same labels.</td>
            </tr>
            <tr>
              <td>
                Folder <code>Personal</code>
              </td>
              <td>
                <code>base</code>
              </td>
              <td>The same merge settings, and nothing else.</td>
            </tr>
            <tr>
              <td>One app that publishes a package</td>
              <td>
                <code>releases</code>
              </td>
              <td>An environment for publishing, on top of what the folder gives it.</td>
            </tr>
            <tr>
              <td>One app with a wiki</td>
              <td>Own settings</td>
              <td>
                The wiki on, although <code>base</code> turns it off.
              </td>
            </tr>
          </Table>
        </>
      ),
    },
  ],
};
