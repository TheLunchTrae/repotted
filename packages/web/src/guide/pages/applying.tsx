import type { GuidePage } from '../page.js';
import { GuideLink, Note, Steps, Table, Ui } from '../parts.js';

export const applying: GuidePage = {
  slug: 'applying',
  title: 'Compare, review, and apply',
  summary: 'Compare a repository with a profile, review the diff, and apply it to one repository or several.',
  sections: [
    {
      id: 'compare',
      title: 'Compare a repository with a profile',
      body: (
        <>
          <p>
            Open a repository, pick a profile under <Ui>Compare with a profile</Ui> or{' '}
            <Ui>Compare with another profile</Ui>, and click <Ui>Compare</Ui>. You see each setting that differs, with
            what GitHub has now and what the profile wants.
          </p>
          <p>
            To see what already matches too, turn off <Ui>Differs from GitHub</Ui>. <Ui>Compare again</Ui> reads
            everything once more.
          </p>
          <p>
            A comparison is about that one profile. It leaves out the repository's other profiles and its own settings.
          </p>
        </>
      ),
    },
    {
      id: 'start',
      title: 'Start an apply',
      body: (
        <>
          <p>
            None of these changes a repository yet, not even <Ui>Apply</Ui>. Each leads to a review first.
          </p>
          <Table headings={['To apply', 'Do this']}>
            <tr>
              <td>All of a repository's profiles, in order</td>
              <td>
                Open the repository and click <Ui>Review apply</Ui>.
              </td>
            </tr>
            <tr>
              <td>One profile</td>
              <td>
                Open the repository, pick the profile, and click <Ui>Apply</Ui>.
              </td>
            </tr>
            <tr>
              <td>One profile to several repositories</td>
              <td>
                Select them, pick the profile in the panel, and click <Ui>Review apply</Ui>.
              </td>
            </tr>
            <tr>
              <td>All the profiles of every repository in a folder</td>
              <td>
                Choose <Ui>Profiles and variables</Ui> in the folder's <Ui>Edit</Ui> menu, and click <Ui>Apply</Ui>, or{' '}
                <Ui>Save and apply</Ui> if you changed something there.
              </td>
            </tr>
            <tr>
              <td>Changed profiles to every repository that uses them</td>
              <td>
                Click <Ui>Review apply to N repositories</Ui> above the list. It covers every repository whose profiles
                changed, whatever you search or filter for, except those of owners you don't show, those marked{' '}
                <Ui>Not applied</Ui>, and hidden ones unless <Ui>Show hidden</Ui> is on.
              </td>
            </tr>
          </Table>
        </>
      ),
    },
    {
      id: 'review',
      title: 'Read the review',
      body: (
        <>
          <p>
            An apply that you start from one repository's panel has two steps. The first is for one-off edits: changes
            on top of the profiles, for this apply only. If you don't need any, click <Ui>Review changes</Ui>. The
            second step is the review, and <Ui>Back to edits</Ui> returns to the first. Every other apply of profiles
            starts at the review.
          </p>
          <p>
            If the repository doesn't use the profile yet, a box at the top says that it will be added to the
            repository's profiles. It starts out selected, so that Repotted remembers that the repository uses the
            profile, and tells you when the profile changes. Deselect it to use the profile just this once.
          </p>
          <p>
            The review lists each change by section, with the value now and the value after. Under a new entry, such as
            a ruleset or an environment, it lists what the entry holds. It leaves out what is unset or empty. A review
            note names each new ruleset that isn't active, or that someone can bypass.
          </p>
          <p>You can:</p>
          <ul>
            <li>
              <Ui>Leave out</Ui> a change. The profile keeps it, and <Ui>Put back</Ui> brings it back. To undo a one-off
              edit, go back to the edits.
            </li>
            <li>
              type in <Ui>Search this review</Ui> to check whether something would change
            </li>
            <li>
              click <Ui>Review again</Ui> to read GitHub and your profiles once more
            </li>
          </ul>
          <p>
            Until you click <Ui>Apply now</Ui>, the review exists only on this page. If you leave it, your one-off
            edits, what you left out, and the values you entered for secrets are gone. When you go to another page,
            Repotted asks first about edits and values, but not about what you left out.
          </p>
          <p>
            A setting that's grayed out isn't applied. The review says why: another setting turns it off, or another
            profile wins.
          </p>
          <p>
            When a change says that it needs something, such as <Ui>Needs Actions write</Ui>, GitHub would refuse it.{' '}
            <Ui>Apply</Ui> waits until you leave it out, or give the App access with <Ui>Review App access</Ui> and
            review again. When you apply to several repositories, only the ones that need access wait.
          </p>
        </>
      ),
    },
    {
      id: 'apply',
      title: 'Apply',
      body: (
        <>
          <p>
            Click <Ui>Apply</Ui>, check the names in the question, and click <Ui>Apply now</Ui>.
          </p>
          <p>
            Before it writes, Repotted reads the repository again. If it changed since your review, nothing is written,
            and you see what the apply needs now.
          </p>
          <p>
            If GitHub refuses a change partway, the changes before it stay, and the ones after it aren't written. The
            page says which change it was and why. Fix the cause, or leave the change out, and review again.
          </p>
          <p>
            An apply has no undo. To go back, set the old value in the profile and apply again. If you change it on
            GitHub instead, change the profile too, or the next apply changes it back. Taking the setting out of the
            profile only stops Repotted from managing it, and the repository keeps the value it has.
          </p>
          <Note>
            <p>
              An apply that leaves something out, has one-off edits, or is of only one of the repository's profiles
              doesn't count as having applied them all. The repository's row goes on saying that something is still to
              be applied.
            </p>
          </Note>
        </>
      ),
    },
    {
      id: 'several',
      title: 'Apply to several repositories',
      body: (
        <>
          <Steps>
            <li>
              On the <Ui>Repositories</Ui> page, select the repositories. The selection stays while you search.
            </li>
            <li>
              Pick a profile in the panel, and click <Ui>Review apply</Ui>.
            </li>
            <li>
              Read <Ui>All repositories</Ui>, which lists each change and the repositories it affects.{' '}
              <Ui>Leave out everywhere</Ui> drops a change from all of them.
            </li>
            <li>
              Look at each repository below it. Deselect <Ui>In this batch</Ui> to skip one.
            </li>
            <li>
              Click <Ui>Apply to N repositories</Ui>, check the list, and click <Ui>Apply now</Ui>.
            </li>
          </Steps>
          <p>
            Repositories are written one at a time. One that fails doesn't stop the others, and the page lists what
            didn't finish and why.
          </p>
        </>
      ),
    },
    {
      id: 'once',
      title: 'Change something once, without a profile',
      body: (
        <>
          <p>
            In the panel of a repository, or of several selected ones, click <Ui>Edit</Ui> under{' '}
            <Ui>Change settings once</Ui>. You get the same editor. What you set there is reviewed and applied, and
            nothing is saved to a profile.
          </p>
          <p>
            <Ui>Import</Ui>, beside it, starts from a file instead. See{' '}
            <GuideLink to="import-and-export" part="once">
              Apply a file once
            </GuideLink>
            .
          </p>
        </>
      ),
    },
    {
      id: 'queue',
      title: 'While it runs',
      body: (
        <>
          <p>
            Once you click <Ui>Apply now</Ui>, you can leave the page, or start another apply. Applies wait in a queue
            and run one repository at a time. Once you leave the page, a card at the top shows how far it is, and
            clicking it lists each repository.
          </p>
          <p>
            If you close the tab partway, the apply goes on when you open Repotted again. After more than an hour it
            asks first: <Ui>Continue</Ui> writes what's left, and <Ui>Discard</Ui> drops it. The values you entered for
            secrets are the exception. They're gone with the tab, and the card asks for them again.
          </p>
          <p>
            If an apply couldn't be finished while its page was open, the page says why, and <Ui>Review again</Ui>{' '}
            starts over from what GitHub has now. If you had left the page, the repository stays in the card with the
            reason: <Ui>Try again</Ui> writes what's left, <Ui>Open repository</Ui> takes you to it, and{' '}
            <Ui>Dismiss</Ui> leaves it as it is. If the repository changed since your review, there's no{' '}
            <Ui>Try again</Ui>: open it and review a new apply.
          </p>
          <p>You can't sign out while an apply runs. Signing out drops what's still waiting.</p>
        </>
      ),
    },
  ],
};
