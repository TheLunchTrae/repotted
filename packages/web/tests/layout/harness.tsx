// The web app as src/main.tsx starts it, against an in-memory GitHub with a
// signed-in account, eight repositories, one of which GitHub won't show every
// setting of, an empty repository to keep profiles in, and two kept profiles
// that two repositories use, so the layout
// test sees full pages with no sign-in and no network. `?signed-out` starts it
// with GitHub refusing the sign-in, which shows the sign-in page.
// `?config-repositories` gives two repositories the repotted-config topic, which
// asks which one holds the profiles. `?queued-applies` starts it with an apply
// queued two hours ago, which the header then waits to be asked to continue.

import type { GitHub } from '@repotted/core';
import { render } from 'preact';

import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';
import { answered, type FakeAccount, FakeFleet, FakeGitHub } from '../../../core/tests/support/fake-github.js';
import { Account } from '../../src/app/account/account.js';
import type { Session } from '../../src/app/account/session.js';
import { Router } from '../../src/app/navigation/router.js';
import { browserPreferences } from '../../src/app/preferences/preferences.js';
import { browserFiles, keepFiles } from '../../src/app/storage/kept-files.js';
import { mkdir, writeFile } from '../../src/engine/files.js';
import { browserFolders } from '../../src/engine/local-folders.js';
import { dirname } from '../../src/engine/path.js';
import { App } from '../../src/views/app.js';
import { run } from '../../src/views/layout/run.js';

// A long name, as some repositories have, is what pushes a row past a phone's width.
const names = [
  'lunch/app',
  'lunch/a_repository_name_with_no_hyphens_in_it_at_all',
  'lunch/api',
  'lunch/docs',
  'trae/dotfiles',
  'trae/claude-plugins',
  'lunch/mobile',
  'lunch/infra',
];
const markedConfigNames = new URLSearchParams(location.search).has('config-repositories')
  ? new Set(['lunch/a_repository_name_with_no_hyphens_in_it_at_all', 'trae/dotfiles'])
  : new Set<string>();
// GitHub allows a topic up to 50 characters, which a filter chip has to wrap on a phone.
const longestTopic = 'an-unusually-long-github-topic-of-fifty-characters';
const topicsByName: Readonly<Record<string, readonly string[]>> = {
  'lunch/api': ['typescript', longestTopic],
  'trae/claude-plugins': ['typescript'],
};
const day = 86_400_000;
// The longest push label, on the archived row, is what sorting by last push adds to a row.
const daysSinceLastPushByName: Readonly<Record<string, number | null>> = {
  'trae/claude-plugins': 330,
  'lunch/mobile': null,
};
const repositories = names.map((name, index) => {
  const daysSinceLastPush = name in daysSinceLastPushByName ? daysSinceLastPushByName[name] : index + 1;
  return {
    full_name: name,
    private: index % 2 === 0,
    archived: name === 'trae/claude-plugins',
    permissions: { admin: true },
    topics: [...(markedConfigNames.has(name) ? ['repotted-config'] : []), ...(topicsByName[name] ?? [])],
    pushed_at:
      daysSinceLastPush === null || daysSinceLastPush === undefined
        ? null
        : new Date(Date.now() - daysSinceLastPush * day).toISOString(),
  };
});
const account: FakeAccount = {
  login: 'trae',
  // One long word, as a name or login can be, which the account menu has to wrap.
  name: 'TraeStevensWithAVeryLongNameAndNoSpaces',
  repositories,
  installations: [
    {
      id: 1,
      account: 'lunch',
      selection: 'selected',
      permissions: { administration: 'write', actions: 'write', contents: 'write', metadata: 'read' },
      repositories: repositories.filter((item) => item.full_name.startsWith('lunch/')),
    },
    {
      id: 2,
      account: 'trae',
      selection: 'all',
      permissions: { administration: 'write', metadata: 'read' },
      repositories: repositories.filter((item) => item.full_name.startsWith('trae/')),
    },
  ],
};
const app = new FakeGitHub(
  {
    account,
    rulesets: [
      {
        id: 1,
        name: 'Protect the default branch with required reviews',
        target: 'branch',
        enforcement: 'active',
        bypass_actors: [],
        conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
        rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
      },
    ],
    labels: [{ id: 1, name: 'bug', color: 'd73a4a', description: "Something isn't working", default: true }],
  },
  'lunch/app',
);
const paymentMethodMissing = answered(
  402,
  'Please ensure your account has a valid payment method on file to access this service.',
);
const others = names.slice(1).map((name) => {
  const github = new FakeGitHub({ account, ownerType: name.startsWith('trae/') ? 'User' : 'Organization' }, name);
  return name === 'trae/dotfiles'
    ? github
        .fail(`GET /repos/${name}/code-scanning/ai-scan`, answered(403, 'Resource not accessible by integration'))
        .fail(`GET /repos/${name}/actions/cache/retention-limit`, paymentMethodMissing)
        .fail(`GET /repos/${name}/actions/cache/storage-limit`, paymentMethodMissing)
    : github;
});

// An empty personal repository to keep profiles in: its files from one fake, its settings from another.
const configName = 'trae/repotted-config';
const configFiles = new FakeGitRepository(configName);
const configSettings = new FakeGitHub({ account, ownerType: 'User' }, configName);
const config: GitHub = {
  request: async (method, path, body) => {
    const route = path.split('?')[0] ?? '';
    if (method === 'GET' && route === `/repos/${configName}`) {
      const answers = [await configSettings.request(method, path), await configFiles.request(method, path)];
      const merged: Record<string, unknown> = {};
      for (const answer of answers) {
        Object.assign(merged, answer);
      }
      return merged;
    }
    return /^\/repos\/[^/]+\/[^/]+\/(?:git|contents|compare)\//u.test(route)
      ? configFiles.request(method, path, body)
      : configSettings.request(method, path, body);
  },
};
const fleet = new FakeFleet([app, ...others]);
// Adds a file to the config repository on GitHub, as a push from elsewhere would.
window.addEventListener('push-config-file', (event) => {
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- only the layout test dispatches this event, always with this detail
  const { path, text } = (event as CustomEvent<{ path: string; text: string }>).detail;
  configFiles.write({ [path]: text });
});

const signedOut = new URLSearchParams(location.search).has('signed-out');
const configReads = {
  fail: new URLSearchParams(location.search).has('fail-first-sync'),
  refuse: false,
  pending: Promise.resolve(),
};
window.addEventListener('fail-next-sync', () => {
  configReads.fail = true;
});
window.addEventListener('hold-config', () => {
  configReads.pending = new Promise<void>((resolve) =>
    window.addEventListener('release-config', () => resolve(), { once: true }),
  );
});
window.addEventListener('refuse-config', () => {
  configReads.refuse = true;
});
window.addEventListener('accept-config', () => {
  configReads.refuse = false;
});
const pendingRead = { value: Promise.resolve() };
const holdRequests = (): void => {
  pendingRead.value = new Promise<void>((resolve) =>
    window.addEventListener('release-github', () => resolve(), { once: true }),
  );
};
if (new URLSearchParams(location.search).has('hold-github')) {
  holdRequests();
}
window.addEventListener('hold-github', holdRequests);
// Writes a file into the browser's profiles folder without a sync, as another tab could between two reads.
window.addEventListener('write-profile-file', (event) => {
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- only the layout test dispatches this event, always with this detail
  const { path, text } = (event as CustomEvent<{ path: string; text: string }>).detail;
  const file = `/profiles/browser/${path}`;
  run(mkdir(dirname(file), { recursive: true }).then(() => writeFile(file, text)));
});
const github: GitHub = signedOut
  ? { request: () => Promise.reject(answered(401, 'Bad credentials')) }
  : {
      request: async (method, path, body) => {
        if (path.startsWith(`/repos/${configName}`)) {
          if (configReads.fail && path === `/repos/${configName}`) {
            configReads.fail = false;
            throw new Error('Config unavailable');
          }
          if (configReads.refuse) {
            throw new Error('Config unavailable');
          }
          await configReads.pending;
        }
        if (path !== '/user') {
          await pendingRead.value;
        }
        return (path.startsWith(`/repos/${configName}`) ? config : fleet).request(method, path, body);
      },
    };
// eslint-disable-next-line typescript/no-unsafe-type-assertion -- a Session can't be built without the Worker, and Account only calls signOut on it
const session = { signOut: () => Promise.resolve() } as unknown as Session;
const signIn = new Account(session, github);
run(signIn.load());

const { keeping, settled } = await keepFiles(
  browserFiles(() => indexedDB),
  navigator.locks,
);
await mkdir('/profiles/browser/teams', { recursive: true });
await mkdir('/profiles/browser/definitions/ruleset', { recursive: true });
await mkdir('/profiles/browser/definitions/environment', { recursive: true });
await mkdir('/profiles/browser/definitions/actions-policy', { recursive: true });
await writeFile(
  '/profiles/browser/definitions/ruleset/Main.yaml',
  'kind: ruleset\nrulesets: [{ name: Main, target: branch, enforcement: active, rules: [{ type: pull_request, parameters: { required_approving_review_count: 1 } }] }]\n',
);
await writeFile(
  '/profiles/browser/definitions/environment/production.yaml',
  'kind: environment\nenvironments: [{ name: production, wait_timer: 15 }]\n',
);
await writeFile(
  '/profiles/browser/definitions/actions-policy/Approved.yaml',
  'kind: actions-policy\nactions_policies: [{ name: Approved, enforcement: active, rules: [{ type: restrict_action_events, parameters: { allowed_events: [push] } }] }]\n',
);
for (const name of ['shared-api', 'shared-web']) {
  await writeFile(
    `/profiles/browser/${name}.yaml`,
    'references: { actions_policies: [definitions/actions-policy/Approved.yaml], rulesets: [definitions/ruleset/Main.yaml], environments: [definitions/environment/production.yaml] }\n',
  );
}
await writeFile('/profiles/browser/base.yaml', 'repository:\n  has_wiki: false\n  delete_branch_on_merge: true\n');
await writeFile(
  '/profiles/browser/teams/website.yaml',
  'repository:\n  description: Our website\n  homepage: https://example.com\n  has_projects: false\n',
);
await writeFile(
  '/profiles/browser/unfinished.yaml',
  'labels:\n  - name: unfinished\n    draft: true\n    color: invalid\n',
);
await writeFile('/profiles/browser/invalid.yaml', 'repository: [\n');
await writeFile(
  '/profiles/browser/configuration.yaml',
  'ignored: true\nrepository: { has_wiki: broken }\nlabels: [42, { name: keep, color: abcdef }]\n',
);
await writeFile(
  '/profiles/browser/unknown-keys.yaml',
  '# Keep header\nmystery: true\nrepository: { has_wiki: true, has_wikki: false }\n',
);
// Two profiles on the long name, the most a phone shows as tags, four on another, one of them gone, and one
// applied at a version the profile no longer has, so the list says its profiles changed.
localStorage.setItem(
  'repotted:repository-profiles',
  JSON.stringify({
    'lunch/a_repository_name_with_no_hyphens_in_it_at_all': { profiles: ['base.yaml', 'teams/website.yaml'] },
    'lunch/app': { profiles: ['base.yaml', 'teams/website.yaml', 'teams/mobile.yaml', 'archived.yaml'] },
    'lunch/docs': {
      profiles: ['base.yaml', 'teams/website.yaml'],
      applied: [{ profile: 'teams/website.yaml', version: 'an older version' }],
    },
  }),
);

if (new URLSearchParams(location.search).has('queued-applies')) {
  await mkdir('/queue', { recursive: true });
  await writeFile(
    '/queue/earlier.json',
    JSON.stringify({
      account: account.login,
      queuedAt: Date.now() - 2 * 60 * 60 * 1000,
      position: 1,
      repository: 'lunch/a_repository_name_with_no_hyphens_in_it_at_all',
      profileName: 'teams/website',
      hasBegun: false,
      plan: {
        repository: 'lunch/a_repository_name_with_no_hyphens_in_it_at_all',
        desired: { repository: { has_wiki: false } },
        changes: [
          {
            section: 'repository',
            action: 'update',
            target: 'repository settings',
            fields: [{ field: 'has_wiki', from: true, to: false }],
            request: {
              method: 'PATCH',
              path: '/repos/lunch/a_repository_name_with_no_hyphens_in_it_at_all',
              body: { has_wiki: false },
            },
          },
        ],
        skipped: [],
        warnings: [],
      },
    }),
  );
}

render(
  <App
    account={signIn}
    github={github}
    preferences={browserPreferences(() => localStorage)}
    router={new Router(location, history, window)}
    keeping={keeping}
    filesKept={settled}
    folders={browserFolders(
      () => indexedDB,
      () => ('showDirectoryPicker' in window ? window.showDirectoryPicker : undefined),
      window,
    )}
  />,
  document.body,
);
