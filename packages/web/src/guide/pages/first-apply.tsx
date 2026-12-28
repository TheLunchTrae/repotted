import type { GuidePage } from '../page.js';
import { GuideLink, Note, Steps, Ui } from '../parts.js';

export const firstApply: GuidePage = {
  slug: 'first-apply',
  title: 'Your first apply',
  summary: 'Go from signing in to a first change on one repository, and see each step before it happens.',
  introduction: (
    <p>
      You need a GitHub account, and a repository that you administer. Pick one where a small change doesn't matter.
      Nothing on GitHub changes until step 6.
    </p>
  ),
  sections: [
    {
      id: 'sign-in',
      title: '1. Sign in',
      body: (
        <>
          <p>
            Open <a href="/">repotted.dev</a>, click <Ui>Sign in with GitHub</Ui>, and approve the Repotted App on
            GitHub. This tells Repotted who you are. It doesn't give it any repositories yet.
          </p>
        </>
      ),
    },
    {
      id: 'add-a-repository',
      title: '2. Choose a repository',
      body: (
        <>
          <Steps>
            <li>
              Click <Ui>Add repositories</Ui>. GitHub opens in a new tab.
            </li>
            <li>
              Choose your account, or an organization you own, and then <strong>Only select repositories</strong>. Pick
              the repository you want to try, and install the App.
            </li>
            <li>
              Go back to Repotted and click the <Ui>Refresh</Ui> button at the top, beside your account. It may show
              only its icon, two arrows in a circle. The repository is now in the list.
            </li>
          </Steps>
          <p>
            You can add or remove repositories the same way at any time.{' '}
            <GuideLink to="access">Sign in and give access</GuideLink> says what the App may do and why.
          </p>
        </>
      ),
    },
    {
      id: 'make-a-profile',
      title: '3. Make a small profile',
      body: (
        <>
          <Steps>
            <li>
              Open <Ui>Profiles</Ui> and click <Ui>New profile</Ui>. In a narrow window, <Ui>Profiles</Ui> is in the
              menu at the top right.
            </li>
            <li>
              Name it <code>base</code>. Leave <Ui>Nothing</Ui> selected under <Ui>Start from</Ui>, and{' '}
              <Ui>Any owner</Ui> under <Ui>For repositories owned by</Ui>. Click <Ui>Create</Ui>.
            </li>
            <li>
              The editor opens. Every setting says that it's not managed. On the <Ui>Repository</Ui> tab, under{' '}
              <Ui>Pull requests</Ui>, set <Ui>Delete head branches after merge</Ui> to <Ui>On</Ui>. Or pick another
              setting you care about; <Ui>Find a setting</Ui> searches them all.
            </li>
            <li>
              Click <Ui>Save</Ui>.
            </li>
          </Steps>
          <p>
            You now have a profile with one setting. Everything else about a repository is outside it, so applying it
            can't touch anything else.
          </p>
          <Note>
            <p>
              <strong>Already have a repository set up just right?</strong> Under <Ui>Start from</Ui>, select{' '}
              <Ui>A repository</Ui>, pick it, and click <Ui>Capture</Ui>. Repotted reads its setup into the profile,
              which shows in the list when it's ready. Such a profile manages a lot at once, so go through it before you
              apply it to other repositories.{' '}
              <GuideLink to="profiles" part="capture">
                Start from a repository
              </GuideLink>{' '}
              says what to look for.
            </p>
          </Note>
        </>
      ),
    },
    {
      id: 'compare',
      title: '4. Compare it with the repository',
      body: (
        <>
          <p>
            Open <Ui>Repositories</Ui> and click the repository. In its panel, pick <code>base</code> under{' '}
            <Ui>Compare with a profile</Ui> and click <Ui>Compare</Ui>.
          </p>
          <p>
            The page shows what GitHub has now and what the profile sets, for each setting that differs. If it finds no
            differences, the repository is already the way the profile says. Pick another setting in step 3 to see one.
          </p>
          <p>Comparing is optional, and always safe. Use it whenever you want to look without starting anything.</p>
        </>
      ),
    },
    {
      id: 'review',
      title: '5. Review the apply',
      body: (
        <>
          <Steps>
            <li>
              Go back to the repository's panel, pick <code>base</code> again, and click <Ui>Apply</Ui>. Despite its
              name, this doesn't write anything yet.
            </li>
            <li>
              The first page is for one-off edits, which change something for this apply only. You don't need any, so
              click <Ui>Review changes</Ui>.
            </li>
            <li>
              Read the review. Each change shows the value before and after, and has <Ui>Leave out</Ui> beside it in
              case you don't want it. If there's nothing to apply, the repository already has the setting: go back to
              step 3 and pick another.
            </li>
          </Steps>
          <p>
            At the top, <Ui>Add base to this repository's profiles when it applies</Ui> is selected. Leave it that way:
            Repotted then remembers that this repository uses the profile, and tells you when the profile changes.
          </p>
        </>
      ),
    },
    {
      id: 'apply',
      title: '6. Apply it',
      body: (
        <>
          <p>
            Click <Ui>Apply</Ui>. Repotted asks once more and names the repository. Click <Ui>Apply now</Ui>, and it
            writes the change to GitHub.
          </p>
          <p>
            Repotted checks the repository right before it writes. If someone changed it since your review, nothing is
            written, and you see the new situation instead.
          </p>
          <p>
            Back on the list, the repository's row has a <code>base</code> tag. Open the repository's settings on
            GitHub, and you'll see the change there.
          </p>
          <Note>
            <p>
              <strong>Changed your mind?</strong> An apply has no undo button. Set the value back in the profile and
              apply again, or change it on GitHub. Taking the setting out of the profile only stops Repotted from
              managing it; the repository keeps the value it has.
            </p>
          </Note>
        </>
      ),
    },
    {
      id: 'after',
      title: 'What to do next',
      body: (
        <ul>
          <li>
            <strong>Decide where your profiles live.</strong> Right now, only this browser has them, and clearing its
            data deletes them.{' '}
            <GuideLink to="keeping-profiles" part="create-a-repository">
              Keep them in a GitHub repository
            </GuideLink>{' '}
            before you make many: folders and the lists of who uses what stay behind when you move.
          </li>
          <li>
            <strong>Do it to several repositories.</strong> Select them on the list, pick the profile, and click{' '}
            <Ui>Review apply</Ui>. See{' '}
            <GuideLink to="applying" part="several">
              Apply to several repositories
            </GuideLink>
            .
          </li>
          <li>
            <strong>Give a whole folder its profiles.</strong> Repositories you put in it get them too. See{' '}
            <GuideLink to="assigning" part="folders">
              Give a folder its profiles
            </GuideLink>
            .
          </li>
          <li>
            <strong>Protect your main branches.</strong> Add a ruleset to the profile. See{' '}
            <GuideLink to="profiles" part="rulesets">
              Rulesets in a profile
            </GuideLink>
            .
          </li>
        </ul>
      ),
    },
  ],
};
