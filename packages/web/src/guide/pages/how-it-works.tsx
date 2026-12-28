import type { GuidePage } from '../page.js';
import { GuideLink, Note, Table, Ui } from '../parts.js';

export const howItWorks: GuidePage = {
  slug: 'how-it-works',
  title: 'How Repotted works',
  summary: 'The ideas you need before you start: profiles, repositories, reviews, and where it is all kept.',
  sections: [
    {
      id: 'the-pieces',
      title: 'The pieces, and how they fit',
      body: (
        <>
          <ul class="guide-flow">
            <li>
              <strong>Profiles</strong>
              <span>What a repository's setup should be.</span>
            </li>
            <li>
              <strong>Repositories</strong>
              <span>Each one lists the profiles it uses.</span>
            </li>
            <li>
              <strong>Review</strong>
              <span>What would change on GitHub.</span>
            </li>
            <li>
              <strong>Apply</strong>
              <span>The changes you agreed to, written to GitHub.</span>
            </li>
          </ul>
          <ul>
            <li>
              A <strong>profile</strong> describes how a repository should be set up. You make it from nothing, or by
              capturing a repository you already like.
            </li>
            <li>
              A <strong>repository</strong> uses one profile or several. You give them to it yourself, or by putting the
              repository in a folder that has them.
            </li>
            <li>
              A <strong>review</strong> compares the repository on GitHub with what its profiles say, and lists each
              difference.
            </li>
            <li>
              An <strong>apply</strong> writes those differences to GitHub, once you confirm.
            </li>
          </ul>
          <p>
            Profiles can be kept in a GitHub repository of your own, called your <strong>config repository</strong>.
            That's optional, and worth doing early:{' '}
            <GuideLink to="keeping-profiles">Where your profiles are kept</GuideLink> says why.
          </p>
        </>
      ),
    },
    {
      id: 'only-what-it-names',
      title: 'A profile manages only what it names',
      body: (
        <>
          <p>
            A new profile is empty, and an empty profile changes nothing. In the editor, every setting starts as{' '}
            <Ui>Not managed: each repository keeps its own</Ui>. Once you give it a value, the profile manages that
            setting, and nothing else.
          </p>
          <p>
            So a profile can be small. One that only turns off wikis is a perfectly good profile, and safe to apply
            anywhere. You can add to it later.
          </p>
          <p>
            The same goes for lists. If a profile names one ruleset, the other rulesets on a repository stay. Inside the
            ruleset it names, though, a list such as its rules is replaced as a whole. To make the profiles the complete
            list, so that everything else is deleted, you have to turn on{' '}
            <GuideLink to="assigning" part="ownership">
              full section ownership
            </GuideLink>{' '}
            yourself.
          </p>
        </>
      ),
    },
    {
      id: 'saving-is-not-applying',
      title: 'Saving is not applying',
      body: (
        <>
          <p>
            This is the one to remember. Saving a profile changes your description of the setup. Applying changes the
            repositories.
          </p>
          <Table headings={['When you', 'What changes']}>
            <tr>
              <td>Capture or compare a repository</td>
              <td>Nothing. Both only read from GitHub.</td>
            </tr>
            <tr>
              <td>Save a profile</td>
              <td>The profile. No repository's settings change.</td>
            </tr>
            <tr>
              <td>Give a repository a profile</td>
              <td>Repotted's list of what the repository uses. The repository stays as it is.</td>
            </tr>
            <tr>
              <td>
                Click <Ui>Review apply</Ui> or <Ui>Review changes</Ui>
              </td>
              <td>Nothing. You see what an apply would do.</td>
            </tr>
            <tr>
              <td>
                Click <Ui>Apply now</Ui>
              </td>
              <td>The repository on GitHub.</td>
            </tr>
          </Table>
          <p>
            After you save a change that gives repositories something new, Repotted asks whether to review an apply to
            them. If you say <Ui>Not now</Ui>, their rows say <Ui>Profile changed</Ui> until you do.
          </p>
          <p>
            There's one shortcut: when you change the value of a shared variable, Repotted asks where to update it, and
            writes it there when you confirm.
          </p>
        </>
      ),
    },
    {
      id: 'several-profiles',
      title: 'A repository can use several profiles',
      body: (
        <>
          <p>
            Instead of one long profile for each repository, keep what they all share in one profile and what differs in
            others. They apply in order, and <strong>the later one wins</strong> when two set the same thing:
          </p>
          <ol class="guide-layers">
            <li>
              <strong>The folder's profiles</strong>
              <span>What every repository in the folder gets.</span>
            </li>
            <li>
              <strong>The repository's own list of profiles</strong>
              <span>What you add to this repository.</span>
            </li>
            <li>
              <strong>The repository's own settings</strong>
              <span>What only this repository needs. Always last.</span>
            </li>
          </ol>
          <p>
            For example, a folder named <code>Work</code> has the profile <code>base</code>, which turns wikis off. One
            repository in it also uses <code>docs</code>, which turns the wiki on. That repository gets a wiki, and
            everything else from <code>base</code>.
          </p>
          <p>
            Repositories point at profiles, never the other way around. A profile doesn't know or list who uses it, so
            you can change what a repository uses without touching the profile.
          </p>
        </>
      ),
    },
    {
      id: 'reusable-parts',
      title: 'Profiles can share parts',
      body: (
        <p>
          A ruleset, environment, Actions policy, or variable that several profiles need can be a file of its own. The
          profiles link to it, so you change it in one place. That's what the <Ui>Actions policies</Ui>,{' '}
          <Ui>Rulesets</Ui>, <Ui>Environments</Ui>, and <Ui>Variables</Ui> pages at the top of the app are for. You
          don't need them to start; see{' '}
          <GuideLink to="shared-definitions">Reuse rulesets, environments, and policies</GuideLink> when you do.
        </p>
      ),
    },
    {
      id: 'changed-or-drifted',
      title: "What the list tells you, and what it doesn't",
      body: (
        <>
          <p>
            The <Ui>Repositories</Ui> page remembers which version of each profile you last applied.{' '}
            <Ui>Profile changed</Ui> means that a profile, or the list of them, is different from what you applied.{' '}
            <Ui>Not applied</Ui> means that none of them has been applied there yet.
          </p>
          <Note>
            <p>
              It doesn't mean that Repotted has checked the repository. If someone changes a setting on GitHub by hand,
              the row still looks fine. To find that out, click <Ui>Compare</Ui> or <Ui>Review apply</Ui>, which read
              the repository again.
            </p>
          </Note>
        </>
      ),
    },
    {
      id: 'words',
      title: "Words you'll see",
      body: (
        <dl class="guide-words">
          <dt>Profile</dt>
          <dd>
            A file that describes how a repository should be set up. The app edits it for you; you never have to see the
            file.
          </dd>
          <dt>Capture</dt>
          <dd>Read a repository's setup from GitHub into a new profile.</dd>
          <dt>Compare</dt>
          <dd>List how a repository differs from a profile, and change nothing.</dd>
          <dt>Review</dt>
          <dd>The page before an apply. It lists each change, and lets you leave some out.</dd>
          <dt>Apply</dt>
          <dd>Write the reviewed changes to a repository on GitHub.</dd>
          <dt>One-off edit</dt>
          <dd>A change for one apply only. It isn't saved to any profile.</dd>
          <dt>Own settings</dt>
          <dd>Settings that belong to one repository and apply over all of its profiles.</dd>
          <dt>Draft</dt>
          <dd>Part of a profile that you've saved but don't want applied yet.</dd>
          <dt>Config repository</dt>
          <dd>The GitHub repository that holds your profiles, if you keep them on GitHub.</dd>
          <dt>Repotted App</dt>
          <dd>The GitHub App that lets Repotted reach your repositories. You choose which ones on GitHub.</dd>
          <dt>Ruleset, environment, Actions policy</dt>
          <dd>
            GitHub's own features. A{' '}
            <a href="https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets">
              ruleset
            </a>{' '}
            protects branches or tags, an{' '}
            <a href="https://docs.github.com/en/actions/concepts/workflows-and-actions/deployment-environments">
              environment
            </a>{' '}
            controls deployments, and an <a href="https://docs.github.com/en/rest/actions/policies">Actions policy</a>{' '}
            limits who and what can start workflows.
          </dd>
        </dl>
      ),
    },
  ],
};
