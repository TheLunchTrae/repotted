import type { GuidePage } from '../page.js';
import { GuideLink } from '../parts.js';

export const introduction: GuidePage = {
  slug: '',
  title: 'What Repotted is for',
  summary:
    'Repotted is configuration management for GitHub repositories. You define settings, rulesets, environments, and Actions policies in reusable profiles, review the diff, and apply it.',
  sections: [
    {
      id: 'the-problem',
      title: 'The problem it solves',
      body: (
        <>
          <p>
            On GitHub, each repository is configured separately. Merge methods, rulesets for the main branch, workflow
            permissions, deployment approvals, and more are spread across about a dozen settings pages per repository,
            and labels are on a page of their own. Managing several repositories by hand has these problems:
          </p>
          <ul>
            <li>
              <strong>Manual configuration.</strong> A new repository is configured by copying another one's settings
              page by page, and settings get missed.
            </li>
            <li>
              <strong>Repeated changes.</strong> Changing one setting in ten repositories means making the change ten
              times.
            </li>
            <li>
              <strong>Configuration drift.</strong> Repositories that should match diverge, and nothing on their
              settings pages points out the difference.
            </li>
            <li>
              <strong>No source of truth.</strong> The intended configuration of a repository isn't recorded anywhere.
            </li>
          </ul>
        </>
      ),
    },
    {
      id: 'what-it-does',
      title: 'What Repotted does',
      body: (
        <>
          <p>
            You define the configuration once, in a <strong>profile</strong> that any number of repositories can use.
            Repotted compares repositories with it, shows the diff, and applies the changes you confirm.
          </p>
          <figure class="guide-example">
            <div class="guide-example-part">
              <p class="section-label">Profile</p>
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
              <p class="section-label">Review for one repository</p>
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
            A profile can manage a repository's general settings, merge methods, GitHub Actions and security settings,
            GitHub Pages, Actions policies, rulesets, deployment environments, variables, the names of secrets, and
            labels, or only some of these.
          </p>
        </>
      ),
    },
    {
      id: 'when-to-use-it',
      title: 'Use cases',
      body: (
        <ul>
          <li>
            <strong>Configure a new repository.</strong> Apply the profiles your other repositories use.
          </li>
          <li>
            <strong>Change a setting in every repository.</strong> Edit the profile, review all the repositories that
            use it together, and apply.
          </li>
          <li>
            <strong>Detect drift.</strong> Compare a repository with its profile to find settings that no longer match,
            such as ones changed by hand.
          </li>
          <li>
            <strong>Keep configuration in version control.</strong> Store the profiles in a GitHub repository, and every
            change to them is a commit.
          </li>
          <li>
            <strong>Reuse an existing configuration.</strong> Capture a repository as a profile and apply it to others.
          </li>
        </ul>
      ),
    },
    {
      id: 'is-it-safe',
      title: 'What it can change and access',
      body: (
        <>
          <ul>
            <li>
              <strong>Changes require confirmation.</strong> Creating, editing, and saving profiles doesn't change any
              repository's settings. Repotted shows what it would change, and writes it only after you confirm.
            </li>
            <li>
              <strong>Settings that aren't in the profile don't change.</strong> Repotted deletes something, such as a
              ruleset or a label, only when you configure it to, and the review lists each deletion first.
            </li>
            <li>
              <strong>Access is limited to the repositories you choose.</strong> You install the Repotted App on them,
              and can remove it on GitHub.
            </li>
            <li>
              <strong>Your own GitHub permissions apply.</strong> Repotted acts as you, so it can't do more than your
              account can. To change a repository, you have to be one of its administrators.
            </li>
            <li>
              <strong>The app runs in your browser.</strong> It calls the GitHub API directly. Repotted's own server
              handles only sign-in, and stores none of your profiles or settings.
            </li>
          </ul>
          <p>
            Repotted doesn't monitor repositories or change them on its own. It reads them while you use it, and changes
            their settings only after you confirm. It manages the settings of an organization's repositories, but not
            those of the organization itself.
          </p>
        </>
      ),
    },
    {
      id: 'next',
      title: 'Where to go next',
      body: (
        <>
          <p>
            <GuideLink to="how-it-works">How Repotted works</GuideLink> explains the core concepts. The pages under{' '}
            <strong>Use Repotted</strong> each cover one feature.
          </p>
          <p>
            Most of this guide covers the web app. Repotted also has{' '}
            <GuideLink to="command-line">a command line</GuideLink>, for scripts and terminals, and{' '}
            <GuideLink to="agents">an MCP server</GuideLink>, for AI agents.
          </p>
        </>
      ),
    },
  ],
};
