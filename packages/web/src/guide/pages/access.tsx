import type { GuidePage } from '../page.js';
import { GuideLink, Steps, Table, Ui } from '../parts.js';

export const access: GuidePage = {
  slug: 'access',
  title: 'Sign in and give access',
  summary:
    'How sign-in works, which repositories Repotted can access, the permissions it uses, and how to revoke access.',
  sections: [
    {
      id: 'sign-in',
      title: 'Sign in and out',
      body: (
        <>
          <p>
            Click <Ui>Sign in with GitHub</Ui> and approve the Repotted App. That tells Repotted who you are. Which
            repositories it reaches is a separate choice, described below. The sign-in lasts in that browser until you
            sign out, or until you haven't used Repotted for six months. Each browser signs in on its own.
          </p>
          <p>
            To sign out, open the account menu at the top right and click <Ui>Sign out</Ui>. If a profile has unsaved
            changes, or GitHub doesn't have your latest ones, Repotted asks first. An apply that you haven't confirmed
            is dropped, and so is a capture that's still running. While Repotted is writing to GitHub, you have to wait
            until it has finished.
          </p>
          <p>
            Signing out also has GitHub revoke the token this browser was using. It ends the sign-in in every tab of
            this browser, and in no other browser or on the command line.
          </p>
          <p>
            Use Repotted in one tab at a time. A second tab says that it's open in another one, so that two tabs can't
            save over each other. This guide is a page of its own, so you can keep it open beside the app.
          </p>
        </>
      ),
    },
    {
      id: 'choose-repositories',
      title: 'Choose the repositories it can reach',
      body: (
        <>
          <p>
            Repotted reaches only the repositories that the Repotted App is installed on, and lists only those that you
            administer.
          </p>
          <Steps>
            <li>
              Click <Ui>Add repositories</Ui>, on the <Ui>Repositories</Ui> page or in the account menu.
            </li>
            <li>
              On GitHub, pick the account or organization, then all of its repositories or selected ones. In an
              organization you don't own, GitHub sends your request to an owner.
            </li>
            <li>
              Back in Repotted, click the button beside your account, <Ui>Sync</Ui> or <Ui>Refresh</Ui>, to read the
              list again. At some window sizes, it shows only its icon.
            </li>
          </Steps>
        </>
      ),
    },
    {
      id: 'permissions',
      title: 'Permissions',
      body: (
        <>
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
          <p>Repotted acts as you, so it can never do more on a repository than your own account can.</p>
        </>
      ),
    },
    {
      id: 'missing-permissions',
      title: 'When a permission is missing',
      body: (
        <>
          <p>
            When Repotted starts to need a new permission, GitHub asks the owner of each account or organization to
            accept it. Until then, the <Ui>Repositories</Ui> page names the owner and what's missing, and settings that
            need it are turned off while you edit an apply.
          </p>
          <p>
            Click <Ui>Review on GitHub</Ui> to open the page where an owner can accept it, then read the list again with{' '}
            <Ui>Sync</Ui> or <Ui>Refresh</Ui>.
          </p>
        </>
      ),
    },
    {
      id: 'take-access-away',
      title: 'Revoke access',
      body: (
        <ul>
          <li>
            <strong>From one repository, or all of them:</strong> in your GitHub settings, open{' '}
            <strong>Applications</strong>, then <strong>Installed GitHub Apps</strong>. Configure the Repotted App to
            change its repositories, or uninstall it. For an organization, an owner does this in the organization's
            settings, under <strong>GitHub Apps</strong>.
          </li>
          <li>
            <strong>From your account:</strong> on the same page, open <strong>Authorized GitHub Apps</strong> and
            revoke the Repotted App. That ends every sign-in, in every browser and on the command line. It doesn't
            uninstall the App.
          </li>
        </ul>
      ),
    },
    {
      id: 'where-the-sign-in-is',
      title: 'Where the sign-in is kept',
      body: (
        <p>
          Repotted's server hands your browser a cookie that the page itself can't read, and keeps no copy. The app gets
          a short-lived token from it and uses that to talk to GitHub straight from your browser. The command line has{' '}
          <GuideLink to="command-line" part="sign-in">
            a sign-in of its own
          </GuideLink>
          .
        </p>
      ),
    },
  ],
};
