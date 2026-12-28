import type { GuidePage } from '../page.js';
import { GuideLink, Steps, Table, Ui } from '../parts.js';

export const repositories: GuidePage = {
  slug: 'repositories',
  title: 'Repositories and folders',
  summary: 'Search, filter, and sort the list of repositories, and group them in folders that can have profiles.',
  sections: [
    {
      id: 'the-list',
      title: 'What the list shows',
      body: (
        <>
          <p>
            The <Ui>Repositories</Ui> page lists each repository that the Repotted App is installed on and that you
            administer. Your folders come first, then the rest by owner. One that's missing probably{' '}
            <GuideLink to="access" part="choose-repositories">
              isn't given to the App
            </GuideLink>{' '}
            yet.
          </p>
          <p>
            Tags on a row are the profiles the repository uses. If there are many, one tag gives the number. A note on
            the row says when something needs your attention:
          </p>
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
            On a phone, anything that changed says just <Ui>Changed</Ui>. On any screen, when a profile and a variable
            are both the reason, the row says just <Ui>Changed</Ui> or <Ui>Missing</Ui>. Open the repository to see
            which.
          </p>
        </>
      ),
    },
    {
      id: 'the-panel',
      title: 'Open a repository',
      body: (
        <>
          <p>
            Click a repository to open its panel. If others are selected, click <Ui>Deselect all</Ui> first. From the
            panel you can:
          </p>
          <ul>
            <li>
              put it in a folder, or take it out with <Ui>No folder</Ui>
            </li>
            <li>
              choose its <GuideLink to="assigning">profiles</GuideLink>,{' '}
              <GuideLink to="variables-and-secrets">variables</GuideLink>, and{' '}
              <GuideLink to="assigning" part="own-settings">
                own settings
              </GuideLink>
            </li>
            <li>
              <GuideLink to="applying">compare it with a profile, or apply one</GuideLink>
            </li>
            <li>
              <GuideLink to="applying" part="once">
                change its settings once
              </GuideLink>
              , without a profile
            </li>
            <li>
              <GuideLink to="profiles" part="capture">
                capture it as a new profile
              </GuideLink>
            </li>
          </ul>
        </>
      ),
    },
    {
      id: 'find',
      title: 'Search, filter, and sort',
      body: (
        <>
          <p>
            Press <kbd>/</kbd> to go to the search field, and <kbd>Esc</kbd> to clear it. <Ui>Filter</Ui> narrows the
            list to public or private repositories, archived ones or not, and topics. If you have repositories of
            several owners, <Ui>All owners</Ui> picks whose show. <Ui>Sort</Ui> can order them by name or by last push.
          </p>
          <p>
            If the list looks too short, check for filter chips under the search field, for hidden owners, and for{' '}
            <Ui>Show hidden</Ui>.
          </p>
        </>
      ),
    },
    {
      id: 'folders',
      title: 'Sort them into folders',
      body: (
        <>
          <Steps>
            <li>Select repositories with the box beside each, if you want to fill the folder at once.</li>
            <li>
              Click <Ui>New folder</Ui>, name it, and click <Ui>Create folder</Ui>.
            </li>
            <li>
              Later, drag repositories onto the folder. Or select them, choose it under <Ui>Move to a folder</Ui> in the
              panel, and click <Ui>Move</Ui>.
            </li>
          </Steps>
          <p>
            A repository is in one folder at most, and folders can't hold other folders. The folders exist only in
            Repotted, so nothing on GitHub changes when you make or delete one. The repositories of a deleted folder
            stop getting its profiles, but keep what was already applied.
          </p>
          <p>
            You can also{' '}
            <GuideLink to="assigning" part="folders">
              {' '}
              assign profiles to a folder{' '}
            </GuideLink>
            , which every repository in it then uses .
          </p>
        </>
      ),
    },
    {
      id: 'order',
      title: 'Reorder folders and repositories',
      body: (
        <>
          <p>
            You can put your folders in order, and the repositories inside each folder. Drag a row on a computer. On a
            phone or tablet, drag it by the dots at its start. A line shows where it will go, and a frame shows the
            folder that takes it. Press <kbd>Esc</kbd> before you let go to leave everything as it was.
          </p>
          <p>
            Without dragging, choose <Ui>Reorder</Ui> or <Ui>Reorder folders</Ui> in a folder's <Ui>Edit</Ui> menu,
            which is <Ui>⋯</Ui> on a phone, and use <Ui>↑</Ui> and <Ui>↓</Ui>. Your order inside a folder shows while{' '}
            <Ui>Sort</Ui> is <Ui>Name, A to Z</Ui>.
          </p>
          <p>
            This changes only the list. The order in which profiles apply is{' '}
            <GuideLink to="assigning" part="order">
              set on the repository
            </GuideLink>
            . The pages for profiles, rulesets, and the rest have folders that you order the same way. Those only sort
            the list, and can hold other folders.
          </p>
        </>
      ),
    },
    {
      id: 'hide',
      title: 'Hide repositories',
      body: (
        <>
          <p>
            Click <Ui>Hide from list</Ui> in a repository's panel, or in the panel for several selected ones. To see
            hidden ones again, click <Ui>Show hidden</Ui> above the list, and <Ui>Show in list</Ui> to bring one back
            for good.
          </p>
          <p>
            Archived repositories start out hidden, unless they're in a folder or have profiles, variables, or settings
            of their own.
          </p>
        </>
      ),
    },
    {
      id: 'on-a-phone',
      title: 'On a phone',
      body: (
        <p>
          Repotted works on a phone too. The pages are in the menu at the top right. A repository opens as a screen of
          its own, with <Ui>Repositories</Ui> at the top to go back. The panel for selected repositories comes after the
          list. When you edit or review, the main button stays in view and the rest are under <Ui>More</Ui>.
        </p>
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
