import type { GuidePage } from '../page.js';
import { GuideLink, Table, Ui } from '../parts.js';

export const repositories: GuidePage = {
  slug: 'repositories',
  title: 'Repositories and folders',
  summary: 'What the status of a repository means, how folders work, and what to do after a rename on GitHub.',
  sections: [
    {
      id: 'the-list',
      title: 'Status in the list',
      body: (
        <>
          <p>A note on a repository's row says when something needs your attention:</p>
          <Table headings={['The row says', 'What it means']}>
            <tr>
              <td>
                <Ui>Profile changed</Ui>
              </td>
              <td>Its profiles, or the list of them, changed since you last applied them. Review an apply.</td>
            </tr>
            <tr>
              <td>
                <Ui>Not applied</Ui>
              </td>
              <td>It has profiles, but none has been applied yet. Review an apply.</td>
            </tr>
            <tr>
              <td>
                <Ui>Variable changed</Ui>
              </td>
              <td>The same, for a shared variable.</td>
            </tr>
            <tr>
              <td>
                <Ui>Assignment changed</Ui>
              </td>
              <td>
                <GuideLink to="assigning" part="ownership">
                  Full section ownership
                </GuideLink>{' '}
                was turned on or off since the last apply.
              </td>
            </tr>
            <tr>
              <td>
                <Ui>Missing profile</Ui> or <Ui>Missing variable</Ui>
              </td>
              <td>
                It uses one that was deleted or can't be read. Take it off the repository, or off its folder if it comes
                from there, or put it back.
              </td>
            </tr>
          </Table>
          <p>
            When a profile and a variable are both the reason, the row says just <Ui>Changed</Ui> or <Ui>Missing</Ui>.
            On a phone, anything that changed says <Ui>Changed</Ui>.
          </p>
        </>
      ),
    },
    {
      id: 'folders',
      title: 'Folders',
      body: (
        <>
          <p>
            Every repository in a folder uses the{' '}
            <GuideLink to="assigning" part="folders">
              profiles assigned to the folder
            </GuideLink>
            . A repository is in one folder at most, and these folders can't hold other folders.
          </p>
          <p>
            Folders exist only in Repotted, so nothing on GitHub changes when you make or delete one. The repositories
            of a deleted folder stop getting its profiles, but keep what was already applied.
          </p>
          <p>
            The folders on the pages for profiles, rulesets, and the rest only sort the list, and can hold other
            folders.
          </p>
        </>
      ),
    },
    {
      id: 'renamed-on-github',
      title: 'After you rename a repository on GitHub',
      body: (
        <>
          <p>
            Repotted knows a repository by its name. If you rename it on GitHub, or move it to another owner, put it in
            its folder again, and give it its profiles, variables, and full section ownership again.
          </p>
          <p>
            If it has own settings and you keep your profiles on GitHub or in a folder on your computer, change{' '}
            <code>apply_to</code> in their file to the new name, and move the file to match, such as{' '}
            <code>repositories/octo-org/new-name.yaml</code>. If you keep your profiles in this browser, add the own
            settings again.
          </p>
        </>
      ),
    },
  ],
};
