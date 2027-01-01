import { h } from 'preact';

import type { FakeGitHub } from '../../../core/tests/support/fake-github.js';
import type { Apply } from '../../src/app/apply/apply.js';
import { SharedPreferences } from '../../src/app/preferences/shared-preferences.js';
import { Profiles } from '../../src/app/profiles/profiles.js';
import { Repositories } from '../../src/app/repositories/repositories.js';
import { RepositoryProfiles } from '../../src/app/repositories/repository-profiles.js';
import { ApplyPage } from '../../src/views/apply/apply.js';
import { LeaveQuestionDialog } from '../../src/views/layout/leave-question.js';
import { draw, pageDrawn } from './drawn-page.js';
import { browser } from './fake-browser.js';
import { memory } from './preferences.js';

/** The page of an apply, at whichever step it is. */
export async function drawApplyPage(apply: Apply, github: FakeGitHub, options: { readonly masks?: boolean } = {}) {
  const inBrowser = memory();
  const preferences = new SharedPreferences(github, inBrowser, () => undefined);
  const profiles = new Profiles(github, inBrowser, () => undefined);
  const { router } = browser('/apply');
  const page = draw(
    h('div', {}, [
      h(LeaveQuestionDialog, { router }),
      h(ApplyPage, {
        apply,
        repositories: new Repositories(github, { login: 'lunch', name: null }, preferences, inBrowser, () => undefined),
        profiles,
        assignments: new RepositoryProfiles(preferences, profiles),
        router,
        earlierApplies: 0,
      }),
    ]),
    options,
  );
  await pageDrawn();
  const status = (): string =>
    page.body.all((node) => node.attributes.get('role') === 'status' && node.text.startsWith('Step'))[0]?.text ?? '';
  const applyIsOff = (): boolean => {
    const [button] = page.body.all((node) => node.localName === 'button' && node.text.startsWith('Apply'));
    return button?.attributes.get('disabled') === 'true';
  };
  return { ...page, router, status, applyIsOff };
}
