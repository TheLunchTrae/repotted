import type { GuidePage } from '../page.js';
import { GuideLink, Steps, Ui } from '../parts.js';

export const sharedDefinitions: GuidePage = {
  slug: 'shared-definitions',
  title: 'Reuse rulesets, environments, and policies',
  summary: 'Keep a ruleset, environment, Actions policy, or variable in one place, and use it in many profiles.',
  sections: [
    {
      id: 'when',
      title: 'When you need this',
      body: (
        <>
          <p>
            A ruleset can live inside a profile, and that's the simplest way. If two profiles need the same ruleset,
            though, you'd have two copies to keep alike. Make it reusable instead: it becomes a file of its own, and
            both profiles link to it.
          </p>
          <p>
            The pages <Ui>Actions policies</Ui>, <Ui>Rulesets</Ui>, <Ui>Environments</Ui>, and <Ui>Variables</Ui> hold
            your reusable ones. Variables have more to them, so{' '}
            <GuideLink to="variables-and-secrets">Variables and secrets</GuideLink> covers those.
          </p>
        </>
      ),
    },
    {
      id: 'make',
      title: 'Make one',
      body: (
        <>
          <Steps>
            <li>
              Open the page for its kind, and click <Ui>New ruleset</Ui>, <Ui>New environment</Ui>, or{' '}
              <Ui>New Actions policy</Ui>.
            </li>
            <li>
              Enter a <Ui>Target name</Ui>, which is its name on GitHub, and a <Ui>Name</Ui>, which is what its file is
              called in Repotted.
            </li>
            <li>
              Start from nothing, from a repository, or from a copy of another. For a repository, the target name has to
              be the name it already has there.
            </li>
            <li>
              Click <Ui>Create definition</Ui>, or <Ui>Capture</Ui> for a repository.
            </li>
          </Steps>
          <p>
            You can also make one while you edit a profile. When you add a new ruleset there, select{' '}
            <Ui>Also save as a reusable ruleset</Ui>. The profile then links to it.
          </p>
          <p>Capturing an environment leaves out its variables and the names of its secrets. Add those yourself.</p>
        </>
      ),
    },
    {
      id: 'use',
      title: 'Use it in a profile',
      body: (
        <>
          <p>
            In the profile, open the tab for its kind and pick it under <Ui>Use a reusable ruleset</Ui>, or the same for
            an environment or policy. Then save. <Ui>Remove</Ui> takes the link out again, and leaves what's on GitHub
            as it is, unless the repository has{' '}
            <GuideLink to="assigning" part="ownership">
              full section ownership
            </GuideLink>{' '}
            of that section: then the next apply deletes it.
          </p>
          <p>
            A profile can link to several, and have some of its own. If one of its own has the same name on GitHub as a
            linked one, its own is used.
          </p>
          <p>
            You can also skip the profile. Where you pick a profile to compare or apply, you can pick a reusable
            ruleset, environment, or policy too.
          </p>
        </>
      ),
    },
    {
      id: 'change',
      title: 'Change or delete it',
      body: (
        <>
          <p>
            Open it from its page, change it, and save. Every profile that links to it now has the new version. Its page
            lists them under <Ui>Used by</Ui>. As with a profile, Repotted then offers to review an apply to the
            repositories it reaches.
          </p>
          <p>
            Before you can delete one, take it out of the profiles that link to it. Deleting it leaves the ruleset,
            environment, or policy on GitHub, with the same exception as above.
          </p>
        </>
      ),
    },
    {
      id: 'ruleset-types',
      title: 'Branch, tag, and push rulesets',
      body: (
        <p>
          The <Ui>Rulesets</Ui> page marks each one with what it applies to, and the buttons above the list show only
          one type. One marked <Ui>No type</Ui> doesn't say, so it keeps the type of the ruleset a repository already
          has, and makes a branch ruleset where there is none. Push rulesets exist only for organizations.
        </p>
      ),
    },
  ],
};
