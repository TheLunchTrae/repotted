import type { GuidePage } from '../page.js';
import { GuideLink, Ui } from '../parts.js';

export const troubleshooting: GuidePage = {
  slug: 'troubleshooting',
  title: 'Troubleshooting',
  summary: 'Common problems and messages, what causes them, and how to fix them.',
  sections: [
    {
      id: 'repository-missing',
      title: "A repository isn't in the list",
      body: (
        <ul>
          <li>
            Install the Repotted App on it with <Ui>Add repositories</Ui>, then click <Ui>Sync</Ui> or <Ui>Refresh</Ui>.
          </li>
          <li>Check that you're an administrator of it. Repotted lists no others.</li>
          <li>
            Look for a filter, a hidden owner, or <Ui>Show hidden</Ui> above the list. Archived repositories start out
            hidden.
          </li>
        </ul>
      ),
    },
    {
      id: 'needs-access',
      title: 'A change says that it needs access',
      body: (
        <>
          <p>
            GitHub wouldn't let Repotted make that change. Either the Repotted App hasn't been given the permission it
            names, or you aren't an administrator of the repository. Click <Ui>Review App access</Ui>, or{' '}
            <Ui>Install the App</Ui> if it isn't installed there, have an owner accept the permission, and click{' '}
            <Ui>Review again</Ui>. Or leave the change out, and apply the rest.
          </p>
          <p>
            When Repotted starts to need a new permission, GitHub asks the owner of each account or organization to
            accept it. Until then, the <Ui>Repositories</Ui> page names the owner and what's missing, and settings that
            need it are turned off while you edit an apply. <Ui>Review on GitHub</Ui> opens the page where an owner can
            accept it.
          </p>
        </>
      ),
    },
    {
      id: 'github-refused',
      title: 'GitHub refused a change that looked fine',
      body: (
        <>
          <p>Some limits show only when a change is made. The most common are:</p>
          <ul>
            <li>An organization's own policy forbids the setting.</li>
            <li>The feature needs a paid plan, or a payment method on the account.</li>
          </ul>
          <p>
            What was written before the refusal stays. Leave the refused change out, and review again to apply the rest.
          </p>
          <p>
            What Repotted knows beforehand, it leaves out by itself. The review then has a note that starts with{' '}
            <Ui>Skipped</Ui>, such as for rulesets on a private repository on GitHub's free plan.
          </p>
        </>
      ),
    },
    {
      id: 'repository-changed',
      title: 'It says that the repository changed since the review',
      body: (
        <p>
          Someone, or something, changed a setting between your review and your click. Nothing was written. If the page
          shows a new review, look at it and apply that. Otherwise click <Ui>Review again</Ui>, or open the repository
          and start a new apply.
        </p>
      ),
    },
    {
      id: 'still-profile-changed',
      title: 'A row still says that its profile changed',
      body: (
        <>
          <p>
            An apply that left something out or had one-off edits doesn't count as complete. Review an apply again and
            apply all of it. If there's nothing to change, click <Ui>Mark as applied</Ui>.
          </p>
          <p>
            If you never want that change on this repository, give the repository{' '}
            <GuideLink to="assigning" part="own-settings">
              own settings
            </GuideLink>{' '}
            that say so.
          </p>
        </>
      ),
    },
    {
      id: 'no-effect',
      title: "A setting in a profile doesn't take effect",
      body: (
        <p>
          Another of the repository's profiles, or its own settings, sets it too and wins. The review shows the setting
          grayed out, and says what decides it. Change it there, or change{' '}
          <GuideLink to="assigning" part="order">
            the order
          </GuideLink>
          .
        </p>
      ),
    },
    {
      id: 'changed-back',
      title: 'An apply changed a setting back',
      body: (
        <p>
          Someone changed it on GitHub by hand, and a profile sets it to something else. If the new value is right,
          change it in the profile, or in the repository's own settings.
        </p>
      ),
    },
    {
      id: 'changes-not-saved',
      title: 'The card at the top is red',
      body: (
        <>
          <p>Something couldn't be written to GitHub. Click the card to see what and why.</p>
          <ul>
            <li>
              If GitHub couldn't be reached, <Ui>Try again</Ui> is enough.
            </li>
            <li>
              If the commit was refused, a ruleset on your config repository probably requires pull requests. Let
              yourself bypass it.
            </li>
            <li>
              If it says <Ui>Changed both here and on GitHub</Ui>, click <Ui>Choose a version</Ui>. On the{' '}
              <Ui>Profiles</Ui> page, pick <Ui>Keep mine</Ui> or <Ui>Use GitHub's</Ui>, which covers every profile named
              there. To keep both, duplicate yours under another name first.
            </li>
            <li>
              If it's under <Ui>Repository list</Ui>, keep the tab open until it's saved. Those changes are lost with
              the tab.
            </li>
          </ul>
        </>
      ),
    },
    {
      id: 'profiles-gone',
      title: 'My profiles are gone',
      body: (
        <>
          <p>
            Profiles kept in a browser are only there: not in your other browsers, and not after you clear the site's
            data. If you keep them in a GitHub repository and this browser didn't find it, connect it with{' '}
            <Ui>Use a GitHub repository…</Ui> in <Ui>Settings</Ui>.
          </p>
          <p>
            To keep it from happening again,{' '}
            <GuideLink to="keeping-profiles" part="create-a-repository">
              keep them on GitHub
            </GuideLink>
            .
          </p>
        </>
      ),
    },
    {
      id: 'another-tab',
      title: 'It says that Repotted is open in another tab',
      body: (
        <p>
          Repotted works in one tab at a time. Go on in the other one, or close it and click <Ui>Reload</Ui>.
        </p>
      ),
    },
    {
      id: 'rate-limit',
      title: "GitHub's rate limit is used up",
      body: (
        <p>
          Repotted says when you can go on, if GitHub tells it. Nothing is lost while you wait, but an apply that it
          stopped doesn't go on by itself. When the time is up, click <Ui>Review again</Ui> on the apply's page, or, if
          you left that page, <Ui>Try again</Ui> in the card at the top.
        </p>
      ),
    },
    {
      id: 'report',
      title: 'Report another problem',
      body: (
        <p>
          Open an <a href="https://github.com/TheLunchTrae/repotted/issues">issue on GitHub</a>.
        </p>
      ),
    },
  ],
};
