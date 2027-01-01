import type { GuidePage } from '../page.js';
import { GuideLink, Note, Ui } from '../parts.js';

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
            <Ui>Compare</Ui> in a repository's panel shows each setting that differs, with what GitHub has now and what
            the profile wants. It changes nothing.
          </p>
          <p>
            A comparison is about that one profile. It leaves out the repository's other profiles and its own settings.
          </p>
        </>
      ),
    },
    {
      id: 'start',
      title: 'What an apply covers',
      body: (
        <>
          <p>
            Each of these opens a review first, <Ui>Apply</Ui> included:
          </p>
          <ul>
            <li>
              <Ui>Review apply</Ui> in a repository's panel covers all of its profiles, in order. <Ui>Apply</Ui>, beside{' '}
              <Ui>Compare</Ui>, covers only the profile you pick there.
            </li>
            <li>
              With several repositories selected, <Ui>Review apply</Ui> covers the one profile you pick, in each of
              them.
            </li>
            <li>
              <Ui>Apply</Ui> under <Ui>Profiles and variables</Ui> in a folder's <Ui>Edit</Ui> menu covers all the
              profiles of every repository in the folder.
            </li>
            <li>
              <Ui>Review apply to N repositories</Ui> above the list covers every repository whose profiles changed,
              whatever you search or filter for, except those of owners you don't show, those marked{' '}
              <Ui>Not applied</Ui>, and hidden ones unless <Ui>Show hidden</Ui> is on.
            </li>
          </ul>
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
          <p>
            <Ui>Leave out</Ui> drops a change from this apply only. The profile keeps it.
          </p>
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
          <p>
            The review starts with <Ui>All repositories</Ui>, which lists each change and the repositories it affects.{' '}
            <Ui>Leave out everywhere</Ui> drops a change from all of them, and deselecting <Ui>In this batch</Ui> skips
            one repository.
          </p>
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
            Under <Ui>Change settings once</Ui>, in the panel of one or several repositories, <Ui>Edit</Ui> opens the
            same editor as for a profile. What you set there is reviewed and applied, and nothing is saved to a profile.
          </p>
          <p>
            <Ui>Import</Ui> there starts from a file instead. See{' '}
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
