import type { GuidePage } from '../page.js';
import { GuideLink, Steps } from '../parts.js';

export const introduction: GuidePage = {
  slug: '',
  title: 'What Repotted is for',
  summary: 'Repotted keeps many GitHub repositories set up the way you want, from one description you write once.',
  sections: [
    {
      id: 'the-problem',
      title: 'The problem it solves',
      body: (
        <>
          <p>
            Every GitHub repository has its own settings, and there are a lot of them: which merge buttons show, what
            protects the main branch, what workflows may do, which labels exist, who approves a deployment. GitHub keeps
            them on a dozen settings pages, separately for each repository.
          </p>
          <p>With one repository, that's fine. With ten, it goes wrong in familiar ways:</p>
          <ul>
            <li>You set up a new repository by clicking through the settings of an old one, and miss something.</li>
            <li>You decide to change one setting everywhere, and have to do it ten times.</li>
            <li>Two repositories that should match don't, and nobody knows since when or why.</li>
            <li>Nothing records how a repository was meant to be set up.</li>
          </ul>
        </>
      ),
    },
    {
      id: 'what-it-does',
      title: 'What Repotted does about it',
      body: (
        <>
          <p>
            You describe the setup once, in a <strong>profile</strong>. Repotted compares your repositories with it,
            shows you what differs, and changes what you agree to.
          </p>
          <figure class="guide-example">
            <div class="guide-example-part">
              <p class="section-label">Your profile says</p>
              <ul class="guide-example-rows">
                <li>
                  <span>Wiki</span>
                  <span class="guide-value">Off</span>
                </li>
                <li>
                  <span>Delete head branches after merge</span>
                  <span class="guide-value">On</span>
                </li>
                <li>
                  <span>Allow merge commits</span>
                  <span class="guide-value">Off</span>
                </li>
              </ul>
            </div>
            <div class="guide-example-part">
              <p class="section-label">The review for one repository says</p>
              <ul class="guide-example-rows">
                <li>
                  <span>Wiki</span>
                  <span>
                    <span class="guide-value guide-value-before">On</span> →{' '}
                    <span class="guide-value guide-value-after">Off</span>
                  </span>
                </li>
                <li>
                  <span>Delete head branches after merge</span>
                  <span>
                    <span class="guide-value guide-value-before">Off</span> →{' '}
                    <span class="guide-value guide-value-after">On</span>
                  </span>
                </li>
              </ul>
            </div>
            <figcaption class="muted small">
              A profile with three settings, and what it would change on a repository that already has merge commits
              off.
            </figcaption>
          </figure>
          <p>
            A profile can cover a repository's general settings, merge methods, GitHub Actions and security settings,
            GitHub Pages, Actions policies, rulesets, deployment environments, variables, the names of secrets, and
            labels. It can also cover just one of these.
          </p>
        </>
      ),
    },
    {
      id: 'when-to-use-it',
      title: 'What people use it for',
      body: (
        <ul>
          <li>
            <strong>Set up a new repository in a minute.</strong> Apply the profiles your other repositories use.
          </li>
          <li>
            <strong>Change one thing everywhere.</strong> Edit the profile, review every repository that uses it
            together, and apply.
          </li>
          <li>
            <strong>Find what has drifted.</strong> Compare a repository with its profile to see what someone changed by
            hand.
          </li>
          <li>
            <strong>Keep a history.</strong> Store the profiles in a GitHub repository, and every change to your setup
            is a commit.
          </li>
          <li>
            <strong>Copy a setup you like.</strong> Capture an existing repository as a profile and use it on others.
          </li>
        </ul>
      ),
    },
    {
      id: 'is-it-safe',
      title: "What it can and can't do to your repositories",
      body: (
        <>
          <ul>
            <li>
              <strong>Nothing changes until you say so.</strong> Making, editing, and saving profiles changes no
              repository's settings. Repotted shows you what it would change, and writes it only after you confirm.
            </li>
            <li>
              <strong>It leaves alone what you don't mention.</strong> A setting that isn't in the profile keeps the
              value it has. Repotted deletes something, such as a ruleset or a label, only when you ask for that, and
              the review lists it first.
            </li>
            <li>
              <strong>It reaches only the repositories you choose.</strong> You install the Repotted App on them, and
              can take it off again on GitHub.
            </li>
            <li>
              <strong>It can't do more than you can.</strong> To change a repository, you have to be one of its
              administrators.
            </li>
            <li>
              <strong>It works from your browser.</strong> The app talks to GitHub directly. Repotted's own server only
              handles signing in, and keeps none of your profiles or settings.
            </li>
          </ul>
          <p>
            Repotted doesn't watch your repositories or change them on its own. It acts when you open it and apply
            something. It also doesn't manage the settings of an organization itself, only those of its repositories.
          </p>
        </>
      ),
    },
    {
      id: 'next',
      title: 'Where to go next',
      body: (
        <>
          <Steps>
            <li>
              <GuideLink to="how-it-works">How Repotted works</GuideLink> explains the few ideas you need, in about five
              minutes.
            </li>
            <li>
              <GuideLink to="first-apply">Your first apply</GuideLink> takes you from signing in to a first change on a
              repository.
            </li>
            <li>
              After that, the pages under <strong>Use Repotted</strong> each cover one job. Read them when you need
              them.
            </li>
          </Steps>
          <p>
            This guide is mostly about the web app. Repotted also has{' '}
            <GuideLink to="command-line">a command line</GuideLink>, for scripts and terminals, and works{' '}
            <GuideLink to="agents">with an AI agent</GuideLink>.
          </p>
        </>
      ),
    },
  ],
};
