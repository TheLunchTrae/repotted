import type { GuidePage } from '../page.js';
import { GuideLink, Note, Table, Ui } from '../parts.js';

export const howItWorks: GuidePage = {
  slug: 'how-it-works',
  title: 'How Repotted works',
  summary:
    'The core concepts: how profiles, repositories, reviews, and applies fit together, and how profiles combine.',
  sections: [
    {
      id: 'the-pieces',
      title: 'Core concepts',
      body: (
        <>
          <ul class="guide-flow">
            <li>
              <strong>Profiles</strong>
              <span>The intended configuration.</span>
            </li>
            <li>
              <strong>Repositories</strong>
              <span>Each one lists the profiles it uses.</span>
            </li>
            <li>
              <strong>Review</strong>
              <span>The diff between a repository and its profiles.</span>
            </li>
            <li>
              <strong>Apply</strong>
              <span>The changes you confirmed, written to GitHub.</span>
            </li>
          </ul>
          <ul>
            <li>
              A <strong>profile</strong> defines the configuration of a repository. You start with an empty one, or
              capture the configuration of an existing repository.
            </li>
            <li>
              A <strong>repository</strong> uses one or more profiles. You assign them to the repository itself, or to
              the folder it's in.
            </li>
            <li>
              A <strong>review</strong> compares the repository's current configuration on GitHub with its profiles, and
              lists each difference.
            </li>
            <li>
              An <strong>apply</strong> writes those differences to GitHub, after you confirm.
            </li>
          </ul>
          <p>
            Profiles can be stored in a GitHub repository of your own, called your <strong>config repository</strong>.
            That's optional. It makes your profiles available in any browser and records every change as a commit. If
            you want one, set it up before you sort repositories into folders and assign profiles, because those don't
            move with the profiles. See <GuideLink to="keeping-profiles">Where your profiles are kept</GuideLink>.
          </p>
        </>
      ),
    },
    {
      id: 'only-what-it-names',
      title: 'A profile manages only what it defines',
      body: (
        <>
          <p>
            A new profile is empty, and an empty profile changes nothing. In the editor, every setting starts as{' '}
            <Ui>Not managed: each repository keeps its own</Ui>. When you set a value, the profile manages that setting,
            and no others.
          </p>
          <p>
            A profile can be small. One that only turns off wikis is valid, and applying it leaves every other setting
            unchanged.
          </p>
          <p>
            The same applies to rulesets, environments, Actions policies, variables, and labels. If a profile defines
            one ruleset, the other rulesets on a repository stay. Inside that ruleset, a list such as its rules is
            replaced as a whole. To treat the profiles as the complete list and delete everything else, turn on{' '}
            <GuideLink to="assigning" part="ownership">
              full section ownership
            </GuideLink>
            , which is off by default.
          </p>
        </>
      ),
    },
    {
      id: 'saving-is-not-applying',
      title: 'Saving and applying are separate',
      body: (
        <>
          <p>Saving a profile updates the stored configuration. Applying writes it to the repositories on GitHub.</p>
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
              <td>Assign a profile to a repository</td>
              <td>Repotted's list of the repository's profiles. No repository's settings change.</td>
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
            After you save a change that affects repositories, Repotted asks whether to review an apply to them. If you
            choose <Ui>Not now</Ui>, their rows show <Ui>Profile changed</Ui> until you apply the profiles. If a review
            finds nothing to change, click <Ui>Mark as applied</Ui> instead.
          </p>
          <p>
            Shared variables have a shorter path. When you save a new value for one, Repotted asks where to update it,
            and writes it there when you confirm, without a separate apply.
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
            Put the configuration that repositories share in one profile, and the differences in others. Profiles apply
            in order, and <strong>the later one wins</strong> when two define the same setting:
          </p>
          <ol class="guide-layers">
            <li>
              <strong>The folder's profiles</strong>
              <span>Apply to every repository in the folder.</span>
            </li>
            <li>
              <strong>The repository's own list of profiles</strong>
              <span>Assigned to this repository.</span>
            </li>
            <li>
              <strong>The repository's own settings</strong>
              <span>Specific to this repository. Always last.</span>
            </li>
          </ol>
          <p>
            For example, a folder named <code>Work</code> has the profile <code>base</code>, which turns wikis off. One
            repository in it also uses <code>docs</code>, which turns the wiki on. That repository has its wiki on, and
            gets everything else from <code>base</code>.
          </p>
          <p>
            Repositories reference profiles, not the other way around. A profile doesn't list the repositories that use
            it, so assigning or removing it doesn't change the profile.
          </p>
        </>
      ),
    },
    {
      id: 'reusable-parts',
      title: 'Reusable definitions',
      body: (
        <p>
          A ruleset, environment, Actions policy, or variable that several profiles need can be stored in a file of its
          own. The profiles link to it, so you change it in one place. The <Ui>Actions policies</Ui>, <Ui>Rulesets</Ui>,{' '}
          <Ui>Environments</Ui>, and <Ui>Variables</Ui> pages at the top of the app manage these files. They're
          optional. See <GuideLink to="shared-definitions">Reuse rulesets, environments, and policies</GuideLink>.
        </p>
      ),
    },
    {
      id: 'changed-or-drifted',
      title: 'Profile status and drift',
      body: (
        <>
          <p>
            The <Ui>Repositories</Ui> page tracks which version of each profile you last applied.{' '}
            <Ui>Profile changed</Ui> means that a profile, or the list of them, differs from what you last applied.{' '}
            <Ui>Not applied</Ui> means that none of them has been applied there yet.
          </p>
          <Note>
            <p>
              This status doesn't detect drift. If someone changes a setting on GitHub by hand, the row doesn't show it.
              To check for drift, click <Ui>Compare</Ui> or <Ui>Review apply</Ui>, which read the repository again.
            </p>
          </Note>
        </>
      ),
    },
    {
      id: 'words',
      title: 'Terms',
      body: (
        <dl class="guide-words">
          <dt>Profile</dt>
          <dd>
            A YAML file that defines the configuration of repositories. The app's editor writes it for you, except for a
            few settings that you can change only in the file.
          </dd>
          <dt>Capture</dt>
          <dd>Read a repository's configuration from GitHub into a new profile.</dd>
          <dt>Compare</dt>
          <dd>Show the diff between a repository and a profile, without changing anything.</dd>
          <dt>Review</dt>
          <dd>The page before an apply. It lists each change, and you can leave changes out.</dd>
          <dt>Apply</dt>
          <dd>Write the reviewed changes to a repository on GitHub.</dd>
          <dt>One-off edit</dt>
          <dd>A change for one apply only. It isn't saved to any profile.</dd>
          <dt>Own settings</dt>
          <dd>Settings for a single repository, which override all of its profiles.</dd>
          <dt>Draft</dt>
          <dd>Part of a profile that's saved, but that no apply uses yet.</dd>
          <dt>Config repository</dt>
          <dd>The GitHub repository that holds your profiles, if you keep them on GitHub.</dd>
          <dt>Repotted App</dt>
          <dd>The GitHub App that gives Repotted access to your repositories. You choose which ones on GitHub.</dd>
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
