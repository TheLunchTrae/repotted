// Every screen of the web app fits a touch screen's width: the page doesn't
// scroll sideways, and nothing sticks out past either edge except inside
// something that clips on its own. Of what scrolls on its own, such as a dialog
// or a menu, only code scrolls sideways.

import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, type Locator, type Page, test as base } from '@playwright/test';
import { build } from 'esbuild';

import { pageEsbuildOptions } from '../../aliases.ts';
import { loadingTexts } from '../../src/views/layout/loading-lines.ts';
import { boxOf, elementsPastViewportEdges, expectHeaderInViewOnceScrolled } from './page-fit.ts';

interface Screen {
  readonly path: string;
  readonly reachFromPath?: (page: Page) => Promise<void>;
  readonly visibleOnceDrawn: (page: Page) => Locator;
}

async function keepProfilesOnGitHub(page: Page): Promise<void> {
  await page.addInitScript(() =>
    localStorage.setItem(
      'repotted:profiles-source',
      JSON.stringify({ kind: 'repository', repository: 'trae/repotted-config', path: '' }),
    ),
  );
}

async function useConfigRepositoryFromOpenSettings(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Use a GitHub repository…' }).click();
  await page.getByRole('combobox', { name: 'Repository' }).fill('trae/repotted-config');
  await page.getByRole('button', { name: 'Use this repository' }).click();
}

async function moveProfilesToGitHub(page: Page): Promise<void> {
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Use a GitHub repository…', exact: true }).click();
  await page.getByRole('combobox', { name: /^Repository Any repository/u }).fill('trae/repotted-config');
  await page.getByRole('checkbox', { name: /^Add the .* from this browser/u }).check();
  await page.getByRole('button', { name: 'Use this repository', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Change repository…', exact: true })).toBeVisible();
}

async function openFormToCreateRepository(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Create a repository…', exact: true }).click();
}

async function newFolder(page: Page, name = 'Work'): Promise<void> {
  await page.getByRole('button', { name: 'New folder', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
  await page.getByRole('button', { name: 'Create folder', exact: true }).click();
}

/** Two folders on the page of a library or of profiles, one of them empty and named at length. */
async function putInNewFolder(page: Page, name: string): Promise<void> {
  await newFolder(page, 'A folder for what nobody has got around to sorting yet');
  await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
  await newFolder(page, 'Shared');
  await expect(
    page.getByRole('region', { name: 'Shared', exact: true }).getByText(name, { exact: true }),
  ).toBeVisible();
}

async function importFile(page: Page, name: string, text: string): Promise<void> {
  await page.getByRole('button', { name: 'Import', exact: true }).waitFor();
  await page
    .locator('input[type=file]')
    .setInputFiles({ name, mimeType: 'application/yaml', buffer: Buffer.from(text) });
}

async function keptFilesUnder(page: Page, path: string): Promise<number> {
  return page.evaluate(
    (under) =>
      new Promise<number>((resolve) => {
        const opening = indexedDB.open('repotted');
        opening.addEventListener('success', () => {
          const keys = opening.result.transaction('files').objectStore('files').getAllKeys();
          keys.addEventListener('success', () => {
            resolve(keys.result.filter((key) => typeof key === 'string' && key.startsWith(under)).length);
          });
        });
      }),
    path,
  );
}

async function openFolderProfiles(page: Page): Promise<void> {
  await page.getByLabel('Edit Work', { exact: true }).click();
  await page.getByRole('button', { name: 'Profiles and variables', exact: true }).click();
}

async function openPage(page: Page, name: string): Promise<void> {
  const link = page.getByRole('link', { name, exact: true });
  if (!(await link.isVisible())) {
    await page.locator('.account-menu > summary').click();
  }
  await link.click();
}

/** More repositories than a dialog on a phone shows at once, and a folder. */
async function assignBaseProfileWidely(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'New folder', exact: true }).waitFor();
  await page.evaluate(() => {
    const names = Array.from({ length: 24 }, (_, index) => `lunch/service-${index + 1}`);
    localStorage.setItem(
      'repotted:repository-profiles',
      JSON.stringify(Object.fromEntries(names.map((name) => [name, { profiles: ['base.yaml'] }]))),
    );
  });
  await newFolder(page);
  await openFolderProfiles(page);
  await page.getByRole('combobox', { name: 'Add a profile' }).selectOption('base.yaml');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function leaveSavedChangeUnapplied(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Not now', exact: true }).click();
  await expect(page.locator('dialog')).toHaveCount(0);
}

async function chooseOption(page: Page, group: string, option: string): Promise<void> {
  await page
    .getByRole('radiogroup', { name: group, exact: true })
    .getByRole('radio', { name: option, exact: true })
    .check();
}

/** The website profile turns projects off after base in every repository of the harness that uses both. */
async function saveBaseWithSettings(page: Page, settings: Readonly<Record<string, 'On' | 'Off'>>): Promise<void> {
  await page.getByText('base', { exact: true }).click();
  for (const [setting, option] of Object.entries(settings)) {
    await chooseOption(page, setting, option);
  }
  await page.getByRole('button', { name: 'Save', exact: true }).click();
}

async function showRulesetType(page: Page, type: string): Promise<void> {
  await page.locator('.ruleset-type-filter label').filter({ hasText: type }).click();
}

async function saveVariable(page: Page, value: string): Promise<void> {
  await page.getByRole('textbox', { name: 'Value', exact: true }).fill(value);
  await page.getByRole('button', { name: 'Save definition', exact: true }).click();
}

const valueLikeSecret = `ghp_${'exampleValue'.repeat(6)}`;

const longestSecretName = 'APP_STORE_CONNECT_DISTRIBUTION_CERTIFICATE_PASSWORD';
const longestSecret = `${longestSecretName} for a-production-environment-with-a-long-name`;

/** From the header's card, which asks again for the value that an earlier visit closed with. */
async function enterSecretAgain(page: Page): Promise<void> {
  await page.locator('.queue-menu > summary').click();
  await page.getByRole('button', { name: 'Enter value: lunch/infra', exact: true }).click();
  await page.getByRole('textbox', { name: longestSecret, exact: true }).fill('a made-up value\nof two lines');
}

async function changeExistingSettings(page: Page, tab: string): Promise<void> {
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('tab', { name: new RegExp(`^${tab}`, 'u') }).click();
}

/** Deletes an environment and a variable of another, and gives the longest-named secret a new value. */
async function deleteAndReplaceExisting(page: Page): Promise<void> {
  await changeExistingSettings(page, 'Environments');
  await page.getByRole('button', { name: 'Delete staging', exact: true }).click();
  await page.getByRole('button', { name: /^a-production-environment-with-a-long-name/u }).click();
  await page.getByRole('button', { name: 'Delete A_VARIABLE_SOMEONE_ADDED_ON_GITHUB_ITSELF', exact: true }).click();
  await page.getByRole('button', { name: `Replace: ${longestSecretName}`, exact: true }).click();
}

const longestRepository = 'lunch/a_repository_name_with_no_hyphens_in_it_at_all';

/** A batch of three repositories that lack the longest-named secret and have the other. */
async function reviewSecretsOfSeveral(page: Page): Promise<void> {
  for (const name of ['lunch/app', longestRepository, 'lunch/api']) {
    await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
  }
  const selected = page.getByRole('complementary', { name: 'Selected repositories' });
  await selected.getByRole('combobox', { name: 'Apply a profile to them' }).selectOption({ label: 'release' });
  await selected.getByRole('button', { name: 'Review apply' }).click();
}

const screens: Readonly<Record<string, Screen>> = {
  'a secret an earlier visit left unset': {
    path: '/?secrets-to-enter',
    reachFromPath: (page) => page.locator('.queue-menu > summary').click(),
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Enter value: lunch/infra', exact: true }),
  },
  'apply review that asks for secrets': {
    path: '/?secrets-to-enter',
    reachFromPath: async (page) => {
      await enterSecretAgain(page);
      await page.getByRole('button', { name: /^Repository secrets/u }).click();
      await page.getByRole('button', { name: 'Change NPM_TOKEN', exact: true }).click();
    },
    visibleOnceDrawn: (page) => page.getByRole('textbox', { name: 'NPM_TOKEN', exact: true }),
  },
  'batch apply review that asks for secrets': {
    path: '/?secrets-to-enter',
    reachFromPath: async (page) => {
      await reviewSecretsOfSeveral(page);
      await page.getByRole('button', { name: `Separate values: ${longestSecret}`, exact: true }).click();
      await page.getByRole('button', { name: 'Change NPM_TOKEN', exact: true }).click();
    },
    visibleOnceDrawn: (page) => page.getByRole('textbox', { name: 'NPM_TOKEN', exact: true }),
  },
  'apply review with filler values': {
    path: '/?secrets-to-enter&filler-values',
    reachFromPath: async (page) => {
      await page.locator('.queue-menu > summary').click();
      await page.getByRole('button', { name: 'Enter value: lunch/infra', exact: true }).click();
      await page.getByRole('checkbox', { name: `Use a filler value for now: ${longestSecret}`, exact: true }).check();
    },
    visibleOnceDrawn: (page) => page.getByRole('textbox', { name: 'NPM_TOKEN', exact: true }),
  },
  'batch apply review with filler values': {
    path: '/?secrets-to-enter&filler-values',
    reachFromPath: async (page) => {
      await reviewSecretsOfSeveral(page);
      await page.getByRole('button', { name: `Separate values: ${longestSecret}`, exact: true }).click();
      await page.getByRole('button', { name: /^Use filler values for \d+ missing secrets?$/u }).click();
    },
    visibleOnceDrawn: (page) => page.getByText('Filler value in 1', { exact: true }),
  },
  'environments a repository has, in an apply that deletes one': {
    path: '/?repository=lunch/api&existing-settings',
    reachFromPath: async (page) => {
      await changeExistingSettings(page, 'Environments');
      await page.getByRole('button', { name: 'Delete staging', exact: true }).click();
    },
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Put it back: staging', exact: true }),
  },
  'an environment a repository has, with one of its variables deleted and one of its secrets replaced': {
    path: '/?repository=lunch/api&existing-settings',
    reachFromPath: async (page) => {
      await changeExistingSettings(page, 'Environments');
      await page.getByRole('button', { name: /^a-production-environment-with-a-long-name/u }).click();
      await page.getByRole('button', { name: /^Delete.*A_VARIABLE_SOMEONE_ADDED_ON_GITHUB_ITSELF/u }).click();
      await page.getByRole('button', { name: `Replace: ${longestSecretName}`, exact: true }).click();
    },
    visibleOnceDrawn: (page) => page.getByRole('button', { name: `Keep as it is: ${longestSecretName}`, exact: true }),
  },
  'secrets a repository has': {
    path: '/?repository=lunch/api&existing-settings',
    reachFromPath: (page) => changeExistingSettings(page, 'Secrets'),
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Replace: NPM_TOKEN', exact: true }),
  },
  'only what an apply changes of a repository': {
    path: '/?repository=lunch/api&existing-settings',
    reachFromPath: async (page) => {
      await deleteAndReplaceExisting(page);
      await page.getByRole('radio', { name: /^Changed/u }).check();
    },
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Put it back: staging', exact: true }),
  },
  'review of an apply that deletes what a repository has': {
    path: '/?repository=lunch/api&existing-settings',
    reachFromPath: async (page) => {
      await deleteAndReplaceExisting(page);
      await page.getByRole('button', { name: 'Review changes', exact: true }).click();
    },
    visibleOnceDrawn: (page) => page.getByText('Also deletes its variable LOG_LEVEL', { exact: false }),
  },
  'question before an apply that deletes what a repository has': {
    path: '/?repository=lunch/api&existing-settings',
    reachFromPath: async (page) => {
      await deleteAndReplaceExisting(page);
      await page.getByRole('button', { name: 'Review changes', exact: true }).click();
      await page.getByRole('textbox', { name: longestSecret, exact: true }).fill('a made-up value');
      await page.getByRole('button', { name: 'Apply', exact: true }).click();
    },
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Delete 2 and apply', exact: true }),
  },
  'queued applies waiting to continue': {
    path: '/?queued-applies',
    reachFromPath: (page) => page.locator('.queue-menu > summary').click(),
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Continue', exact: true }),
  },
  'shared rulesets': {
    path: '/rulesets',
    visibleOnceDrawn: (page) => page.getByRole('link', { name: /Main Branch Used by 2 profiles/u }),
  },
  'shared rulesets of a type none has': {
    path: '/rulesets',
    reachFromPath: (page) => showRulesetType(page, 'Tags'),
    visibleOnceDrawn: (page) => page.getByRole('heading', { name: 'No rulesets found', exact: true }),
  },
  'selected shared rulesets': {
    path: '/rulesets',
    reachFromPath: (page) => page.getByRole('checkbox', { name: 'Select Main', exact: true }).check(),
    visibleOnceDrawn: (page) => page.getByRole('heading', { name: '1 ruleset selected', exact: true }),
  },
  'shared ruleset editor': {
    path: '/rulesets?definition=definitions%2Fruleset%2FMain.yaml',
    visibleOnceDrawn: (page) => page.getByRole('textbox', { name: 'Name', exact: true }),
  },
  'shared Actions policy editor': {
    path: '/actions-policies?definition=definitions%2Factions-policy%2FApproved.yaml',
    visibleOnceDrawn: (page) => page.getByRole('radiogroup', { name: 'Enforcement', exact: true }),
  },
  'shared environment editor': {
    path: '/environments?definition=definitions%2Fenvironment%2Fproduction.yaml',
    visibleOnceDrawn: (page) => page.getByRole('textbox', { name: 'Name', exact: true }),
  },
  'shared variables': {
    path: '/variables',
    visibleOnceDrawn: (page) => page.getByRole('link', { name: /^APPLE_TEAM_ID A1B2C3D4E5/u }),
  },
  'selected shared variables': {
    path: '/variables?assigned-variables',
    reachFromPath: async (page) => {
      await page.getByRole('checkbox', { name: 'Select APPLE_TEAM_ID', exact: true }).check();
      await page.getByRole('checkbox', { name: 'Select CLOUDFLARE_ACCOUNT_ID', exact: true }).check();
      await page.getByRole('combobox', { name: 'Add to', exact: true }).selectOption('Folder: Work');
      await page.getByRole('button', { name: 'Add', exact: true }).click();
    },
    visibleOnceDrawn: (page) => page.getByText('Added CLOUDFLARE_ACCOUNT_ID to Work.', { exact: true }),
  },
  "where a shared variable's new value goes": {
    path: '/variables?assigned-variables&definition=definitions%2Fvariable%2FAPPLE_TEAM_ID.yaml',
    reachFromPath: (page) => saveVariable(page, '0123456789abcdef-'.repeat(12)),
    visibleOnceDrawn: (page) => page.getByRole('heading', { name: 'Update APPLE_TEAM_ID in 1 repository?' }),
  },
  'shared variable that looks like a secret': {
    path: '/variables?definition=definitions%2Fvariable%2FAPP_STORE_CONNECT_METADATA_API_KEY_ISSUER_ID.yaml',
    reachFromPath: (page) => page.getByRole('textbox', { name: 'Value', exact: true }).fill(valueLikeSecret),
    visibleOnceDrawn: (page) => page.getByRole('checkbox', { name: 'It isn’t a secret', exact: true }),
  },
  'new shared variable': {
    path: '/variables?new',
    reachFromPath: async (page) => {
      await page
        .getByRole('textbox', { name: 'Name', exact: true })
        .fill('app_store_connect_metadata_api_private_key_id_token');
      await page.getByRole('textbox', { name: 'Value', exact: true }).fill(valueLikeSecret);
    },
    visibleOnceDrawn: (page) => page.getByRole('checkbox', { name: 'It isn’t a secret', exact: true }),
  },
  'variables of a shared environment': {
    path: '/environments?definition=definitions%2Fenvironment%2Fapp-store.yaml',
    reachFromPath: async (page) => {
      await page.getByRole('button', { name: /^ASC_DEVELOPER_API_KEY_ID/u }).click();
      await page.getByRole('button', { name: 'New variable here', exact: true }).click();
    },
    visibleOnceDrawn: (page) => page.getByText('Give it a name.', { exact: true }),
  },
  'secrets of a shared environment': {
    path: '/environments?definition=definitions%2Fenvironment%2Fapp-store.yaml',
    reachFromPath: async (page) => {
      const field = page.getByRole('textbox', { name: 'Secret name', exact: true });
      await field.fill('app_store_connect_distribution_certificate_password');
      await field.press('Enter');
      await field.fill('not-a-name');
      await field.press('Enter');
    },
    visibleOnceDrawn: (page) => page.getByText('A secret name is letters, digits and underscores'),
  },
  'secrets of a profile': {
    path: '/profiles',
    reachFromPath: async (page) => {
      await page.getByText('shared-api', { exact: true }).click();
      await page.getByRole('tab', { name: 'Secrets', exact: true }).click();
      await page
        .getByRole('textbox', { name: 'Secret name', exact: true })
        .fill('app_store_connect_distribution_certificate_password');
      await page.getByRole('button', { name: 'Add secret name', exact: true }).click();
      await page.getByRole('checkbox', { name: /^Select APP_STORE_CONNECT/u }).check();
    },
    visibleOnceDrawn: (page) => page.getByText('Not saved', { exact: true }),
  },
  'profile with a shared variable': {
    path: '/profiles',
    reachFromPath: async (page) => {
      await page.getByText('shared-api', { exact: true }).click();
      await page.getByRole('tab', { name: 'Variables', exact: true }).click();
      await page
        .getByRole('combobox', { name: 'Use a shared variable', exact: true })
        .selectOption('definitions/variable/APP_STORE_CONNECT_METADATA_API_KEY_ISSUER_ID.yaml');
    },
    visibleOnceDrawn: (page) => page.getByText('Linked', { exact: true }),
  },
  'repair with a value that looks like a secret': {
    path: '/profiles',
    reachFromPath: async (page) => {
      await page.getByText('invalid', { exact: true }).click();
      await page
        .getByRole('textbox', { name: 'Profile YAML', exact: true })
        .fill(`variables: [{ name: APP_STORE_CONNECT_METADATA_API_KEY_ISSUER_ID, value: ${valueLikeSecret} }]`);
    },
    visibleOnceDrawn: (page) => page.getByRole('checkbox', { name: 'It isn’t a secret', exact: true }),
  },
  'reusable items an import carries': {
    path: '/profiles',
    reachFromPath: (page) =>
      importFile(
        page,
        'a-profile-file-with-a-long-name-and-no-spaces.yaml',
        'references: { rulesets: [../definitions/ruleset/Main.yaml] }\nbundled:\n  ../definitions/ruleset/Main.yaml: { kind: ruleset, rulesets: [{ name: Main, enforcement: disabled }] }\n',
      ),
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Continue', exact: true }),
  },
  'an import before it is saved': {
    path: '/rulesets',
    reachFromPath: (page) =>
      importFile(page, 'protect-main.yaml', 'kind: ruleset\nrulesets: [{ name: Protect main, enforcement: active }]\n'),
    visibleOnceDrawn: (page) => page.getByText('Not saved yet.', { exact: true }),
  },
  'new shared definition': {
    path: '/rulesets?new',
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Create definition', exact: true }),
  },
  'profile with shared references': {
    path: '/profiles',
    reachFromPath: async (page) => {
      await page.getByText('shared-api', { exact: true }).click();
      await page.getByRole('tab', { name: 'Rulesets', exact: true }).click();
    },
    visibleOnceDrawn: (page) => page.getByRole('combobox', { name: 'Use a reusable ruleset', exact: true }),
  },
  'creating a reusable environment': {
    path: '/profiles',
    reachFromPath: async (page) => {
      await page.getByText('shared-api', { exact: true }).click();
      await page.getByRole('tab', { name: 'Environments', exact: true }).click();
      await page.getByRole('button', { name: 'New environment', exact: true }).click();
      await page.getByRole('textbox', { name: 'Name', exact: true }).fill('staging');
      await page.getByRole('checkbox', { name: /^Also save as a reusable environment/u }).check();
    },
    visibleOnceDrawn: (page) => page.getByRole('textbox', { name: 'Reusable definition name', exact: true }),
  },
  'sign-in': {
    path: '/?signed-out',
    visibleOnceDrawn: (page) => page.getByRole('heading', { name: 'Configuration management for GitHub repositories' }),
  },
  repositories: {
    path: '/',
    visibleOnceDrawn: (page) =>
      page.getByRole('checkbox', { name: 'Select lunch/a_repository_name_with_no_hyphens_in_it_at_all' }),
  },
  'repositories after a refresh': {
    path: '/',
    reachFromPath: async (page) => {
      await page
        .getByRole('checkbox', { name: 'Select lunch/a_repository_name_with_no_hyphens_in_it_at_all' })
        .waitFor();
      await page.getByRole('button', { name: 'Refresh' }).click();
    },
    visibleOnceDrawn: (page) => page.getByText(/^\d+s$/u),
  },
  'selected panel': {
    path: '/',
    reachFromPath: (page) =>
      page.getByRole('checkbox', { name: 'Select lunch/a_repository_name_with_no_hyphens_in_it_at_all' }).check(),
    visibleOnceDrawn: (page) => page.getByRole('heading', { name: '1 repository selected' }),
  },
  'owner menu': {
    path: '/',
    reachFromPath: (page) => page.getByText('All owners').click(),
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Only personal' }),
  },
  'filter menu': {
    path: '/',
    reachFromPath: (page) => page.locator('summary', { hasText: 'Filter' }).click(),
    visibleOnceDrawn: (page) => page.getByRole('checkbox', { name: /^an-unusually-long-github-topic/u }),
  },
  'filters on': {
    path: '/',
    reachFromPath: async (page) => {
      await page.locator('summary', { hasText: 'Filter' }).click();
      await page.getByRole('checkbox', { name: /^an-unusually-long-github-topic/u }).check();
      await page.getByRole('radio', { name: 'Private' }).check();
    },
    visibleOnceDrawn: (page) =>
      page.getByRole('button', {
        name: 'Remove the topic filter an-unusually-long-github-topic-of-fifty-characters',
      }),
  },
  'filter menu beside the selected panel': {
    path: '/',
    reachFromPath: async (page) => {
      await page.getByRole('checkbox', { name: 'Select lunch/api' }).check();
      await page.locator('summary', { hasText: 'Filter' }).click();
    },
    visibleOnceDrawn: (page) => page.getByRole('checkbox', { name: /^an-unusually-long-github-topic/u }),
  },
  'sort menu beside the selected panel': {
    path: '/',
    reachFromPath: async (page) => {
      await page.getByRole('checkbox', { name: 'Select lunch/api' }).check();
      await page.locator('summary', { hasText: 'Sort:' }).click();
    },
    visibleOnceDrawn: (page) => page.getByRole('radio', { name: 'Last pushed, oldest first' }),
  },
  'sort menu': {
    path: '/',
    reachFromPath: (page) => page.locator('summary', { hasText: 'Sort:' }).click(),
    visibleOnceDrawn: (page) => page.getByRole('radio', { name: 'Last pushed, oldest first' }),
  },
  'sorted by last push': {
    path: '/',
    reachFromPath: async (page) => {
      await page.locator('summary', { hasText: 'Sort:' }).click();
      await page.getByRole('radio', { name: 'Last pushed, newest first' }).check();
    },
    visibleOnceDrawn: (page) => page.getByText('Pushed 11 months ago'),
  },
  'account menu': {
    path: '/',
    reachFromPath: (page) => page.locator('.account-menu > summary').click(),
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Sign out' }),
  },
  'repository details': {
    path: '/?repository=lunch/a_repository_name_with_no_hyphens_in_it_at_all',
    visibleOnceDrawn: (page) =>
      page.getByRole('heading', { name: 'a_repository_name_with_no_hyphens_in_it_at_all', exact: true }),
  },
  "a repository's profiles": {
    path: '/?repository=lunch/a_repository_name_with_no_hyphens_in_it_at_all',
    reachFromPath: (page) =>
      page
        .getByRole('button', { name: 'Edit the profiles of lunch/a_repository_name_with_no_hyphens_in_it_at_all' })
        .click(),
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Move teams/website down' }),
  },
  "a repository's variables, with the ones only on GitHub": {
    path: '/?assigned-variables&repository=lunch/mobile',
    reachFromPath: (page) => page.getByRole('button', { name: 'Show variables only on GitHub', exact: true }).click(),
    visibleOnceDrawn: (page) =>
      page.getByRole('button', { name: 'Make A_VARIABLE_SOMEONE_ADDED_ON_GITHUB_ITSELF shared', exact: true }),
  },
  "a repository's shared variables": {
    path: '/?assigned-variables&repository=lunch/mobile',
    reachFromPath: (page) =>
      page.getByRole('button', { name: 'Edit the variables of lunch/mobile', exact: true }).click(),
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Remove GONE', exact: true }),
  },
  'the secrets a repository needs': {
    path: '/?assigned-variables&repository=lunch/api',
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Edit the secrets of lunch/api', exact: true }),
  },
  "secrets in a repository's own settings": {
    path: '/own-settings?repository=lunch/api&tab=secrets&assigned-variables',
    reachFromPath: (page) => page.getByRole('button', { name: /^Remove APP_STORE_CONNECT/u }).click(),
    visibleOnceDrawn: (page) => page.getByText('Off the list. The secret stays on GitHub.', { exact: true }),
  },
  'variables of a folder': {
    path: '/?assigned-variables',
    reachFromPath: openFolderProfiles,
    visibleOnceDrawn: (page) => page.getByRole('combobox', { name: 'Add a variable', exact: true }),
  },
  "a repository's own settings": {
    path: '/own-settings?repository=lunch/a_repository_name_with_no_hyphens_in_it_at_all',
    reachFromPath: async (page) => {
      await page.getByRole('tab', { name: 'Actions', exact: true }).click();
      await page.getByRole('textbox', { name: 'Added action patterns', exact: true }).fill('octo-org/build@*');
    },
    visibleOnceDrawn: (page) => page.getByText('Set in its own settings. Not saved yet.', { exact: true }),
  },
  'changed profiles notice': {
    path: '/',
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Review apply to 1 repository', exact: true }),
  },
  'folder profiles': {
    path: '/',
    reachFromPath: async (page) => {
      await newFolder(page);
      await openFolderProfiles(page);
      await page.getByRole('combobox', { name: 'Add a profile' }).selectOption('base.yaml');
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      await page.getByRole('combobox', { name: 'Add a profile' }).selectOption('teams/website.yaml');
      await page.getByRole('button', { name: 'Add', exact: true }).click();
    },
    visibleOnceDrawn: (page) =>
      page.getByRole('checkbox', { name: 'Apply profiles and variables to repositories moved here' }),
  },
  'apply edits': {
    path: '/?repository=lunch/api',
    reachFromPath: (page) => page.getByRole('button', { name: 'Apply', exact: true }).click(),
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Review changes', exact: true }),
  },
  'apply review': {
    path: '/?repository=lunch/api',
    reachFromPath: async (page) => {
      await page.getByRole('button', { name: 'Apply', exact: true }).click();
      await page.getByRole('button', { name: 'Review changes', exact: true }).click();
    },
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Leave out Wiki, repository.has_wiki', exact: true }),
  },
  'apply edits with the list of profiles open': {
    path: '/?repository=lunch/a_repository_name_with_no_hyphens_in_it_at_all',
    reachFromPath: async (page) => {
      await page.getByRole('button', { name: 'Review apply', exact: true }).click();
      await page.getByText('2 profiles', { exact: true }).click();
    },
    visibleOnceDrawn: (page) => page.getByRole('list', { name: 'Profiles, in the order they apply', exact: true }),
  },
  'batch apply review': {
    path: '/',
    reachFromPath: async (page) => {
      await page.getByRole('checkbox', { name: 'Select lunch/api' }).check();
      await page.getByRole('button', { name: 'Review apply', exact: true }).click();
    },
    visibleOnceDrawn: (page) => page.getByRole('region', { name: 'All repositories', exact: true }),
  },
  'found config repositories': {
    path: '/?config-repositories',
    reachFromPath: (page) =>
      page.getByRole('radio', { name: /^lunch\/a_repository_name_with_no_hyphens_in_it_at_all/u }).check(),
    visibleOnceDrawn: (page) =>
      page
        .getByRole('form', { name: 'Which config repository holds your profiles?' })
        .getByRole('textbox', { name: 'Folder in the repository' }),
  },
  'settings with the form to create a repository': {
    path: '/settings',
    reachFromPath: openFormToCreateRepository,
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Create private repository' }),
  },
  'settings with the name of a new repository taken': {
    path: '/settings',
    reachFromPath: async (page) => {
      await openFormToCreateRepository(page);
      await page.getByRole('textbox', { name: /^Name/u }).fill('dotfiles');
      await page.getByRole('button', { name: 'Create private repository' }).click();
    },
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Use that repository…' }),
  },
  'settings with a repository created and not connected': {
    path: '/settings',
    reachFromPath: async (page) => {
      await page.evaluate(() => window.dispatchEvent(new Event('refuse-config')));
      await openFormToCreateRepository(page);
      await page.getByRole('button', { name: 'Create private repository' }).click();
    },
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Try again' }),
  },
  settings: { path: '/settings', visibleOnceDrawn: (page) => page.getByRole('heading', { name: 'Account' }) },
  "settings with what the config repository can't have of the defaults": {
    path: '/settings?config-limits',
    reachFromPath: useConfigRepositoryFromOpenSettings,
    visibleOnceDrawn: (page) =>
      page.getByText(
        /^3 changes to review\. Some of it can't be checked or set here: GitHub refused to read GitHub Pages .* that needs the Pages read permission, and this repository’s plan does not support rulesets\.$/u,
      ),
  },
  'settings with the offer of the default repository settings': {
    path: '/settings',
    reachFromPath: useConfigRepositoryFromOpenSettings,
    visibleOnceDrawn: (page) =>
      page
        .getByRole('region', { name: "Apply Repotted's default settings to trae/repotted-config?" })
        .getByRole('button', { name: 'Review changes…' }),
  },
  'settings with changes to the default repository settings that would block a sync': {
    path: '/settings',
    reachFromPath: async (page) => {
      await useConfigRepositoryFromOpenSettings(page);
      const sync = page.getByRole('button', { name: 'Sync', exact: true });
      await expect(sync).toBeEnabled();
      await page.evaluate(() =>
        window.dispatchEvent(
          new CustomEvent('push-config-file', {
            detail: {
              path: 'repositories/trae/repotted-config.yaml',
              text: "kind: repository\napply_to: trae/repotted-config\nrulesets: [{ name: 'A_ruleset_named_at_length_that_requires_pull_requests', conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } }, rules: [{ type: pull_request }] }]\n",
            },
          }),
        ),
      );
      await sync.click();
    },
    visibleOnceDrawn: (page) =>
      page.getByText(/^“A_ruleset_named_at_length_that_requires_pull_requests” would refuse commits/u),
  },
  profiles: { path: '/profiles', visibleOnceDrawn: (page) => page.getByText('website', { exact: true }) },
  'profiles in folders': {
    path: '/profiles',
    reachFromPath: async (page) => {
      await putInNewFolder(page, 'base');
      await page.getByRole('checkbox', { name: 'Select Shared/base', exact: true }).check();
    },
    visibleOnceDrawn: (page) => page.getByRole('heading', { name: '1 profile selected', exact: true }),
  },
  'rulesets in folders': {
    path: '/rulesets',
    reachFromPath: (page) => putInNewFolder(page, 'Main'),
    visibleOnceDrawn: (page) => page.getByText('Nothing in this folder yet.'),
  },
  'new folder for the selected profiles': {
    path: '/profiles',
    reachFromPath: async (page) => {
      await page.getByRole('checkbox', { name: 'Select base', exact: true }).check();
      await page.locator('.toolbar').getByRole('button', { name: 'New folder', exact: true }).click();
    },
    visibleOnceDrawn: (page) => page.getByRole('checkbox', { name: 'Put base in it', exact: true }),
  },
  'deleting a folder of profiles': {
    path: '/profiles',
    reachFromPath: async (page) => {
      await page.getByLabel('Edit teams', { exact: true }).click();
      await page.getByRole('button', { name: 'Delete folder', exact: true }).click();
    },
    visibleOnceDrawn: (page) => page.getByRole('heading', { name: 'Delete teams?', exact: true }),
  },
  'deleting a profile many repositories use': {
    path: '/',
    reachFromPath: async (page) => {
      await assignBaseProfileWidely(page);
      await openPage(page, 'Profiles');
      await page.getByText('base', { exact: true }).click();
      await page.getByRole('button', { name: 'Delete profile', exact: true }).click();
    },
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Unassign and delete', exact: true }),
  },
  'applying a saved change': {
    path: '/profiles',
    reachFromPath: (page) => saveBaseWithSettings(page, { Wiki: 'On', Projects: 'On' }),
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Review apply', exact: true }),
  },
  'invalid profile repair': {
    path: '/profiles',
    reachFromPath: (page) => page.getByText('invalid', { exact: true }).click(),
    visibleOnceDrawn: (page) => page.getByRole('textbox', { name: 'Profile YAML', exact: true }),
  },
  'profile editor with group actions': {
    path: '/profiles',
    reachFromPath: (page) => page.getByText('website', { exact: true }).click(),
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Stop managing all: 2 settings in About' }),
  },
  'profile editor with save problems': {
    path: '/profiles',
    reachFromPath: async (page) => {
      await page.getByText('website', { exact: true }).click();
      await page.getByRole('textbox', { name: /^Default branch/u }).fill('main dev');
      await page.getByRole('button', { name: '1 thing to fix', exact: true }).click();
    },
    visibleOnceDrawn: (page) => page.getByRole('heading', { name: '1 thing to fix before you save' }),
  },
  'profile editor after a batch action': {
    path: '/profiles',
    reachFromPath: async (page) => {
      await page.getByText('website', { exact: true }).click();
      await page.getByRole('button', { name: 'Stop managing all: 1 setting in Features' }).click();
    },
    visibleOnceDrawn: (page) => page.getByRole('button', { name: 'Undo' }),
  },
  'profile editor list with an entry selected': {
    path: '/profiles',
    reachFromPath: async (page) => {
      await page.getByText('unfinished', { exact: true }).click();
      await page.getByRole('tab', { name: /^Labels/u }).click();
      await page.getByRole('checkbox', { name: 'Select unfinished', exact: true }).check();
    },
    visibleOnceDrawn: (page) => page.getByText('1 selected', { exact: true }),
  },
  'profile editor after Reset': {
    path: '/profiles',
    reachFromPath: async (page) => {
      await page.getByText('website', { exact: true }).click();
      await page.getByRole('button', { name: 'Stop managing all: 1 setting in Features' }).click();
      const more = page.locator('.save-bar summary', { hasText: 'More' });
      if (await more.isVisible()) {
        await more.click();
      }
      await page.locator('.save-bar').getByRole('button', { name: 'Reset', exact: true }).click();
    },
    visibleOnceDrawn: (page) => page.getByText('1 unsaved change was discarded.', { exact: true }),
  },
  'settings a capture could not read': {
    path: '/profiles/new',
    reachFromPath: async (page) => {
      await page.getByRole('textbox', { name: 'Name' }).fill('dotfiles');
      await page.getByRole('radio', { name: /^A repository/u }).check();
      await page.getByRole('combobox', { name: 'Repository to capture' }).selectOption('trae/dotfiles');
      await page.getByRole('button', { name: 'Capture' }).click();
      await page.locator('button.row[data-profile$="dotfiles.yaml"]').click();
      await page.getByText("3 settings weren't captured").click();
    },
    visibleOnceDrawn: (page) => page.getByText('GitHub shows these only with a payment method on file.'),
  },
};

const origin = 'https://repotted.test';
const site = new URL('../../static/', import.meta.url);

const test = base.extend<object, { bundle: string }>({
  bundle: [
    // eslint-disable-next-line no-empty-pattern -- Playwright reads a fixture's dependencies from its first parameter, and this one has none
    async ({}, use) => {
      const result = await build({
        entryPoints: [fileURLToPath(new URL('harness.tsx', import.meta.url))],
        ...pageEsbuildOptions,
        write: false,
      });
      await use(result.outputFiles.map((file) => file.text).join(''));
    },
    { scope: 'worker' },
  ],
  // Serves static/ and the bundle, with index.html for the app's own routes, as the
  // Worker's assets do. Any other address, such as an avatar on GitHub, is refused.
  context: async ({ context, bundle }, use) => {
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) {
        await route.abort();
      } else if (url.pathname === '/app.js') {
        await route.fulfill({ body: bundle, contentType: 'text/javascript' });
      } else {
        const file = extname(url.pathname) === '' ? 'index.html' : url.pathname.slice(1);
        await route.fulfill({ path: fileURLToPath(new URL(file, site)) });
      }
    });
    await use(context);
  },
});

test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });

  test('the home page says what Repotted is, and leads to the docs', async ({ page }) => {
    await page.goto('/');
    const heading = page.getByRole('heading', {
      name: 'Configuration management for GitHub repositories',
      exact: true,
    });
    await expect(heading).toBeInViewport();
    await expect(page.getByRole('link', { name: 'The docs' })).toHaveAttribute('href', 'https://docs.repotted.dev');
  });
});

test('creation confirms across navigation and closes after five seconds', async ({ page }) => {
  await page.clock.install();
  await page.goto('/profiles/new');
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('confirmed');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const confirmation = page.locator('.toasts');
  await expect(confirmation.getByText('confirmed created.', { exact: true })).toBeVisible();
  await page.clock.runFor(5000);
  await expect(confirmation.getByRole('button', { name: 'Dismiss confirmation' })).toHaveCount(0);
});

test("the app's header and its menu stay in view on a scrolled page", async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Repositories', exact: true })).toBeVisible();
  await expectHeaderInViewOnceScrolled(page);

  await page.locator('.account-menu > summary').click();
  await expect(page.locator('.account-menu > .menu-panel')).toBeInViewport({ ratio: 1 });
  const signOut = page.getByRole('button', { name: 'Sign out', exact: true });
  await signOut.scrollIntoViewIfNeeded();
  await expect(signOut).toBeInViewport({ ratio: 1 });
});

test("a save bar's menu can be pressed on a phone on its side, where it reaches the header", async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 331 });
  await page.goto('/profiles');
  await page.getByText('website', { exact: true }).click();
  await chooseOption(page, 'Wiki', 'Off');
  await page.evaluate(() => {
    scrollTo(0, 300);
  });
  await page.locator('.bar-more > summary').click();
  await page.locator('.save-bar').getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('1 unsaved change was discarded.');
});

test('a scrolled page has a button to its top, which covers nothing at its end', async ({ page }) => {
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 0, height: 480 });
  await page.goto('/');
  const heading = page.getByRole('heading', { name: 'Repositories', exact: true });
  await expect(heading).toBeVisible();
  const toTop = page.getByRole('button', { name: 'Return to top', exact: true });
  await expect(toTop).toHaveCount(0);

  await page.evaluate(() => {
    scrollTo(0, document.documentElement.scrollHeight);
  });
  await expect(toTop).toBeInViewport({ ratio: 1 });
  const lastRow = page.locator('button.row').last();
  await expect
    .poll(async () => {
      await page.evaluate(() => {
        scrollTo(0, document.documentElement.scrollHeight);
      });
      return (await boxOf(toTop)).top - (await boxOf(lastRow)).bottom;
    })
    .toBeGreaterThanOrEqual(0);

  await toTop.click();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  await expect(toTop).toHaveCount(0);
  await expect(heading).toBeFocused();
});

test('the button to the top covers nothing that follows a save bar', async ({ page }) => {
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 0, height: 480 });
  await page.goto('/profiles');
  await page.getByText('invalid', { exact: true }).click();
  await page.getByRole('button', { name: 'Show YAML', exact: true }).click();
  const yaml = page.getByRole('region', { name: 'invalid as YAML', exact: true });
  await expect(yaml).toBeVisible();
  const toTop = page.getByRole('button', { name: 'Return to top', exact: true });
  await page.evaluate(() => {
    scrollTo(0, document.documentElement.scrollHeight);
  });
  await expect(toTop).toBeVisible();
  await expect
    .poll(async () => {
      await page.evaluate(() => {
        scrollTo(0, document.documentElement.scrollHeight);
      });
      return (await boxOf(toTop)).top - (await boxOf(yaml)).bottom;
    })
    .toBeGreaterThanOrEqual(0);
});

test('the button to the top stays over the save bar and a confirmation', async ({ page }) => {
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 0, height: 480 });
  await page.goto('/profiles');
  await page.getByText('website', { exact: true }).click();
  await page.locator('.save-bar').waitFor();
  await page.evaluate(() => {
    scrollTo(0, 600);
  });
  const toTop = page.getByRole('button', { name: 'Return to top', exact: true });
  const saveBar = page.locator('.save-bar');
  await expect.poll(async () => (await boxOf(saveBar)).top - (await boxOf(toTop)).bottom).toBeGreaterThanOrEqual(0);

  await chooseOption(page, 'Wiki', 'Off');
  if (await page.locator('.bar-more > summary').isVisible()) {
    await page.locator('.bar-more > summary').click();
  }
  await saveBar.getByRole('button', { name: 'Reset', exact: true }).click();
  const confirmation = page.locator('.toast');
  await expect(confirmation).toBeVisible();
  await page.evaluate(() => {
    scrollTo(0, 600);
  });
  await expect
    .poll(async () => (await boxOf(confirmation)).top - (await boxOf(toTop)).bottom)
    .toBeGreaterThanOrEqual(0);
  await expect
    .poll(async () => (await boxOf(saveBar)).top - (await boxOf(confirmation)).bottom)
    .toBeGreaterThanOrEqual(0);
});

function buttonGroupsWithEmptySpace(): string[] {
  const found: string[] = [];
  for (const group of document.querySelectorAll('.segments')) {
    if (!group.checkVisibility({ visibilityProperty: true })) {
      continue;
    }
    const report = (problem: string): void => {
      found.push(`${group.textContent.trim().slice(0, 60)} ${problem}`);
    };
    const { right } = group.getBoundingClientRect();
    const endOfEachLine = new Map<number, number>();
    for (const option of group.children) {
      const { top, right: end, height } = option.getBoundingClientRect();
      endOfEachLine.set(Math.round(top), end);
      const colored = option.querySelector('span')!.getBoundingClientRect().height;
      if (height - colored > 1) {
        report(`leaves ${Math.round(height - colored)}px uncolored under "${option.textContent.trim()}"`);
      }
    }
    for (const end of endOfEachLine.values()) {
      if (right - end > 2) {
        report(`leaves ${Math.round(right - end)}px empty after an option`);
      }
    }
  }
  return found;
}

/** Only taps, since a mouse left where the confirmation then shows would hold its countdown. */
async function hideFromList(page: Page, name: string): Promise<void> {
  await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).tap();
  await page.getByRole('button', { name: 'Hide from list', exact: true }).tap();
}

test('hiding a repository confirms with an Undo that keeps the keyboard and gives it back', async ({ page }) => {
  await page.goto('/');
  const select = page.getByRole('checkbox', { name: 'Select lunch/api', exact: true });
  await select.check();
  await page.getByRole('button', { name: 'Hide from list', exact: true }).press('Enter');
  const toast = page.locator('.toast-undoable');
  await expect(toast).toContainText('lunch/api is hidden from the list.');
  await expect(select).toHaveCount(0);
  const undo = toast.getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeFocused();
  await expect(undo).toHaveAccessibleDescription(/^lunch\/api is hidden from the list\./u);
  expect(await page.evaluate(elementsPastViewportEdges), 'elements past the edges').toEqual([]);

  await undo.press('Enter');
  await expect(toast).toHaveCount(0);
  await expect(page.locator('button.row[data-repository="lunch/api"]')).toBeFocused();

  await select.uncheck();
  await hideFromList(page, 'lunch/api');
  await toast.getByRole('button', { name: 'Dismiss confirmation' }).press('Enter');
  await expect(toast).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Repositories', exact: true })).toBeFocused();
  await expect(page.getByText('Show hidden', { exact: false }).first()).toBeVisible();
});

test("a hide's Undo closes by itself after a tap, but waits for the keyboard", async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  const toast = page.locator('.toast-undoable');
  await hideFromList(page, 'lunch/api');
  await expect(toast).toBeVisible();
  await page.clock.runFor(15_000);
  await expect(toast).toHaveCount(0);

  await page.getByRole('checkbox', { name: 'Select lunch/docs', exact: true }).check();
  await page.getByRole('button', { name: 'Hide from list', exact: true }).press('Enter');
  await expect(toast.getByRole('button', { name: 'Undo', exact: true })).toBeFocused();
  await page.clock.runFor(60_000);
  await expect(toast).toBeVisible();
});

test("a hide's Undo stays on another page and beside a later confirmation", async ({ page }) => {
  await page.goto('/');
  await hideFromList(page, 'lunch/a_repository_name_with_no_hyphens_in_it_at_all');
  await openPage(page, 'Profiles');
  await page.getByRole('link', { name: 'New profile', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('confirmed');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.locator('.toasts [role="status"]')).toContainText('confirmed created.');
  const toast = page.locator('.toast-undoable');
  await expect(toast).toBeVisible();
  expect(await page.evaluate(elementsPastViewportEdges), 'elements past the edges').toEqual([]);
  await toast.getByRole('button', { name: 'Undo', exact: true }).click();
  await openPage(page, 'Repositories');
  await expect(
    page.getByRole('checkbox', { name: 'Select lunch/a_repository_name_with_no_hyphens_in_it_at_all', exact: true }),
  ).toBeVisible();
});

test("a batch action's Undo gives the keyboard back to the actions, and another change withdraws it", async ({
  page,
}) => {
  await page.goto('/profiles');
  await page.getByText('website', { exact: true }).click();
  const remove = page.getByRole('button', { name: 'Stop managing all: 1 setting in Features' });
  await remove.press('Enter');
  const toast = page.locator('.toast-undoable');
  await expect(toast).toContainText('1 setting is no longer set in this profile.Nothing changes until you save.');
  const undo = toast.getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeFocused();
  await undo.press('Enter');
  await expect(toast).toHaveCount(0);
  await expect(remove).toBeFocused();

  await remove.press('Enter');
  await expect(toast).toBeVisible();
  await page.getByRole('textbox', { name: /^Default branch/u }).fill('develop');
  await expect(toast).toHaveCount(0);
});

test("leaving a profile gives up a batch action's Undo", async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('website', { exact: true }).click();
  await page.getByRole('button', { name: 'Stop managing all: 1 setting in Features' }).click();
  const toast = page.locator('.toast-undoable');
  await expect(toast).toBeVisible();
  await openPage(page, 'Profiles');
  await expect(toast).toHaveCount(0);
  await page.getByText('website', { exact: true }).click();
  const back = page.getByRole('button', { name: 'All profiles', exact: true });
  await expect(back).toBeFocused();
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
  await expect(back).toBeFocused();
  await expect(toast).toHaveCount(0);
});

test('Undo after hiding a repository from its details opens them again with the focus in them', async ({ page }) => {
  await page.goto('/?repository=lunch/api');
  await page.getByRole('button', { name: 'Hide from list', exact: true }).press('Enter');
  const undo = page.locator('.toast-undoable').getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeFocused();
  await undo.press('Enter');
  await expect(page.getByRole('complementary', { name: 'lunch/api', exact: true })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => document.activeElement?.matches('.panel-back, button.row[data-repository="lunch/api"]')),
    )
    .toBe(true);
});

test('hiding selected repositories while hidden ones show moves the focus to Undo', async ({ page }) => {
  await page.goto('/');
  await hideFromList(page, 'lunch/docs');
  await page.getByRole('checkbox', { name: /^Show hidden/u }).check();
  await page.getByRole('checkbox', { name: 'Select lunch/api', exact: true }).check();
  await page.getByRole('button', { name: 'Hide from list', exact: true }).press('Enter');
  const toast = page.locator('.toast-undoable');
  await expect(toast).toContainText('lunch/api is hidden from the list.');
  await expect(toast.getByRole('button', { name: 'Undo', exact: true })).toBeFocused();
});

test("Undo from another page gives the focus to that page's heading", async ({ page }) => {
  await page.goto('/');
  await hideFromList(page, 'lunch/api');
  await openPage(page, 'Settings');
  await page.locator('.toast-undoable').getByRole('button', { name: 'Undo', exact: true }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Settings', exact: true, level: 1 })).toBeFocused();
});

test('a new profile and an import are listed while GitHub still answers, and the header says they are saving', async ({
  page,
}) => {
  await moveProfilesToGitHub(page);
  await openPage(page, 'Profiles');
  await page.evaluate(() => window.dispatchEvent(new Event('hold-config')));
  await page.getByRole('link', { name: 'New profile', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('made-here');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const confirmation = page.locator('.toasts');
  await expect(confirmation.getByText('made-here created.', { exact: true })).toBeVisible();
  await expect(confirmation).toContainText('Saving to trae/repotted-config in the background.');
  await openPage(page, 'Profiles');
  await importFile(page, 'service.yaml', 'repository: { has_wiki: true }\n');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('button.row[data-profile$="/service.yaml"]')).toBeVisible();
  await expect(page.locator('button.row[data-profile$="/made-here.yaml"]')).toBeVisible();

  await openPage(page, 'Settings');
  const card = page.locator('.queue-menu > summary');
  await expect(card).toHaveAccessibleName('Saving 2 changes');
  await card.click();
  const saves = page.getByRole('region', { name: 'Saves to GitHub', exact: true });
  await expect(saves.getByRole('listitem')).toHaveText(['made-hereNew', 'serviceNew']);
  expect(await page.evaluate(elementsPastViewportEdges), 'elements past the edges').toEqual([]);

  await page.evaluate(() => window.dispatchEvent(new Event('release-config')));
  await expect(card).toHaveCount(0);
});

test('a save GitHub refuses stays in the header on every page until it is tried again', async ({ page }) => {
  await moveProfilesToGitHub(page);
  await openPage(page, 'Profiles');
  await importFile(page, 'service.yaml', 'repository: { has_wiki: true }\n');
  await page.evaluate(() => window.dispatchEvent(new Event('refuse-config')));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const card = page.locator('.queue-menu > summary');
  await expect(card).toHaveAccessibleName('1 change not saved');
  await openPage(page, 'Repositories');
  await card.click();
  const saves = page.getByRole('region', { name: 'Saves to GitHub', exact: true });
  await expect(saves).toContainText('Not saved to trae/repotted-config. Config unavailable.');
  await expect(saves.getByRole('listitem')).toHaveText(['serviceNew']);
  expect(await page.evaluate(elementsPastViewportEdges), 'elements past the edges').toEqual([]);

  await page.evaluate(() => window.dispatchEvent(new Event('accept-config')));
  await saves.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(card).toHaveCount(0);
  await expect(page.locator('.account-menu > summary')).toBeFocused();
});

test("saving a folder's profiles goes on behind the page, and what GitHub refuses can be discarded", async ({
  page,
}) => {
  await moveProfilesToGitHub(page);
  await openPage(page, 'Repositories');
  await page.getByRole('checkbox', { name: 'Select lunch/api', exact: true }).check();
  await newFolder(page);
  const card = page.locator('.queue-menu > summary');
  await expect(card).toHaveCount(0);
  await openFolderProfiles(page);
  await page.evaluate(() => window.dispatchEvent(new Event('hold-config')));
  const dialog = page.getByRole('dialog', { name: 'Work', exact: true });
  await dialog.getByRole('combobox', { name: 'Add a profile' }).selectOption('base.yaml');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(card).toHaveAccessibleName('Saving 1 change');
  await openFolderProfiles(page);
  await expect(dialog.getByText('Not on GitHub yet', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();

  await page.evaluate(() => {
    window.dispatchEvent(new Event('refuse-config'));
    window.dispatchEvent(new Event('release-config'));
  });
  await openPage(page, 'Settings');
  await openPage(page, 'Repositories');
  await page.getByRole('checkbox', { name: 'Select lunch/docs', exact: true }).check();
  await newFolder(page, 'Later');
  await expect(card).toHaveAccessibleName(/ changes? not saved$/u);
  await openPage(page, 'Settings');
  await card.click();
  const saves = page.getByRole('region', { name: 'Repository list', exact: true });
  await expect(saves).toContainText('LaterCreate folder');
  expect(await page.evaluate(elementsPastViewportEdges), 'elements past the edges').toEqual([]);
  await saves.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(card).toHaveCount(0);
  await expect(page.locator('.account-menu > summary')).toBeFocused();
});

test('a move and a delete show at once, and go on behind the page as the header says', async ({ page }) => {
  await moveProfilesToGitHub(page);
  await openPage(page, 'Profiles');
  await page.evaluate(() => window.dispatchEvent(new Event('hold-config')));
  await page.getByRole('checkbox', { name: 'Select teams/website', exact: true }).check();
  await newFolder(page, 'Shared');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const shared = page.getByRole('region', { name: 'Shared', exact: true });
  await expect(shared).toContainText('Creating…');
  await expect(shared.getByRole('button', { name: /^Shared/u })).toBeFocused();
  const website = shared.getByRole('checkbox', { name: 'Select Shared/website', exact: true });
  await expect(website).toBeDisabled();
  await expect(website).not.toBeChecked();
  await expect(page.locator('button.row[data-profile$="website.yaml"]')).toContainText('Moving…');

  await page.getByText('base', { exact: true }).click();
  await page.getByRole('button', { name: 'Delete profile', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /elete/u }).click();
  const base = page.locator('button.row[data-profile$="base.yaml"]');
  await expect(page.getByRole('heading', { name: 'Profiles', exact: true })).toBeFocused();
  await expect(base).toHaveCount(0);

  const card = page.locator('.queue-menu > summary');
  await expect(card).toHaveAccessibleName('Saving 2 changes');
  await card.click();
  const moves = page.getByRole('region', { name: 'Moves and deletes', exact: true });
  await expect(moves.getByRole('listitem')).toHaveCount(2);
  expect(await page.evaluate(elementsPastViewportEdges), 'elements past the edges').toEqual([]);
  await page.keyboard.press('Escape');

  await page.evaluate(() => window.dispatchEvent(new Event('release-config')));
  await expect(card).toHaveCount(0);
  await expect(base).toHaveCount(0);
  await expect(shared.getByText('website')).toBeVisible();
});

test('a profile picked to duplicate is followed when it moves, and asked for again when it is deleted', async ({
  page,
}) => {
  await moveProfilesToGitHub(page);
  await openPage(page, 'Profiles');
  const source = page.getByRole('combobox', { name: /^Or reuse a saved file/u });
  const create = page.getByRole('button', { name: 'Create', exact: true });
  await page.evaluate(() => window.dispatchEvent(new Event('hold-config')));
  await page.getByRole('checkbox', { name: 'Select base', exact: true }).check();
  await newFolder(page, 'Shared');
  await expect(page.locator('button.row[data-profile$="base.yaml"]')).toContainText('Moving…');
  await page.getByRole('link', { name: 'New profile', exact: true }).click();
  await source.selectOption('base');
  await page.evaluate(() => window.dispatchEvent(new Event('release-config')));
  await expect(source.locator('option:checked')).toHaveText('Shared/base');
  await expect(create).toBeEnabled();

  await page.getByRole('button', { name: 'All profiles', exact: true }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('hold-config')));
  await page.locator('button.row[data-profile$="base.yaml"]').click();
  await page.getByRole('button', { name: 'Delete profile', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /elete/u }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('link', { name: 'New profile', exact: true }).click();
  await source.selectOption('Shared/base');
  await page.evaluate(() => window.dispatchEvent(new Event('release-config')));
  await expect(
    page.getByText('The file you picked is no longer there. Choose another.', { exact: true }),
  ).toBeVisible();
  await expect(create).toBeDisabled();
});

test('a duplicate says that it keeps the type of its file rather than asking for one', async ({ page }) => {
  await page.goto('/profiles/new');
  const owners = page.getByRole('group', { name: 'For repositories owned by', exact: true });
  await expect(owners.getByRole('radio')).toHaveCount(3);
  await page.getByRole('combobox', { name: /^Or reuse a saved file/u }).selectOption('base');
  await expect(owners.getByRole('radio')).toHaveCount(0);
  await expect(owners).toContainText('The copy keeps the type of the file it is made from.');
});

test('a new profile says that the repositories are still being read', async ({ page }) => {
  await page.goto('/profiles/new?hold-github');
  const capture = page.getByRole('radio', { name: /^A repository/u });
  await expect(page.getByText('Reading your repositories…', { exact: true })).toBeVisible();
  await expect(capture).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event('release-github')));
  await expect(capture).toBeEnabled();
});

test('a branch preview says that a profile the branch adds applies nothing yet', async ({ page }) => {
  await moveProfilesToGitHub(page);
  await openPage(page, 'Profiles');
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent('push-config-file', {
        detail: { path: 'later.yaml', text: '# Nothing yet\n', branch: 'feature' },
      }),
    ),
  );
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Preview a branch', exact: true });
  await picker.getByRole('textbox', { name: 'Branch name', exact: true }).fill('feature');
  await picker.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(page.getByRole('region', { name: 'later', exact: true })).toContainText('It applies nothing yet.');
});

test('a capture reads on behind the page, and can be stopped from the header', async ({ page }) => {
  await page.goto('/profiles/new');
  const capture = async (name: string): Promise<void> => {
    await page.getByRole('textbox', { name: 'Name' }).fill(name);
    await page.getByRole('radio', { name: /^A repository/u }).check();
    await page.getByRole('combobox', { name: 'Repository to capture' }).selectOption('trae/dotfiles');
    await page.getByRole('button', { name: 'Capture', exact: true }).click();
  };
  await expect(page.getByRole('radio', { name: /^A repository/u })).toBeEnabled();
  await page.evaluate(() => window.dispatchEvent(new Event('hold-github')));
  await capture('kept');
  await expect(page.getByText('Capturing trae/dotfiles as kept…', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'New profile', exact: true }).click();
  await capture('dropped');

  const card = page.locator('.queue-menu > summary');
  await expect(card).toHaveAccessibleName(/^(?:Capturing|Reading) 2 repositories$/u);
  await card.click();
  const captures = page.getByRole('region', { name: 'Captures', exact: true });
  await expect(captures.getByRole('listitem')).toHaveCount(2);
  expect(await page.evaluate(elementsPastViewportEdges), 'elements past the edges').toEqual([]);
  await captures.getByRole('button', { name: 'Stop: trae/dotfiles as dropped', exact: true }).click();
  await expect(card).toHaveAccessibleName(/^(?:Capturing|Reading) 1 repository$/u);

  await page.evaluate(() => window.dispatchEvent(new Event('release-github')));
  await expect(page.getByText('kept captured from trae/dotfiles.', { exact: true })).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(page.locator('button.row[data-profile$="/kept.yaml"]')).toBeVisible();
  await expect(page.locator('button.row[data-profile$="/dropped.yaml"]')).toHaveCount(0);
});

test('a capture that failed opens its form again with what was entered', async ({ page }) => {
  await page.goto('/rulesets?new');
  await page.getByRole('textbox', { name: /^Target name/u }).fill('Not there');
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('mine');
  await page.getByRole('radio', { name: /^A repository/u }).check();
  await page.getByRole('combobox', { name: 'Repository to capture' }).selectOption('trae/dotfiles');
  await page.getByRole('button', { name: 'Capture', exact: true }).click();

  const card = page.locator('.queue-menu > summary');
  await expect(card).toHaveAccessibleName('1 capture not finished');
  await page.getByRole('link', { name: 'New ruleset', exact: true }).click();
  const name = page.getByRole('textbox', { name: 'Name', exact: true });
  await name.fill('half filled');
  const change = page.getByRole('button', { name: 'Change: trae/dotfiles as mine', exact: true });
  await card.click();
  expect(await page.evaluate(elementsPastViewportEdges), 'elements past the edges').toEqual([]);
  await change.click();
  await page.getByRole('button', { name: 'Stay', exact: true }).click();
  await expect(name).toHaveValue('half filled');
  await card.click();
  await change.click();
  await page.getByRole('button', { name: 'Leave', exact: true }).click();

  await expect(page.getByRole('textbox', { name: /^Target name/u })).toHaveValue('Not there');
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('mine');
  await expect(page.getByRole('combobox', { name: 'Repository to capture' })).toHaveValue('trae/dotfiles');
  await expect(card).toHaveCount(0);
});

test('a move GitHub refuses can be tried again from the header', async ({ page }) => {
  await moveProfilesToGitHub(page);
  await openPage(page, 'Profiles');
  await page.evaluate(() => window.dispatchEvent(new Event('refuse-config')));
  await newFolder(page, 'Shared');
  const card = page.locator('.queue-menu > summary');
  await expect(card).toHaveAccessibleName('1 change not saved');
  await card.click();
  const moves = page.getByRole('region', { name: 'Moves and deletes', exact: true });
  await expect(moves).toContainText('Create profile folder: Shared');
  await expect(moves).toContainText('Config unavailable');
  await page.evaluate(() => window.dispatchEvent(new Event('accept-config')));
  await moves.getByRole('button', { name: /^Try again/u }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Shared', exact: true })).toBeVisible();
});

test('a delete of a profile that changed on GitHub can be dismissed, but not tried again', async ({ page }) => {
  await moveProfilesToGitHub(page);
  await openPage(page, 'Profiles');
  // A sync still under way would bring the pushed version in, and the list would show it.
  await expect(page.getByRole('button', { name: 'Sync', exact: true })).toBeEnabled();
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent('push-config-file', {
        detail: { path: 'base.yaml', text: 'repository: { description: Theirs }\n' },
      }),
    ),
  );
  await page.getByText('base', { exact: true }).click();
  await page.getByRole('button', { name: 'Delete profile', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /elete/u }).click();

  const card = page.locator('.queue-menu > summary');
  await expect(card).toHaveAccessibleName('1 change not saved');
  await card.click();
  const moves = page.getByRole('region', { name: 'Moves and deletes', exact: true });
  await expect(moves).toContainText('base.yaml changed on GitHub, so nothing was deleted.');
  await expect(moves.getByRole('button', { name: /^Try again/u })).toHaveCount(0);
  expect(await page.evaluate(elementsPastViewportEdges), 'elements past the edges').toEqual([]);
  await moves.getByRole('button', { name: /^Dismiss/u }).click();
  await expect(card).toHaveCount(0);
  await expect(page.locator('button.row[data-profile$="base.yaml"]')).toBeVisible();
});

test('signing out waits for a save that is under way', async ({ page }) => {
  await moveProfilesToGitHub(page);
  await openPage(page, 'Profiles');
  await importFile(page, 'service.yaml', 'repository: { has_wiki: true }\n');
  await page.evaluate(() => window.dispatchEvent(new Event('hold-config')));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.queue-menu')).toBeVisible();
  await page.locator('.account-menu > summary').click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  const blocked = page.getByText('Changes are being written to GitHub. Sign out once the save has finished.', {
    exact: true,
  });
  await expect(blocked).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('release-config')));
  await expect(blocked).toHaveCount(0);
});

test('a save confirmation clears the current height of the save bar', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('website', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Description', exact: true }).fill('Draft description');
  if (await page.locator('.bar-more > summary').isVisible()) {
    await page.locator('.bar-more > summary').click();
  }
  await page.getByRole('button', { name: 'Save as draft', exact: true }).click();
  await expect(page.getByText('website saved as a draft.', { exact: true })).toBeVisible();
  // The save goes back to the list, and the confirmation stays with the profile opened again.
  await expect(page.locator('button.row[data-profile$="website.yaml"]')).toBeFocused();
  await page.getByText('website', { exact: true }).click();
  await expect(page.locator('.bar-more[open]')).toHaveCount(0);
  await page.locator('.save-bar').scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const toast = document.querySelector('.toasts')?.getBoundingClientRect();
        const bar = document.querySelector('.save-bar')?.getBoundingClientRect();
        return toast !== undefined && bar !== undefined && toast.bottom <= bar.top;
      }),
    )
    .toBe(true);
});

test('a save bar above long YAML cannot push a confirmation above the viewport', async ({ page }) => {
  await page.goto('/profiles');
  await importFile(page, 'long-profile.yaml', 'repository: { has_wiki: true }\n' + '# A profile comment\n'.repeat(70));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('long-profile imported.', { exact: true })).toBeVisible();
  await page.getByText('long-profile', { exact: true }).click();
  await page.getByRole('button', { name: 'Show YAML', exact: true }).click();
  await page
    .locator('pre.code')
    .evaluate((element) => window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top - 160));
  await expect
    .poll(() =>
      page.locator('.toasts').evaluate((element) => {
        const box = element.getBoundingClientRect();
        return box.top >= 0 && box.bottom <= window.innerHeight;
      }),
    )
    .toBe(true);
});

test('a page link opens its page at the top, not at the profile or repository last open there', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('website', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'website', exact: true })).toBeVisible();
  await openPage(page, 'Profiles');
  await expect(page.getByRole('heading', { name: 'Profiles', exact: true })).toBeVisible();

  await page.getByText('website', { exact: true }).click();
  await openPage(page, 'Settings');
  await openPage(page, 'Profiles');
  await expect(page.getByRole('heading', { name: 'Profiles', exact: true })).toBeVisible();

  await page.goto('/?repository=lunch/api');
  await expect(page.getByRole('button', { name: 'Apply', exact: true })).toBeVisible();
  await openPage(page, 'Settings');
  await openPage(page, 'Repositories');
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('button', { name: 'Apply', exact: true })).toHaveCount(0);
});

test('leaving one-off edits asks first, and Stay keeps them', async ({ page }) => {
  await page.goto('/?repository=lunch/api');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.getByRole('textbox', { name: 'Description', exact: true }).fill('One-off description');
  await page.getByRole('link', { name: 'Back to repositories', exact: true }).click();
  const question = page.getByRole('dialog', { name: 'Discard your one-off edits?', exact: true });
  await expect(question.getByRole('button', { name: 'Stay', exact: true })).toBeFocused();
  await question.getByRole('button', { name: 'Stay', exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(page).toHaveURL('/apply');
  await expect(page.getByRole('textbox', { name: 'Description', exact: true })).toHaveValue('One-off description');

  await page.goBack();
  await expect(question).toBeVisible();
  await question.getByRole('button', { name: 'Leave', exact: true }).click();
  await expect(page).toHaveURL('/?repository=lunch/api');
  await expect(page.getByRole('button', { name: 'Apply', exact: true })).toBeVisible();
});

test('leaving a new profile that has a name asks first, and Leave discards it', async ({ page }) => {
  await page.goto('/profiles/new');
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('half-made');
  await openPage(page, 'Profiles');
  const question = page.getByRole('dialog', { name: 'Discard this new profile?', exact: true });
  await expect(question).toContainText('half-made');
  await question.getByRole('button', { name: 'Leave', exact: true }).click();
  await expect(page).toHaveURL('/profiles');
  await expect(page.getByText('half-made', { exact: true })).toHaveCount(0);
});

test('full ownership waits while a one-off edit is not valid', async ({ page }) => {
  await page.goto('/?repository=lunch/api');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  const labels = page.getByRole('checkbox', { name: /^Labels/u });
  const branch = page.getByRole('textbox', { name: 'Default branch', exact: true });
  await branch.fill('not a branch');
  await expect(labels).toBeDisabled();
  await branch.fill('main');
  await expect(labels).toBeEnabled();
});

test('full ownership is a choice only in an apply of profiles', async ({ page }) => {
  const ownership = page.getByRole('group', { name: 'Full section ownership', exact: true });
  await page.goto('/?repository=lunch/api');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('radiogroup', { name: 'Wiki', exact: true })).toBeVisible();
  await expect(ownership).toHaveCount(0);

  await page.goto('/?repository=lunch/api');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(ownership).toBeVisible();
});

test('settings changed once open on what the repository has, and only the changes are reviewed', async ({ page }) => {
  await page.goto('/?repository=lunch/api&existing-settings');
  await changeExistingSettings(page, 'Rulesets');
  const review = page.getByRole('button', { name: 'Review changes', exact: true });
  await expect(review).toBeDisabled();
  await page.getByRole('button', { name: /^Main/u }).click();
  const name = page.getByRole('textbox', { name: 'Name', exact: true });
  await expect(name).toHaveValue('Main');
  await name.fill('Main: Merge rules');
  await expect(page.getByText('On GitHub now: Main.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Back to rulesets', exact: true }).click();
  await page.getByRole('button', { name: 'Delete Releases', exact: true }).click();
  await review.click();

  await expect(page.getByText('Step 2 of 2: 2 changes.', { exact: false })).toBeVisible();
  const changes = page.locator('.compare-row');
  await expect(changes).toHaveCount(2);
  await expect(changes.first()).toContainText('Main: Merge rules');
  await expect(changes.last()).toContainText('Releases');
  await page.getByRole('button', { name: 'Edit Releases, ruleset deleted', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Put it back: Releases', exact: true })).toBeFocused();
});

test('a button that deletes something of a repository leaves the keyboard in its place', async ({ page }) => {
  await page.goto('/?repository=lunch/api&existing-settings');
  await changeExistingSettings(page, 'Rulesets');
  await page.getByRole('button', { name: 'Delete Releases', exact: true }).press('Enter');
  const putBack = page.getByRole('button', { name: 'Put it back: Releases', exact: true });
  await expect(putBack).toBeFocused();
  await putBack.press('Enter');
  await expect(page.getByRole('button', { name: 'Delete Releases', exact: true })).toBeFocused();

  await page.getByRole('tab', { name: /^Secrets/u }).click();
  await page.getByRole('button', { name: 'Delete: NPM_TOKEN', exact: true }).press('Enter');
  await expect(page.getByRole('button', { name: 'Put it back: NPM_TOKEN', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Put it back: NPM_TOKEN', exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Replace: NPM_TOKEN', exact: true }).click();
  await page.getByRole('button', { name: 'Keep as it is: NPM_TOKEN', exact: true }).press('Enter');
  await expect(page.getByRole('button', { name: 'Replace: NPM_TOKEN', exact: true })).toBeFocused();
});

test('the settings shown are one choice, moved by the arrow keys', async ({ page }) => {
  await page.goto('/?repository=lunch/api');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const shown = page.getByRole('radiogroup', { name: 'Show', exact: true });
  await expect(shown.getByRole('radio', { name: 'All', exact: true })).toBeChecked();
  await shown.getByRole('radio', { name: 'All', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(shown.getByRole('radio', { name: 'Changed', exact: true })).toBeChecked();
  await expect(shown.getByRole('radio', { name: 'All', exact: true })).not.toBeChecked();
});

test('Escape clears the search of a comparison', async ({ page }) => {
  await page.goto('/?repository=lunch/api');
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  const search = page.getByRole('searchbox', { name: 'Search this comparison', exact: true });
  await search.fill('nothing-matches-this');
  await expect(page.getByRole('heading', { name: 'No matching settings', exact: true })).toBeVisible();
  // Chromium clears a search box by itself on a real key press, which not every browser does.
  await search.dispatchEvent('keydown', { key: 'Escape' });
  await expect(search).toHaveValue('');
  await expect(page.getByRole('heading', { name: 'No matching settings', exact: true })).toHaveCount(0);
});

test('a review collapses at its headings, which still say what it holds, and stays so once a change is left out', async ({
  page,
}) => {
  await page.goto('/?repository=lunch/a_repository_name_with_no_hyphens_in_it_at_all');
  await page.getByRole('button', { name: 'Review apply', exact: true }).click();
  await page.getByRole('button', { name: 'Review changes', exact: true }).click();
  const repository = page.getByRole('region', { name: 'Repository', exact: true });
  const heading = repository.getByRole('heading').getByRole('button');
  await expect(heading).toHaveAttribute('aria-expanded', 'true');
  await repository.getByRole('button', { name: 'Leave out Wiki, repository.has_wiki', exact: true }).click();
  const leftOut = page.getByRole('region', { name: 'Left out of this apply', exact: true });
  await expect(leftOut.getByRole('button', { name: 'Put back repository.has_wiki', exact: true })).toBeVisible();

  await heading.focus();
  await page.keyboard.press('Enter');
  await expect(heading).toBeFocused();
  await expect(heading).toHaveAttribute('aria-expanded', 'false');
  await expect(heading).toHaveAccessibleName(/^Repository \d+ differences$/u);
  await expect(repository.getByRole('list')).toHaveCount(0);
  await leftOut.getByRole('button', { name: 'Put back repository.has_wiki', exact: true }).click();
  await expect(leftOut).toHaveCount(0);
  await expect(heading).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('button', { name: 'Apply', exact: true })).toBeEnabled();

  // What is reviewed again can differ, so none of it starts out of view.
  const more = page.locator('.save-bar summary', { hasText: 'More' });
  if (await more.isVisible()) {
    await more.click();
  }
  await page.getByRole('button', { name: 'Review again', exact: true }).click();
  await expect(heading).toHaveAttribute('aria-expanded', 'true');
});

test('a collapsed heading names removals, what needs access and what is not applied, and a comparison search opens it', async ({
  page,
}) => {
  await page.goto('/profiles');
  await page.getByRole('button', { name: 'Import', exact: true }).waitFor();
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent('write-profile-file', {
        detail: {
          path: 'removing.yaml',
          text: 'actions: { selected_actions: { github_owned_allowed: true } }\nlabels: [{ name: question, absent: true }]\n',
        },
      }),
    ),
  );
  await expect.poll(() => keptFilesUnder(page, '/profiles/browser/removing.yaml')).toBe(1);
  await page.goto('/?repository=lunch/infra');
  await page.getByRole('combobox', { name: /^Compare with/u }).selectOption({ label: 'removing' });
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  const heading = page.getByRole('region', { name: 'Labels', exact: true }).getByRole('heading').getByRole('button');
  await heading.click();
  await expect(heading).toHaveAttribute('aria-expanded', 'false');
  const search = page.getByRole('searchbox', { name: 'Search this comparison', exact: true });
  await search.fill('question');
  await expect(heading).toHaveAttribute('aria-expanded', 'true');
  await search.fill('');
  await expect(heading).toHaveAttribute('aria-expanded', 'false');

  await page.goto('/?repository=lunch/infra');
  await page.getByRole('combobox', { name: /^Compare with/u }).selectOption({ label: 'removing' });
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.getByRole('button', { name: 'Review changes', exact: true }).click();
  await page.getByRole('button', { name: 'Collapse all', exact: true }).click();
  await expect(heading).toHaveAccessibleName('Labels 1 difference 1 needs access 1 removal');
  await expect(
    page.getByRole('region', { name: 'Actions', exact: true }).getByRole('heading').getByRole('button'),
  ).toHaveAccessibleName('Actions 1 not applied');
});

test('a review search answers whether a setting is being changed, opens what it finds, and leaves Apply alone', async ({
  page,
}) => {
  await page.goto('/?repository=lunch/api');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.getByRole('button', { name: 'Review changes', exact: true }).click();
  const heading = page
    .getByRole('region', { name: 'Repository', exact: true })
    .getByRole('heading')
    .getByRole('button');
  await heading.click();
  await expect(heading).toHaveAttribute('aria-expanded', 'false');
  const search = page.getByRole('searchbox', { name: 'Search this review', exact: true });
  const answer = page.locator('.review-search').getByRole('status');

  await search.fill('has_wiki');
  await expect(answer).toContainText('1 difference matches “has_wiki”.');
  await expect(heading).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.compare-row')).toHaveCount(1);
  await expect(page.getByText('Step 2 of 2: 1 change. Nothing is written until you apply.')).toBeVisible();
  expect(await page.evaluate(elementsPastViewportEdges), 'the search fits').toEqual([]);

  await page.getByRole('button', { name: 'Leave out Wiki, repository.has_wiki', exact: true }).click();
  await expect(answer).toContainText('Nothing matching “has_wiki” is being changed. What matches: 1 left out.');
  await expect(page.getByRole('button', { name: 'Put back repository.has_wiki', exact: true })).toBeVisible();

  await search.fill('secret scanning');
  await expect(answer).toContainText('Nothing in this review matches “secret scanning”.');
  await expect(
    page.getByText('A search changes only what this page shows, not what is applied.', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Apply', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Clear search', exact: true }).click();
  await expect(search).toBeFocused();
  await expect(heading).toHaveAttribute('aria-expanded', 'false');

  // What is reviewed again can differ, so a search doesn't hide any of it.
  await search.fill('secret scanning');
  const more = page.locator('.save-bar summary', { hasText: 'More' });
  if (await more.isVisible()) {
    await more.click();
  }
  await page.getByRole('button', { name: 'Review again', exact: true }).click();
  await expect(search).toHaveValue('');
  await expect(heading).toHaveAttribute('aria-expanded', 'true');
});

test('a batch search shows the repositories it finds and says which it did not search', async ({ page }) => {
  await page.goto('/');
  for (const name of ['lunch/app', 'lunch/api']) {
    await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
  }
  const selected = page.getByRole('complementary', { name: 'Selected repositories' });
  await selected.getByRole('combobox', { name: 'Apply a profile to them' }).selectOption({ label: 'base' });
  await selected.getByRole('button', { name: 'Review apply' }).click();
  const search = page.getByRole('searchbox', { name: 'Search this review', exact: true });
  const answer = page.locator('.review-search').getByRole('status');

  await search.fill('wiki');
  await expect(answer).toContainText('2 differences match “wiki” in 2 repositories.');
  const all = page.getByRole('region', { name: 'All repositories', exact: true });
  await expect(all.getByRole('button', { name: /^Leave out .* everywhere$/u })).toHaveCount(1);
  await page.getByRole('checkbox', { name: 'Apply to lunch/app in this batch', exact: true }).uncheck();
  await expect(answer).toContainText('1 difference matches “wiki” in 1 repository.');
  await expect(
    page.getByText('1 repository is not searched: left out of this batch, or not compared.', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Apply to lunch/app in this batch', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Apply to 1 repository', exact: true })).toBeEnabled();
  expect(await page.evaluate(elementsPastViewportEdges), 'the batch search fits').toEqual([]);
});

test('every repository of a batch collapses and expands at once', async ({ page }) => {
  await page.goto('/');
  for (const name of ['lunch/app', 'lunch/api']) {
    await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
  }
  const selected = page.getByRole('complementary', { name: 'Selected repositories' });
  await selected.getByRole('combobox', { name: 'Apply a profile to them' }).selectOption({ label: 'base' });
  await selected.getByRole('button', { name: 'Review apply' }).click();
  const headings = page.locator('.section-title > button');
  await expect(headings).toHaveCount(3);

  await page.getByRole('button', { name: 'Collapse all', exact: true }).click();
  await expect(page.locator('.section-title > [aria-expanded="false"]')).toHaveCount(3);
  await expect(page.getByRole('checkbox', { name: 'Apply to lunch/app in this batch', exact: true })).toBeVisible();
  await expect(page.locator('.compare-row')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Apply to 2 repositories', exact: true })).toBeEnabled();
  expect(await page.evaluate(elementsPastViewportEdges), 'the collapsed batch fits').toEqual([]);

  await page.getByRole('button', { name: 'Expand all', exact: true }).click();
  await expect(page.locator('.section-title > [aria-expanded="true"]')).toHaveCount(3);
});

test('a link to an invalid setting, and Go to it, take the keyboard there and mark it', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('configuration', { exact: true }).click();
  const wiki = page.getByRole('radiogroup', { name: 'Wiki', exact: true });
  const wikiSetting = page.locator('.setting').filter({ has: wiki });
  await page.getByRole('tab', { name: /^Labels/u }).click();

  await page.getByRole('button', { name: 'Wiki in Repository', exact: true }).click();
  await expect(page.getByRole('tab', { name: /^Repository/u })).toHaveAttribute('aria-selected', 'true');
  // Its value is no choice, so the first takes the keyboard.
  await expect(wiki.getByRole('radio', { name: 'On', exact: true })).toBeFocused();
  await expect(wikiSetting).toHaveClass(/\blanded\b/u);
  await expect(wikiSetting).not.toHaveClass(/\blanded\b/u, { timeout: 5000 });

  await page.getByRole('tab', { name: /^Labels/u }).click();
  await page.getByRole('button', { name: /things to fix/u }).click();
  await page.getByRole('button', { name: 'Go to it', exact: true }).first().click();
  await expect(wiki.getByRole('radio', { name: 'On', exact: true })).toBeFocused();
  await expect(wikiSetting).toHaveClass(/\blanded\b/u);
});

test('the list of things to fix stays closed for a later problem once it was emptied', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('website', { exact: true }).click();
  await page.getByRole('tab', { name: 'Repository', exact: true }).click();
  const branch = page.getByRole('textbox', { name: 'Default branch', exact: true });
  await branch.fill('main dev');
  await page.getByRole('button', { name: '1 thing to fix', exact: true }).click();
  const list = page.getByRole('region', { name: '1 thing to fix before you save', exact: true });
  await list.getByRole('button', { name: 'Reset Default branch', exact: true }).click();
  await expect(list).toHaveCount(0);

  await branch.fill('main dev');

  await expect(page.getByRole('button', { name: '1 thing to fix', exact: true })).toBeVisible();
  await expect(list).toHaveCount(0);
});

test('without motion, a marked setting holds still and then lets go', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/profiles');
  await page.getByText('configuration', { exact: true }).click();
  await page.getByRole('button', { name: 'Wiki in Repository', exact: true }).click();
  const wikiSetting = page
    .locator('.setting')
    .filter({ has: page.getByRole('radiogroup', { name: 'Wiki', exact: true }) });
  await expect(wikiSetting).toHaveCSS('animation-name', 'landed-still');
  await expect(wikiSetting).not.toHaveClass(/\blanded\b/u, { timeout: 5000 });
});

test("a skipped setting's Edit goes back to the edits at that setting", async ({ page }) => {
  // The repository allows all actions, so a profile's choice of which are allowed is skipped.
  await page.goto('/profiles');
  await page.getByText('base', { exact: true }).click();
  await page
    .getByRole('tab', { name: /^Actions/u })
    .first()
    .click();
  await chooseOption(page, 'Actions by GitHub', 'On');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await leaveSavedChangeUnapplied(page);
  await expect(page.getByText('base saved.', { exact: true })).toBeVisible();
  await openPage(page, 'Repositories');
  await page.getByRole('button', { name: /^Review apply/u }).click();
  await page.getByRole('button', { name: 'Edit Actions by GitHub', exact: true }).click();
  await expect(page.getByRole('tab', { name: /^Actions/u }).first()).toHaveAttribute('aria-selected', 'true');
  const github = page.getByRole('radiogroup', { name: 'Actions by GitHub', exact: true });
  await expect(github.getByRole('radio', { name: 'On', exact: true })).toBeFocused();
  const githubSetting = page.locator('.setting').filter({ has: github });
  await expect(githubSetting).toHaveClass(/\blanded\b/u);
  await expect(githubSetting).not.toHaveClass(/\blanded\b/u, { timeout: 5000 });

  // Another change that reads the edits again opens them as usual, not at the note's setting.
  const labels = page.getByRole('checkbox', { name: /^Labels/u });
  await labels.check();
  await expect(labels).toBeChecked();
  await expect(page.getByRole('tab', { name: /^Repository/u })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.landed')).toHaveCount(0);
});

test('two saves of the same profile replace the live announcement', async ({ page }) => {
  await page.clock.install();
  await page.goto('/profiles');
  await page.getByText('website', { exact: true }).click();
  const description = page.getByRole('textbox', { name: 'Description', exact: true });
  await description.fill('First description');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await leaveSavedChangeUnapplied(page);
  const message = page.locator('.toasts [role="status"]');
  await expect(message).toHaveText('website saved.Available in this tab.');
  const first = await page.locator('.toast-copy').elementHandle();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  await page.getByText('website', { exact: true }).click();
  await description.fill('Second description');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => first.evaluate((element) => element.isConnected)).toBe(false);
  await expect(message).toHaveText('website saved.Available in this tab.');
});

test('Sign out lines up with the rest of the account menu', async ({ page }) => {
  await page.goto('/');
  await page.locator('.account-menu > summary').click();
  const startOfText = (item: Locator): Promise<number> =>
    item.evaluate((element) => {
      const text = document.createRange();
      text.selectNodeContents(element.querySelector('.pending-label > span') ?? element);
      return Math.round(text.getBoundingClientRect().left);
    });
  const signOut = page.getByRole('button', { name: 'Sign out', exact: true });
  await expect(signOut).toBeVisible();
  expect(await startOfText(signOut)).toBe(
    await startOfText(page.locator('.account-menu').getByRole('link', { name: 'Add repositories', exact: true })),
  );
});

test('clearing a repository search keeps active filters and restores keyboard focus', async ({ page }) => {
  await page.goto('/');
  await page.locator('summary', { hasText: 'Filter' }).click();
  await page.getByRole('radio', { name: 'Private', exact: true }).check();
  await page.locator('summary', { hasText: 'Filter' }).click();
  const search = page.getByRole('searchbox', { name: 'Find a repository', exact: true });
  await search.fill('nothing-matches-this');
  await page.getByRole('button', { name: 'Clear search', exact: true }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Remove the private filter', exact: true })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Select lunch/app', exact: true })).toBeVisible();
});

test('a profile search with no matches offers a focused reset', async ({ page }) => {
  await page.goto('/profiles');
  const search = page.getByRole('searchbox', { name: 'Find a profile', exact: true });
  await search.fill('nothing-matches-this');
  await page.getByRole('button', { name: 'Clear search', exact: true }).click();
  await expect(search).toBeFocused();
  await expect(page.getByRole('button', { name: /base For any owner/u })).toBeVisible();
});

test('an initial profile read shows loading and cannot report that the list is empty', async ({ page }) => {
  await keepProfilesOnGitHub(page);
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (document.querySelector('.empty') !== null) {
        document.documentElement.setAttribute('data-empty-seen', 'true');
      }
    });
    observer.observe(document, { childList: true, subtree: true });
    window.addEventListener('release-github', () => observer.disconnect(), { once: true });
  });
  await page.goto('/profiles?hold-github');
  await expect(page.getByRole('heading', { name: 'Profiles', exact: true })).toBeVisible();
  await expect(page.getByText('Reading your profiles…', { exact: true })).toBeVisible();
  await expect(page.locator('.skeleton-list')).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-empty-seen', 'true');
  await page.evaluate(() => window.dispatchEvent(new Event('release-github')));
  await expect(page.locator('.skeleton-list')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'No profiles yet', exact: true })).toBeVisible();
});

test('an initial read of a library shows loading rather than nothing', async ({ page }) => {
  await keepProfilesOnGitHub(page);
  await page.goto('/rulesets?hold-github');
  await expect(page.getByText('Reading your rulesets…', { exact: true })).toBeVisible();
  await expect(page.locator('.skeleton-list')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('release-github')));
  await expect(page.locator('.skeleton-list')).toHaveCount(0);
  await expect(page.getByText(/^No rulesets yet\./u)).toBeVisible();
});

test('a loading line stays the same for the whole load, and a screen reader hears its plain status', async ({
  page,
}) => {
  await page.addInitScript(() => {
    let draws = 0;
    Math.random = () => (draws++ * 0.2) % 1;
  });
  await page.goto('/?hold-github');
  const status = page.getByRole('status').filter({ hasText: loadingTexts.repositories.spokenStatus });
  const line = status.locator('span[aria-hidden]:not(.loading-spinner)');
  await expect(line).toBeVisible();
  const shown = await line.innerText();
  expect(loadingTexts.repositories.lines).toContain(shown);
  await expect(status).toMatchAriaSnapshot(`- status: ${loadingTexts.repositories.spokenStatus}`);

  // The page draws itself again on either side of the phone breakpoint.
  for (const viewport of [
    { width: 1000, height: 700 },
    { width: 320, height: 568 },
  ]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => new Promise((redrawn) => requestAnimationFrame(() => requestAnimationFrame(redrawn))));
    await expect(line).toHaveText(shown);
  }
  expect(await page.evaluate(elementsPastViewportEdges), 'elements past the edges').toEqual([]);
});

test('working out the differences before an apply shows one of its loading lines', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('checkbox', { name: 'Select lunch/api', exact: true }).check();
  await page.evaluate(() => window.dispatchEvent(new Event('hold-github')));
  await page.getByRole('button', { name: 'Review apply', exact: true }).click();
  const status = page.getByRole('status').filter({ hasText: loadingTexts.batchReview.spokenStatus });
  const line = status.locator('span[aria-hidden]:not(.loading-spinner)');
  await expect(line).toBeVisible();
  expect(loadingTexts.batchReview.lines).toContain(await line.innerText());
  await page.evaluate(() => window.dispatchEvent(new Event('release-github')));
  await expect(page.getByRole('button', { name: 'Apply to 1 repository', exact: true })).toBeVisible();
  await expect(line).toHaveCount(0);
});

test('retrying a failed first sync keeps an empty cache in the loading state', async ({ page }) => {
  await keepProfilesOnGitHub(page);
  await page.goto('/profiles?fail-first-sync');
  await expect(page.getByRole('alert').filter({ hasText: 'Config unavailable' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('hold-config')));
  await page.getByRole('button', { name: 'Sync', exact: true }).click();
  await expect(page.getByText('Reading your profiles…', { exact: true })).toBeVisible();
  await expect(page.locator('.empty')).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('release-config')));
  await expect(page.locator('.empty')).toBeVisible();
});

test("the header's refresh keeps its name, size, and focus while it works and counts down", async ({ page }) => {
  await page.goto('/');
  const refresh = page.getByRole('button', { name: 'Refresh', exact: true });
  await page.getByRole('checkbox', { name: 'Select lunch/app', exact: true }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  await expect(refresh).toBeEnabled();
  const before = await refresh.boundingBox();
  await page.evaluate(() => window.dispatchEvent(new Event('hold-github')));
  await refresh.focus();
  await refresh.press('Enter');
  await expect(refresh).toHaveAttribute('aria-busy', 'true');
  await expect(refresh).toHaveAccessibleName('Refresh');
  await expect(refresh.locator('.sync-icon')).toHaveCSS('animation-name', 'pending-turn');
  await expect(refresh).toBeFocused();
  expect(await refresh.boundingBox()).toEqual(before);
  await refresh.press('Enter');
  await page.evaluate(() => window.dispatchEvent(new Event('release-github')));
  await expect(refresh).not.toHaveAttribute('aria-busy', 'true');
  await expect(refresh.getByText(/^\d+s$/u)).toBeVisible();
  await expect(refresh).toBeDisabled();
  await expect(refresh).toHaveAccessibleName('Refresh');
  await expect(refresh).toHaveAccessibleDescription('This waits 15 seconds between reads.');
  await expect(refresh).toBeFocused();
  expect(await refresh.boundingBox()).toEqual(before);
});

test('a failed sync shows in Settings while its repository form is open', async ({ page }) => {
  await keepProfilesOnGitHub(page);
  await page.goto('/settings');
  await expect(page.getByRole('button', { name: 'Sync', exact: true })).toBeEnabled();
  // The check of the default settings reads the same repository, so it ends first or it would take the failure.
  await expect(page.getByText(/^\d+ changes to review\./u)).toBeVisible();
  await page.getByRole('button', { name: 'Change repository…', exact: true }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('fail-next-sync')));
  await page.getByRole('button', { name: 'Sync', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Config unavailable' })).toHaveCount(1);
});

test('the form for keeping profiles on GitHub opens without the problem of an earlier try', async ({ page }) => {
  await page.goto('/settings');
  const open = page.getByRole('button', { name: 'Use a GitHub repository…', exact: true });
  await open.click();
  await page.getByRole('combobox', { name: /^Repository Any repository/u }).fill('no-owner');
  await page.getByRole('button', { name: 'Use this repository', exact: true }).click();
  const problem = page.getByText(/Name the repository as owner\/name/u);
  await expect(problem).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();

  await open.click();
  await expect(page.getByRole('button', { name: 'Use this repository', exact: true })).toBeVisible();
  await expect(problem).toHaveCount(0);
});

test('a repository created in Settings takes the profiles, private unless Public is picked', async ({ page }) => {
  await page.goto('/settings');
  await openFormToCreateRepository(page);
  await expect(page.getByRole('radio', { name: /^Private/u })).toBeChecked();
  await expect(page.getByText('It will be trae/repotted-config.', { exact: true })).toBeVisible();
  await page.getByRole('radio', { name: /^Public/u }).check();

  await page.getByRole('button', { name: 'Create public repository', exact: true }).click();

  await expect(page.getByRole('status').filter({ hasText: 'Config repository created.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change repository…', exact: true })).toBeVisible();
  await expect(
    page.getByRole('region', { name: "Apply Repotted's default settings to trae/repotted-config?" }),
  ).toBeVisible();
});

test('a repository that is created and not connected stays on offer until it is connected', async ({ page }) => {
  await page.goto('/settings');
  await page.evaluate(() => window.dispatchEvent(new Event('refuse-config')));
  await openFormToCreateRepository(page);
  await page.getByRole('button', { name: 'Create private repository', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Config unavailable' })).toHaveCount(1);
  await openPage(page, 'Profiles');
  await openPage(page, 'Settings');
  await expect(page.getByText('trae/repotted-config is created and private.', { exact: true })).toBeVisible();

  await page.evaluate(() => window.dispatchEvent(new Event('accept-config')));
  await page.getByRole('button', { name: 'Try again', exact: true }).click();

  await expect(page.getByRole('button', { name: 'Change repository…', exact: true })).toBeVisible();
});

test('a repository being created keeps its form through a look at another page, and holds signing out', async ({
  page,
}) => {
  await page.goto('/settings');
  await openFormToCreateRepository(page);
  await expect(page.getByRole('heading', { name: 'Create a repository for your profiles' })).toBeFocused();
  await page.getByRole('textbox', { name: /^Name/u }).fill('dotfiles');
  await page.getByRole('radio', { name: /^Public/u }).check();
  await page.evaluate(() => window.dispatchEvent(new Event('hold-github')));
  await page.getByRole('button', { name: 'Create public repository', exact: true }).click();
  await openPage(page, 'Profiles');
  await openPage(page, 'Settings');

  await expect(page.getByRole('textbox', { name: /^Name/u })).toHaveValue('dotfiles');
  await expect(page.getByRole('radio', { name: /^Public/u })).toBeChecked();
  await page.locator('.settings').getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByText(/^Changes are being written to GitHub\. Sign out once/u).first()).toBeVisible();

  await openPage(page, 'Profiles');
  await page.evaluate(() => window.dispatchEvent(new Event('release-github')));
  await openPage(page, 'Settings');
  const taken = page.getByText(/^You already have a repository named trae\/dotfiles/u);
  await expect(taken).toBeVisible();

  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await openFormToCreateRepository(page);
  await expect(page.getByRole('textbox', { name: /^Name/u })).toHaveValue('repotted-config');
  await expect(taken).toHaveCount(0);
});

test('a taken name leads to the form for the repository that has it, which says when it is public', async ({
  page,
}) => {
  await page.goto('/settings');
  await openFormToCreateRepository(page);
  await page.getByRole('textbox', { name: /^Name/u }).fill('claude-plugins');
  await page.getByRole('button', { name: 'Create private repository', exact: true }).click();
  await page.getByRole('button', { name: 'Use that repository…', exact: true }).click();

  const repository = page.getByRole('combobox', { name: /^Repository Any repository/u });
  await expect(repository).toHaveValue('trae/claude-plugins');
  await expect(page.getByRole('checkbox', { name: /^Add the .* from this browser/u })).toBeChecked();
  const isPublic = page.getByText(/^This repository is public/u);
  await expect(isPublic).toBeVisible();
  await repository.fill('trae/dotfiles');
  await expect(isPublic).toHaveCount(0);
});

test('the pickers to compare with and apply a profile name it without its extension, in any case', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByRole('button', { name: 'Import', exact: true }).waitFor();
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent('write-profile-file', {
        detail: { path: 'Shouted.YAML', text: 'repository: { has_wiki: false }\n' },
      }),
    ),
  );
  await expect.poll(() => keptFilesUnder(page, '/profiles/browser/Shouted.YAML')).toBe(1);
  await page.goto('/?repository=lunch/api');
  const options = page.getByRole('option').filter({ hasText: 'Shouted' });
  await expect(options.first()).toBeAttached();
  for (const name of await options.allTextContents()) {
    expect(name).toBe('Shouted');
  }
});

test('the header fits long queue and account names at every width between a phone and a desktop', async ({ page }) => {
  await page.goto('/?queued-applies');
  await expect(page.locator('.queue-menu')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [381, 481, 519, 541, 761, 1200, 1201, 1230, 1341]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page.locator('.shell-bar > nav')).toHaveCount(width > 1200 ? 1 : 0);
    const overflow = await page.evaluate(() => {
      if (innerWidth > 480) {
        document.querySelector('.queue-summary-text')!.textContent = 'Continue with 12 changes';
      }
      const account = document.querySelector('.account-menu > summary > span');
      if (account !== null) {
        account.textContent = 'TheLunchTrae';
      }
      const bar = document.querySelector('.shell-bar')!;
      return bar.scrollWidth - bar.clientWidth;
    });
    expect(overflow, `pixels past the header at ${width}px`).toBeLessThanOrEqual(0);
    const actionsPolicies = page.locator('.shell-bar > nav').getByText('Actions policies', { exact: true });
    if (width > 1200) {
      const lines = await actionsPolicies.evaluate((link) => {
        const text = document.createRange();
        text.selectNodeContents(link);
        return text.getClientRects().length;
      });
      expect(lines, `lines of a page's name at ${width}px`).toBe(1);
    }
  }
});

for (const width of [390, 1280]) {
  test(`Settings is only in the account menu, which marks it while it is open, at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    const settings = page.locator('header').getByRole('link', { name: 'Settings', exact: true });
    await expect(page.locator('.account-menu > summary')).toBeVisible();
    await expect(settings).toHaveCount(0);
    await openPage(page, 'Settings');
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    await page.locator('.account-menu > summary').click();
    await expect(settings).toHaveCount(1);
    await expect(settings).toHaveAttribute('aria-current', 'page');
  });
}

test("the header's sync brings in a reusable ruleset pushed from elsewhere", async ({ page }) => {
  await keepProfilesOnGitHub(page);
  await page.goto('/rulesets');
  const sync = page.getByRole('button', { name: 'Sync', exact: true });
  await expect(sync).toBeEnabled();
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent('push-config-file', {
        detail: {
          path: 'definitions/ruleset/Release.yaml',
          text: 'kind: ruleset\nrulesets: [{ name: Release, enforcement: active }]\n',
        },
      }),
    ),
  );
  await sync.click();
  await expect(page.getByRole('link', { name: /^Release No type Used by 0 profiles/u })).toBeVisible();
  await expect(page.locator('.toasts [role="status"]')).toHaveText(
    'Profiles and repositories refreshed.Synced with trae/repotted-config.',
  );
});

test("the header's sync says once why it failed, on a page that doesn't say it itself", async ({ page }) => {
  await keepProfilesOnGitHub(page);
  await page.goto('/');
  const sync = page.getByRole('button', { name: 'Sync', exact: true });
  await page.getByRole('checkbox', { name: 'Select lunch/app', exact: true }).waitFor();
  await expect(sync).toBeEnabled();
  await page.evaluate(() => window.dispatchEvent(new Event('fail-next-sync')));
  await sync.click();
  const problem = page.getByRole('alert').filter({ hasText: 'Config unavailable' });
  await expect(problem).toHaveCount(1);
  await expect(problem).toBeVisible();
  await expect(page.locator('.toast-copy')).toHaveCount(0);
  await openPage(page, 'Profiles');
  await expect(page.getByRole('heading', { name: 'Profiles', exact: true })).toBeVisible();
  await expect(problem).toHaveCount(1);
  await openPage(page, 'Repositories');
  await expect(page.getByRole('heading', { name: 'Repositories', exact: true })).toBeVisible();
  await expect(problem).toHaveCount(0);
});

test('a saved profile gives way to the list while GitHub still answers', async ({ page }) => {
  await moveProfilesToGitHub(page);
  await openPage(page, 'Profiles');
  await page.getByText('website', { exact: true }).click();
  await page.getByRole('textbox', { name: /^Default branch/u }).fill('develop');
  await page.evaluate(() => window.dispatchEvent(new Event('hold-config')));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('button.row[data-profile$="website.yaml"]')).toBeFocused();
  await expect(page.locator('.toasts [role="status"]')).toHaveText(
    'website saved.Saving to trae/repotted-config in the background.',
  );
  await expect(page.locator('.queue-menu > summary')).toHaveAccessibleName('Saving 1 change');
  await page.evaluate(() => window.dispatchEvent(new Event('release-config')));
  await expect(page.locator('.queue-menu')).toHaveCount(0);
});

test('a secret entered again is masked, is asked about before it is left, and is set by the apply', async ({
  page,
}) => {
  await page.goto('/?secrets-to-enter');
  await expect(page.locator('.queue-menu > summary')).toHaveAccessibleName('1 secret not finished');
  await enterSecretAgain(page);
  const field = page.getByRole('textbox', { name: longestSecret, exact: true });
  const masking = (): Promise<string> =>
    field.evaluate((element) => getComputedStyle(element).getPropertyValue('-webkit-text-security'));
  expect(await masking()).toBe('disc');
  await page.getByRole('button', { name: /^Show the value for/u }).click();
  expect(await masking()).toBe('none');
  await page.getByRole('button', { name: /^Repository secrets/u }).click();
  await page.getByRole('button', { name: 'Change NPM_TOKEN', exact: true }).press('Enter');
  await expect(page.getByRole('textbox', { name: 'NPM_TOKEN', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Keep it as it is: NPM_TOKEN', exact: true }).press('Enter');
  await expect(page.getByRole('button', { name: 'Change NPM_TOKEN', exact: true })).toBeFocused();

  await page.getByRole('link', { name: 'Back to repositories', exact: true }).click();
  const question = page.getByRole('dialog', { name: 'Discard the secret values you entered?', exact: true });
  await question.getByRole('button', { name: 'Stay', exact: true }).click();
  const more = page.locator('.save-bar summary', { hasText: 'More' });
  if (await more.isVisible()) {
    await more.click();
  }
  await page.getByRole('button', { name: 'Review again', exact: true }).click();
  await expect(field).toHaveValue('a made-up value\nof two lines');

  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'Apply to lunch/infra?', exact: true });
  await expect(confirmation).toContainText(`sets ${longestSecret}`);
  expect(await page.evaluate(elementsPastViewportEdges), 'elements past the edges').toEqual([]);
  await confirmation.getByRole('button', { name: 'Apply now', exact: true }).click();
  await expect(page.locator('.toasts')).toContainText('Applied to 1 repository.');
  await expect(page.locator('.queue-menu')).toHaveCount(0);
  await expect.poll(() => keptFilesUnder(page, '/queue/')).toBe(0);
});

test('filler turns the field off, is told apart in the question, and is set by the apply', async ({ page }) => {
  await page.goto('/?secrets-to-enter');
  await page.locator('.queue-menu > summary').click();
  await page.getByRole('button', { name: 'Enter value: lunch/infra', exact: true }).click();
  const filler = page.getByRole('checkbox', { name: `Use a filler value for now: ${longestSecret}`, exact: true });
  await filler.press('Space');
  await expect(filler).toBeFocused();
  await expect(page.getByRole('textbox', { name: longestSecret, exact: true })).toBeDisabled();

  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'Apply to lunch/infra?', exact: true });
  await expect(confirmation).toContainText(`${longestSecret} gets a filler value.`);
  expect(await page.evaluate(elementsPastViewportEdges), 'elements past the edges').toEqual([]);
  await confirmation.getByRole('button', { name: 'Apply now', exact: true }).click();
  await expect(page.locator('.toasts')).toContainText('Applied to 1 repository.');
  await expect.poll(() => keptFilesUnder(page, '/queue/')).toBe(0);
});

test('one value for several repositories is masked, can be separated, and is set by the apply in those selected', async ({
  page,
}) => {
  await page.goto('/?secrets-to-enter');
  await reviewSecretsOfSeveral(page);
  const field = page.getByRole('textbox', { name: longestSecret, exact: true });
  await field.fill('a made-up value\nof two lines');
  expect(await field.evaluate((element) => getComputedStyle(element).getPropertyValue('-webkit-text-security'))).toBe(
    'disc',
  );

  const ownField = page.getByRole('textbox', { name: `${longestSecret} in ${longestRepository}`, exact: true });
  await page.getByRole('button', { name: `Separate values: ${longestSecret}`, exact: true }).press('Enter');
  await expect(ownField).toBeFocused();
  await expect(ownField).toHaveValue('');
  await page.getByRole('button', { name: `One value for all: ${longestSecret}`, exact: true }).press('Enter');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('a made-up value\nof two lines');
  await page.getByRole('checkbox', { name: `${longestSecret} in lunch/api, missing`, exact: true }).uncheck();
  await expect(page.getByText('3 repositories to write to, with 2 secrets to set.')).toBeVisible();

  await page.getByRole('link', { name: 'Back to repositories', exact: true }).click();
  const question = page.getByRole('dialog', { name: 'Discard the secret values you entered?', exact: true });
  await expect(question).toContainText('What you entered for 2 repositories');
  await question.getByRole('button', { name: 'Stay', exact: true }).click();

  await page.getByRole('button', { name: 'Apply to 3 repositories', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'Apply to 3 repositories?', exact: true });
  await expect(confirmation).toContainText('sets 2 secrets');
  expect(await page.evaluate(elementsPastViewportEdges), 'elements past the edges').toEqual([]);
  await confirmation.getByRole('button', { name: 'Apply now', exact: true }).click();
  await expect(page.locator('.toasts')).toContainText('Applied to 3 repositories.');
  // What stays is the secret that an earlier visit left unset.
  await expect.poll(() => keptFilesUnder(page, '/queue/')).toBe(1);
});

test('a batch keeps its reviewed action width while applying', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('checkbox', { name: 'Select lunch/api', exact: true }).check();
  await page.getByRole('button', { name: 'Review apply', exact: true }).click();
  const apply = page.getByRole('button', { name: 'Apply to 1 repository', exact: true });
  await expect(apply).toBeVisible();
  const before = await apply.boundingBox();
  await apply.click();
  await page.evaluate(() => window.dispatchEvent(new Event('hold-github')));
  await page.getByRole('button', { name: 'Apply now', exact: true }).click();
  await expect(apply).toHaveAttribute('aria-busy', 'true');
  await expect(apply).toHaveAccessibleName('Apply to 1 repository');
  await expect(apply.locator('.pending-spinner')).toBeVisible();
  await expect(apply).toBeFocused();
  expect((await apply.boundingBox())?.width).toBe(before?.width);
  // The page that waits says how far the apply is, so the header's card stays away.
  await expect(page.locator('.queue-menu')).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('release-github')));
  await expect(page.getByText('Applied to 1 repository.', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Repositories', exact: true })).toBeVisible();
});

test('a queued apply shows in the header away from its page and carries on after a reload', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('checkbox', { name: 'Select lunch/api', exact: true }).check();
  await page.getByRole('button', { name: 'Review apply', exact: true }).click();
  await page.getByRole('button', { name: 'Apply to 1 repository', exact: true }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('hold-github')));
  await page.getByRole('button', { name: 'Apply now', exact: true }).click();
  const card = page.locator('.queue-menu > summary');
  await expect(page.getByText('Writing to GitHub: 0 of 1 done…', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Repotted', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Select lunch/api', exact: true })).toBeVisible();
  await expect(card).toContainText('1 of 1');
  // The browser has the entry once IndexedDB does, which is what a reload finds.
  await expect.poll(() => keptFilesUnder(page, '/queue/')).toBe(1);

  await page.reload();

  await expect(page.getByText('Applied to 1 repository.', { exact: true })).toBeVisible();
  await expect(card).toHaveCount(0);
});

test('the page, its button, and the header count the same repositories, without those already in line', async ({
  page,
}) => {
  const reviewBaseFor = async (...names: readonly string[]): Promise<void> => {
    for (const name of names) {
      await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
    }
    await page.getByRole('combobox', { name: 'Apply a profile to them' }).selectOption({ label: 'base' });
    await page.getByRole('button', { name: 'Review apply', exact: true }).click();
  };
  await page.goto('/');
  await reviewBaseFor('lunch/api');
  await page.getByRole('button', { name: 'Apply to 1 repository', exact: true }).click();
  await page.getByRole('button', { name: 'Apply now', exact: true }).click();
  await expect(page.getByText('Applied to 1 repository.', { exact: true })).toBeVisible();

  await reviewBaseFor('lunch/api', 'lunch/docs', 'lunch/infra');
  await page.getByRole('button', { name: 'Apply to 2 repositories', exact: true }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('hold-github')));
  await page.getByRole('button', { name: 'Apply now', exact: true }).click();
  await expect(page.getByText('Writing to GitHub: 0 of 2 done…', { exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'Repotted', exact: true }).click();
  const card = page.locator('.queue-menu > summary');
  await expect(card).toContainText('1 of 2');
  await card.click();
  await expect(page.locator('.queue-row').filter({ hasText: 'lunch/api' })).toContainText('Nothing to write');
  expect(await page.evaluate(elementsPastViewportEdges), 'the card fits').toEqual([]);

  await page.evaluate(() => window.dispatchEvent(new Event('release-github')));
  await expect(page.getByText('Applied to 2 repositories.', { exact: true })).toBeVisible();
});

test('closing the tab asks first while an apply is queued that the browser cannot keep', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'locks', { value: undefined });
  });
  await page.goto('/');
  await page.getByRole('checkbox', { name: 'Select lunch/api', exact: true }).check();
  await page.getByRole('button', { name: 'Review apply', exact: true }).click();
  await page.getByRole('button', { name: 'Apply to 1 repository', exact: true }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('hold-github')));
  await page.getByRole('button', { name: 'Apply now', exact: true }).click();
  await expect(page.getByText('Writing to GitHub: 0 of 1 done…', { exact: true })).toBeVisible();

  const asked = page.waitForEvent('dialog');
  await page.close({ runBeforeUnload: true });
  const question = await asked;
  expect(question.type()).toBe('beforeunload');
  await question.dismiss();
});

async function expectToFit(page: Page, screen: Screen): Promise<void> {
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  await page.goto(screen.path);
  await screen.reachFromPath?.(page);
  await expect(screen.visibleOnceDrawn(page)).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  const width = await page.evaluate(() => document.documentElement.clientWidth);
  expect(await page.evaluate(elementsPastViewportEdges), 'elements past the edges').toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth), 'page width').toBeLessThanOrEqual(width);
  expect(await page.evaluate(buttonGroupsWithEmptySpace), 'button groups with empty space').toEqual([]);
  expect(errors, 'page errors').toEqual([]);
}

for (const [name, screen] of Object.entries(screens)) {
  test(`${name} fits the screen`, async ({ page }) => {
    await expectToFit(page, screen);
  });
}

test('what only organizations have shows for the repositories of one alone, in an apply and in own settings', async ({
  page,
}) => {
  const forking = page.getByRole('radiogroup', { name: 'Allow forking', exact: true });
  const evaluate = page.getByRole('radio', { name: 'Evaluate', exact: true });
  const pushes = page.getByRole('radio', { name: 'Pushes', exact: true });
  const ofOrganizations = page.getByText(/\borganizations?\b/iu);

  await page.goto('/?repository=trae/dotfiles');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('radiogroup', { name: 'Wiki', exact: true })).toBeVisible();
  await expect(forking).toHaveCount(0);
  await expect(ofOrganizations).toHaveCount(0);
  await page.getByRole('tab', { name: /^Security/u }).click();
  await expect(page.getByRole('region', { name: 'Secret scanning', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Code quality', exact: true })).toHaveCount(0);
  await expect(ofOrganizations).toHaveCount(0);
  await page.getByRole('tab', { name: /^Rulesets/u }).click();
  await page.getByRole('button', { name: 'New ruleset', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Branches', exact: true })).toBeVisible();
  await expect(pushes).toHaveCount(0);
  await expect(evaluate).toHaveCount(0);
  await page.getByRole('button', { name: 'Set the bypass list', exact: true }).click();
  await page.getByText('Add bypass', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Deploy keys', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Team by ID…', exact: true })).toHaveCount(0);
  await expect(ofOrganizations).toHaveCount(0);

  await page.goto('/own-settings?repository=trae/dotfiles&tab=repository');
  await expect(page.getByRole('radiogroup', { name: 'Wiki', exact: true })).toBeVisible();
  await expect(forking).toHaveCount(0);

  await page.goto('/?repository=lunch/api');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(forking).toBeVisible();
  await page.getByRole('tab', { name: /^Rulesets/u }).click();
  await page.getByRole('button', { name: 'New ruleset', exact: true }).click();
  await expect(pushes).toBeVisible();
  await expect(evaluate).toBeVisible();
});

test("a repository's own settings go over its profiles from its panel to its review", async ({ page }) => {
  await page.goto('/?repository=lunch/a_repository_name_with_no_hyphens_in_it_at_all');
  await page.getByRole('button', { name: /^Add own settings to/u }).click();
  await expect(page.getByText(/over base, teams\/website\./u)).toBeVisible();
  await page.getByRole('tab', { name: 'Repository', exact: true }).click();
  await expect(page.getByText('From base.yaml.', { exact: true }).first()).toBeVisible();
  await chooseOption(page, 'Wiki', 'On');
  await chooseOption(page, 'Issues', 'Off');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  const layers = page.locator('.panel-profiles .layers');
  await expect(layers.getByRole('listitem').last()).toContainText('Own settings');
  await page.getByRole('button', { name: 'Review apply', exact: true }).click();
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toHaveText('Apply to a_repository_name_with_no_hyphens_in_it_at_all');
  await expect(title).toHaveAccessibleName('Apply to lunch/a_repository_name_with_no_hyphens_in_it_at_all');
  const applied = page.getByRole('list', { name: 'Profiles, in the order they apply', exact: true });
  await expect(applied).toHaveCount(0);
  await page.locator('summary', { hasText: '2 profiles and own settings' }).press('Enter');
  await expect(applied.getByRole('listitem')).toHaveText(['base', 'teams/website', 'Own settings']);
  await page.getByRole('button', { name: 'Review changes', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'repository.has_issues' })).toContainText('Own setting');
  await expect(applied).toBeVisible();
});

test('the default repository settings are changed from Settings, applied with the changes, and reset', async ({
  page,
}) => {
  await moveProfilesToGitHub(page);
  await page.getByRole('button', { name: 'Edit default repository settings', exact: true }).click();
  await expect(page.getByText("over Repotted's default repository settings.", { exact: false })).toBeVisible();
  await chooseOption(page, 'Wiki', 'On');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await expect(page).toHaveURL('/settings');
  await expect(page.getByText(/Your changes apply on top\.$/u)).toBeVisible();
  await page.getByRole('button', { name: 'Apply default repository settings…', exact: true }).click();
  const wiki = page.getByRole('listitem').filter({ hasText: 'repository.has_wiki' });
  await expect(wiki).toContainText("this repository's own settings set it, over Repotted defaults");
  await expect(page.getByRole('listitem').filter({ hasText: 'repository.has_issues' })).toContainText('Off');
  const discard = page.getByRole('button', { name: 'Discard apply', exact: true });
  if (!(await discard.isVisible())) {
    await page.locator('.save-bar summary', { hasText: 'More' }).click();
  }
  await discard.click();

  await openPage(page, 'Settings');
  const reset = page.getByRole('button', { name: 'Reset default repository settings', exact: true });
  await reset.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(reset).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit default repository settings', exact: true })).toBeFocused();
  await expect(page.getByText(/^\d+ changes to review\.$/u)).toBeVisible();
});

test('shared changes reach profile forms and related tabs save relative references', async ({ page }) => {
  await page.goto('/environments?definition=definitions%2Fenvironment%2Fproduction.yaml');
  const minutes = page.getByRole('textbox', { name: 'Wait timer, in minutes', exact: true });
  await minutes.fill('7');
  const save = page.getByRole('button', { name: 'Save definition', exact: true });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page).toHaveURL('/environments');
  await page.getByRole('link', { name: /^production /u }).click();
  for (const name of ['shared-api', 'shared-web']) {
    await page.getByRole('button', { name, exact: true }).click();
    await page.getByRole('tab', { name: 'Environments', exact: true }).click();
    await page.getByRole('button', { name: /production.*Waits 7 minutes/u }).click();
    await expect(minutes).toHaveValue('7');
    await page.getByRole('link', { name: 'Edit shared definition', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Used by 2 profiles', exact: true })).toBeVisible();
  }
  await page.getByText('shared-api', { exact: true }).click();
  await page.getByRole('button', { name: 'All profiles', exact: true }).click();
  await page.getByRole('link', { name: 'New profile', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('New service');
  await page.getByRole('combobox', { name: 'Folder', exact: true }).selectOption('teams');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'New service', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Rulesets', exact: true }).click();
  await page
    .getByRole('combobox', { name: 'Use a reusable ruleset', exact: true })
    .selectOption('../definitions/ruleset/Main.yaml');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Show YAML', exact: true }).click();
  await expect(page.getByRole('region', { name: 'New service as YAML', exact: true })).toContainText(
    '../definitions/ruleset/Main.yaml',
  );
});

test('a new variable is saved once its value is said not to be a secret', async ({ page }) => {
  await page.goto('/variables?new');
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('app_store_token');
  await expect(page.getByRole('textbox', { name: 'File name', exact: true })).toHaveValue('APP_STORE_TOKEN');
  await page.getByRole('textbox', { name: 'Value', exact: true }).fill(valueLikeSecret);
  const create = page.getByRole('button', { name: 'Create', exact: true });
  await expect(create).toBeDisabled();
  await page.getByRole('checkbox', { name: 'It isn’t a secret', exact: true }).check();
  await create.click();
  await expect(page.getByRole('heading', { name: 'APP_STORE_TOKEN', exact: true })).toBeVisible();
  await expect(page.getByText('Everything is saved.', { exact: true })).toBeVisible();
});

test('several secret names are added as they are pasted, and the button that takes one off keeps the keyboard', async ({
  page,
}) => {
  await page.goto('/?assigned-variables&repository=lunch/api');
  await page.getByRole('button', { name: 'Edit the secrets of lunch/api', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Secrets', exact: true })).toHaveAttribute('aria-selected', 'true');
  const field = page.getByRole('textbox', { name: 'Secret name', exact: true });
  await field.evaluate((input) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'NPM_TOKEN\nkey_one, KEY_TWO');
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole('button', { name: 'Remove KEY_ONE', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove KEY_TWO', exact: true })).toBeVisible();
  await expect(page.getByText('NPM_TOKEN is already on the list.', { exact: true })).toBeVisible();
  await expect(field).toHaveValue('NPM_TOKEN');

  await page.getByRole('button', { name: 'Remove KEY_ONE', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove KEY_TWO', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Add secret name', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Remove NPM_TOKEN', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Put back NPM_TOKEN', exact: true })).toBeFocused();
});

test('showing and hiding the variables only on GitHub keeps the keyboard on its button', async ({ page }) => {
  await page.goto('/?assigned-variables&repository=lunch/mobile');
  const list = page.getByRole('list', { name: 'Variables only on GitHub', exact: true });
  await page.getByRole('button', { name: 'Show variables only on GitHub', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(list).toBeVisible();
  const hide = page.getByRole('button', { name: 'Hide variables only on GitHub', exact: true });
  await expect(hide).toBeFocused();
  await expect(hide).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Enter');
  await expect(list).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show variables only on GitHub', exact: true })).toBeFocused();
});

test('a library opens each screen at its top, and moves the keyboard to its way back and to what opened it', async ({
  page,
}) => {
  await page.goto('/rulesets');
  const back = page.getByRole('link', { name: 'All rulesets', exact: true });
  const row = page.getByRole('link', { name: /^Main Branch Used by 2 profiles/u });
  const create = page.getByRole('link', { name: 'New ruleset', exact: true });
  await row.waitFor();
  await page.evaluate(() => {
    document.body.style.paddingBottom = '2000px';
    scrollTo(0, 60);
  });
  await row.click();
  await expect(back).toBeFocused();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  await back.click();
  await expect(row).toBeFocused();

  await create.click();
  await expect(back).toBeFocused();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(create).toBeFocused();

  await importFile(page, 'protect-main.yaml', 'kind: ruleset\nrulesets: [{ name: Main, enforcement: active }]\n');
  await expect(back).toBeFocused();
});

test('the Rulesets page shows one type of ruleset at a time, and selects only what it shows', async ({ page }) => {
  await page.goto('/rulesets');
  await importFile(page, 'releases.yaml', 'kind: ruleset\nrulesets: [{ name: Releases, target: tag }]\n');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const branches = page.getByRole('link', { name: /^Main Branch Used by 2 profiles/u });
  const tags = page.getByRole('link', { name: /^releases Tag Used by 0 profiles/u });
  const count = page.locator('.toolbar [role="status"]');
  await expect(branches).toBeVisible();
  await expect(tags).toBeVisible();
  await expect(count).toHaveText('2 rulesets');

  await showRulesetType(page, 'Tags');
  await expect(branches).toHaveCount(0);
  await expect(tags).toBeVisible();
  await expect(count).toHaveText('1 of 2 rulesets');
  await page.getByRole('button', { name: 'Select all', exact: true }).click();
  await expect(page.getByRole('heading', { name: '1 ruleset selected', exact: true })).toBeVisible();

  await page.getByRole('radio', { name: 'All', exact: true }).check();
  await expect(branches).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Select Main', exact: true })).not.toBeChecked();
});

test('clearing a ruleset filter that matches nothing brings the list back, with the keyboard on the filter', async ({
  page,
}) => {
  await page.goto('/rulesets');
  await showRulesetType(page, 'Tags');
  await page.getByRole('button', { name: 'Clear filter', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'All', exact: true })).toBeFocused();
  await expect(page.getByRole('link', { name: /^Main Branch Used by 2 profiles/u })).toBeVisible();
});

test('moving a library definition updates consumers without moving selected profiles', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByRole('checkbox', { name: 'Select base', exact: true }).check();
  await openPage(page, 'Rulesets');
  await page.getByRole('checkbox', { name: 'Select Main', exact: true }).check();
  await expect(page.getByRole('heading', { name: '1 ruleset selected', exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: 'Move to a folder', exact: true }).selectOption('New folder…');
  await page.locator('.move-row').getByRole('button', { name: 'New folder', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('branches');
  await page.getByRole('button', { name: 'Create folder', exact: true }).click();
  await expect(
    page
      .getByRole('region', { name: 'branches', exact: true })
      .getByRole('link', { name: /Main Branch Used by 2 profiles/u }),
  ).toHaveAttribute('href', '/rulesets?definition=definitions%2Fruleset%2Fbranches%2FMain.yaml');
  await openPage(page, 'Profiles');
  await expect(page.getByRole('checkbox', { name: 'Select base', exact: true })).toBeChecked();
  await page.getByText('shared-api', { exact: true }).click();
  await page.getByRole('button', { name: 'Show YAML', exact: true }).click();
  await expect(page.getByRole('region', { name: 'shared-api as YAML', exact: true })).toContainText(
    'definitions/ruleset/branches/Main.yaml',
  );
  await page.getByRole('tab', { name: 'Rulesets', exact: true }).click();
  await expect(page.getByRole('tabpanel').getByRole('button', { name: /^Main /u })).toBeEnabled();
});

test('a profile in use can be put in a folder, and the folder renamed and deleted, without losing its repository', async ({
  page,
}) => {
  const baseOfApp = (): Promise<string | undefined> =>
    page.evaluate(
      () =>
        /"lunch\/app":\{"profiles":\["(?<path>[^"]+)"/u.exec(localStorage.getItem('repotted:repository-profiles') ?? '')
          ?.groups?.['path'],
    );
  await page.goto('/profiles');
  await putInNewFolder(page, 'base');
  expect(await baseOfApp()).toBe('Shared/base.yaml');

  await page.getByLabel('Edit Shared', { exact: true }).click();
  await page.getByRole('button', { name: 'Rename', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Common');
  await page.getByRole('button', { name: 'Rename folder', exact: true }).click();
  const renamed = page.getByRole('region', { name: 'Common', exact: true });
  const menu = page.getByLabel('Edit Common', { exact: true });
  await expect(menu).toBeFocused();
  expect(await baseOfApp()).toBe('Common/base.yaml');

  for (const action of ['Rename', 'Delete folder']) {
    await menu.click();
    await renamed.getByRole('button', { name: action, exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(menu).toBeFocused();
  }
  await menu.click();
  await page.getByRole('button', { name: 'Delete folder', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete folder', exact: true }).click();
  await expect(renamed).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Profiles', level: 1 })).toBeFocused();
  expect(await baseOfApp()).toBe('base.yaml');
});

test("a folder's Select all in the profiles hands the keyboard to the folder's menu at a phone's width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto('/profiles');
  await page.getByRole('button', { name: 'Select all in teams', exact: true }).focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByLabel('Edit teams', { exact: true })).toBeFocused();
});

test('a folder is put in an order of its own from the keyboard, for profiles and for repositories, without changing what applies', async ({
  page,
}) => {
  const applies = (): Promise<string | null> =>
    page.evaluate(() => localStorage.getItem('repotted:repository-profiles'));
  await page.goto('/profiles');
  for (const name of ['base', 'shared-api', 'shared-web']) {
    await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
  }
  await newFolder(page, 'Shared');
  const before = await applies();
  const folder = page.getByRole('region', { name: 'Shared', exact: true });
  const rows = folder.getByRole('listitem');
  await expect(rows).toContainText(['base', 'shared-api', 'shared-web']);

  const menu = page.getByLabel('Edit Shared', { exact: true });
  await menu.click();
  await page.getByRole('button', { name: 'Reorder', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Reorder Shared', exact: true });
  await expect(dialog.getByRole('button', { name: 'Save order', exact: true })).toBeDisabled();
  const up = dialog.getByRole('button', { name: 'Move shared-web up', exact: true });
  await up.focus();
  await page.keyboard.press('Enter');
  await expect(up).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: 'Move shared-web down', exact: true })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await dialog.getByRole('button', { name: 'Save order', exact: true }).click();
  await expect(menu).toBeFocused();
  await expect(rows).toContainText(['shared-web', 'base', 'shared-api']);
  expect(await applies()).toBe(before);

  await menu.click();
  await page.getByRole('button', { name: 'Reorder', exact: true }).click();
  await dialog.getByRole('button', { name: 'Sort A to Z', exact: true }).click();
  await dialog.getByRole('button', { name: 'Save order', exact: true }).click();
  await expect(rows).toContainText(['base', 'shared-api', 'shared-web']);

  await page.goto('/');
  for (const name of ['lunch/api', 'lunch/app']) {
    await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
  }
  await newFolder(page);
  const repositories = page.getByRole('region', { name: 'Work', exact: true }).getByRole('listitem');
  await expect(repositories).toContainText([/^api/u, /^app/u]);
  await page.getByLabel('Edit Work', { exact: true }).click();
  await page.getByRole('button', { name: 'Reorder', exact: true }).click();
  await page.getByRole('button', { name: 'Move lunch/app up', exact: true }).click();
  await page.getByRole('button', { name: 'Save order', exact: true }).click();
  await expect(repositories).toContainText([/^app/u, /^api/u]);
  await expect(page.getByLabel('Edit Work', { exact: true })).toBeFocused();
});

test('folders are put in an order of their own from the keyboard, for reusable definitions and for repositories', async ({
  page,
}) => {
  const headings = page.locator('section.folder > .folder-heading .folder-name');
  for (const path of ['/environments', '/']) {
    await page.goto(path);
    for (const name of ['Apps', 'Personal', 'Work']) {
      await newFolder(page, name);
    }
    await expect(headings).toHaveText(['Apps', 'Personal', 'Work']);
    const menu = page.getByLabel('Edit Work', { exact: true });
    await menu.click();
    await page.getByRole('button', { name: 'Reorder folders', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Reorder folders', exact: true });
    await dialog.getByRole('button', { name: 'Move Work up', exact: true }).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    expect(await page.evaluate(elementsPastViewportEdges), 'elements past the edges').toEqual([]);
    await dialog.getByRole('button', { name: 'Save order', exact: true }).click();
    await expect(menu).toBeFocused();
    await expect(headings).toHaveText(['Work', 'Apps', 'Personal']);

    await newFolder(page, 'Beta');
    await expect(headings).toHaveText(['Work', 'Apps', 'Personal', 'Beta']);
    await page.reload();
    await expect(headings).toHaveText(['Work', 'Apps', 'Personal', 'Beta']);

    await menu.click();
    await page.getByRole('button', { name: 'Reorder folders', exact: true }).click();
    await dialog.getByRole('button', { name: 'Sort A to Z', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save order', exact: true }).click();
    await expect(headings).toHaveText(['Apps', 'Beta', 'Personal', 'Work']);
  }
});

async function openProfilesOfApp(page: Page): Promise<Locator> {
  await page.goto('/');
  await page.getByText('app', { exact: true }).click();
  await page.getByRole('button', { name: 'Edit the profiles of lunch/app', exact: true }).click();
  return page.getByRole('dialog').getByRole('listitem');
}

interface Finger {
  readonly press: (target: Locator, position?: { x: number; y: number }) => Promise<void>;
  /** Follows a target that the page scrolls near its edges. */
  readonly moveTo: (target: Locator, position: { x: number; y: number }) => Promise<void>;
  readonly moveToHeight: (y: number) => Promise<void>;
  readonly lift: () => Promise<void>;
  /** What a phone does when a call or a gesture of its own takes the finger over. */
  readonly takeAway: () => Promise<void>;
}

/** Real touches, which the browser may turn into a scroll or a long press as on a phone. */
async function fingerOn(page: Page): Promise<Finger> {
  const session = await page.context().newCDPSession(page);
  let at = { x: 0, y: 0 };
  const touch = async (
    type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
    touchPoints: { x: number; y: number }[],
  ): Promise<void> => {
    await session.send('Input.dispatchTouchEvent', { type, touchPoints });
  };
  const placeIn = async (target: Locator, position?: { x: number; y: number }): Promise<{ x: number; y: number }> => {
    const box = await target.boundingBox();
    expect(box).not.toBeNull();
    const { x, y, width, height } = box!;
    return { x: x + (position?.x ?? width / 2), y: y + (position?.y ?? height / 2) };
  };
  const slideTo = async (end: { x: number; y: number }): Promise<void> => {
    const start = at;
    const steps = 6;
    for (let step = 1; step <= steps; step += 1) {
      at = {
        x: start.x + ((end.x - start.x) * step) / steps,
        y: start.y + ((end.y - start.y) * step) / steps,
      };
      await touch('touchMove', [at]);
    }
  };
  return {
    press: async (target, position) => {
      await target.scrollIntoViewIfNeeded();
      at = await placeIn(target, position);
      await touch('touchStart', [at]);
    },
    moveTo: async (target, position) => {
      const lastPixel = (page.viewportSize()?.height ?? 0) - 1;
      await expect(async () => {
        const place = await placeIn(target, position);
        await slideTo({ x: place.x, y: Math.min(Math.max(place.y, 1), lastPixel) });
        await page.waitForTimeout(100);
        // The list scrolls under a finger once a frame, and a busy machine can take longer than that to draw one.
        await page.evaluate(
          () =>
            new Promise<void>((resolve) => {
              requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                  resolve();
                });
              });
            }),
        );
        const settled = await placeIn(target, position);
        expect(Math.abs(settled.y - at.y)).toBeLessThan(1);
      }).toPass({ intervals: [0], timeout: 5000 });
    },
    moveToHeight: async (y) => {
      await slideTo({ x: at.x, y });
    },
    lift: async () => {
      await touch('touchEnd', []);
    },
    takeAway: async () => {
      await touch('touchCancel', []);
    },
  };
}

test('a finger drags profiles into order by their dots, and the arrows still order them', async ({ page }) => {
  const rows = await openProfilesOfApp(page);
  await expect(rows).toHaveCount(4);
  await expect(page.locator('[draggable=true]')).toHaveCount(0);
  const base = rows.filter({ hasText: 'base' });
  const dots = base.locator('.layer-grip');
  const website = rows.filter({ hasText: 'teams/website' });
  const finger = await fingerOn(page);

  await website.evaluate((row) => {
    row.scrollIntoView({ block: 'center' });
  });
  await finger.press(dots);
  await finger.moveTo(website, { x: 20, y: 40 });
  await expect(base).toHaveClass(/layer-dragged/u);
  await expect(page.locator('.drag-label')).toHaveText('base');
  await finger.takeAway();
  await expect(page.locator('.layer-dragged, .drag-label')).toHaveCount(0);
  await expect(rows).toContainText(['base', 'teams/website', 'teams/mobile', 'archived']);

  await finger.press(dots);
  const { height } = (await website.boundingBox())!;
  await finger.moveTo(website, { x: 20, y: height - 6 });
  await finger.lift();
  await expect(page.locator('.layer-dragged, .drag-label')).toHaveCount(0);
  await expect(rows).toContainText(['teams/website', 'base', 'teams/mobile', 'archived']);
  await page.getByRole('button', { name: 'Move base up', exact: true }).click();
  await expect(rows).toContainText(['base', 'teams/website', 'teams/mobile', 'archived']);

  await page.getByRole('button', { name: 'Move base down', exact: true }).click();
  await expect(rows).toContainText(['teams/website', 'base', 'teams/mobile', 'archived']);
});

async function dragOver(page: Page, row: Locator, target: Locator, position: { x: number; y: number }): Promise<void> {
  await row.hover({ position: { x: 120, y: 20 } });
  await page.mouse.down();
  await page.mouse.move(0, 0);
  await expect(row).toHaveClass(/(?:layer|row)-dragged/u);
  await target.hover({ position });
}

async function keepFolders(page: Page, folders: readonly object[], closed: readonly string[] = []): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'New folder', exact: true }).waitFor();
  await page.evaluate(
    ([kept, closedNames]) => {
      localStorage.setItem('repotted:repository-folders', JSON.stringify(kept));
      localStorage.setItem('repotted:closed-repository-folders', JSON.stringify(closedNames));
    },
    [folders, closed] as const,
  );
  await page.reload();
}

function rowNamed(page: Page, name: string): Locator {
  return page.locator('.selectable-row').filter({ has: page.getByText(name, { exact: true }) });
}

function repositoryRow(page: Page, name: string): Locator {
  return page.getByRole('listitem').filter({ has: page.locator(`button.row[data-repository="${name}"]`) });
}

test('an archived repository is listed once it is shown or given a profile, and stays listed without it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/?archived-hidden');
  const archived = page.getByRole('checkbox', { name: 'Select trae/claude-plugins', exact: true });
  const showHidden = page.getByRole('checkbox', { name: /^Show hidden/u });
  await showHidden.check();
  await archived.check();
  await page.getByRole('button', { name: 'Show in list', exact: true }).click();
  await showHidden.click();
  await expect(showHidden).toHaveCount(0);
  await page.getByRole('button', { name: 'Hide from list', exact: true }).click();
  await expect(archived).toHaveCount(0);

  await page.evaluate(() => {
    localStorage.removeItem('repotted:hidden-repositories');
  });
  await page.goto('/?archived-hidden');
  await showHidden.check();
  await expect(archived).toBeVisible();
  await repositoryRow(page, 'trae/claude-plugins').click();
  const editProfiles = page.getByRole('button', { name: 'Edit the profiles of trae/claude-plugins', exact: true });
  const dialog = page.getByRole('dialog');
  await editProfiles.click();
  await dialog.getByRole('combobox', { name: 'Add a profile' }).selectOption('base.yaml');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await showHidden.click();
  await expect(showHidden).toHaveCount(0);
  await expect(archived).toBeVisible();

  await editProfiles.click();
  await dialog.getByRole('button', { name: 'Remove base', exact: true }).click();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(archived).toBeVisible();
});

test('a finger drags repositories by their dots, into order and into a folder with the selected ones', async ({
  page,
}) => {
  await keepFolders(page, [
    { name: 'Empty', repositories: [] },
    { name: 'Work', repositories: ['lunch/api', 'lunch/docs', 'lunch/infra'] },
  ]);
  const inFolder = (name: string): Locator => page.getByRole('region', { name, exact: true }).getByRole('listitem');
  const dotsOf = (name: string): Locator => repositoryRow(page, name).locator('.row-grip');
  await expect(page.locator('[draggable=true]')).toHaveCount(0);
  await expect(inFolder('Work')).toContainText(['api', 'docs', 'infra']);
  const finger = await fingerOn(page);

  await finger.press(dotsOf('lunch/infra'));
  await finger.moveTo(repositoryRow(page, 'lunch/api'), { x: 4, y: 6 });
  await expect(repositoryRow(page, 'lunch/api')).toHaveClass(/row-drop-before/u);
  await finger.lift();
  await expect(inFolder('Work')).toContainText(['infra', 'api', 'docs']);

  await page.getByRole('checkbox', { name: 'Select lunch/docs', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Select lunch/api', exact: true }).check();
  await finger.press(dotsOf('lunch/api'));
  await finger.moveTo(page.getByRole('region', { name: 'Empty', exact: true }), { x: 4, y: 20 });
  await expect(page.locator('.drag-label')).toHaveText('lunch/api and 1 more');
  await expect(repositoryRow(page, 'lunch/docs')).toHaveClass(/row-dragged/u);
  await expect(page.getByRole('region', { name: 'Empty', exact: true })).toHaveClass(/folder-drop/u);
  await finger.lift();
  await expect(inFolder('Empty')).toContainText(['api', 'docs']);
  await expect(inFolder('Work')).toContainText(['infra']);
});

test('a finger drags what the libraries list, and their folders, by the dots', async ({ page }) => {
  const folder = (name: string): Locator => page.getByRole('region', { name, exact: true });
  const names = page.locator('.folder-name');
  const finger = await fingerOn(page);
  await page.goto('/environments');
  for (const name of ['Apps', 'Live/East', 'Work']) {
    await newFolder(page, name);
  }
  await expect(names).toHaveText(['Apps', 'Live', 'East', 'Work']);
  await expect(page.locator('[draggable=true]')).toHaveCount(0);

  await finger.press(folder('Live').locator('.folder-grip').first());
  await finger.moveTo(folder('Apps'), { x: 4, y: 4 });
  await expect(folder('Apps')).toHaveClass(/folder-drop-before/u);
  await finger.lift();
  await expect(names).toHaveText(['Live', 'East', 'Apps', 'Work']);

  const environment = page.locator('.selectable-row').first();
  const environmentName = (await environment.locator('.row-name').textContent()) ?? '';
  await finger.press(environment.locator('.row-grip'));
  await finger.moveToHeight(8);
  const heading = folder('Live/East').locator('.folder-heading');
  await expect(heading).toBeInViewport({ ratio: 1 });
  await finger.moveToHeight(200);
  await finger.moveTo(heading, { x: 4, y: 20 });
  await expect(folder('Live/East')).toHaveClass(/folder-drop/u);
  await finger.lift();
  await expect(folder('Live/East')).toContainText(environmentName);
});

test('a finger on a row scrolls and taps as before, and only a drag by its dots moves it', async ({ page }) => {
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 0, height: 480 });
  await keepFolders(page, [
    { name: 'Later', repositories: [] },
    { name: 'Work', repositories: ['lunch/api', 'lunch/docs', 'lunch/infra', 'lunch/mobile'] },
  ]);
  const work = page.getByRole('region', { name: 'Work', exact: true }).getByRole('listitem');
  const row = repositoryRow(page, 'lunch/mobile');
  const finger = await fingerOn(page);
  const scrolled = (): Promise<number> => page.evaluate(() => Math.round(scrollY));
  const dragged = page.locator('.row-dragged, .drag-label, .row-drop-before, .row-drop-after');

  await row.evaluate((element) => {
    element.scrollIntoView({ block: 'center' });
  });
  const beforeSwipe = await scrolled();
  await finger.press(row, { x: 120, y: 20 });
  await finger.moveToHeight(20);
  await expect(dragged).toHaveCount(0);
  await finger.lift();
  await expect.poll(scrolled).toBeGreaterThan(beforeSwipe);

  await row.locator('.row-grip').tap();
  await expect(dragged).toHaveCount(0);
  await expect(row.getByRole('button')).toHaveAttribute('aria-pressed', 'false');

  await row.evaluate((element) => {
    element.scrollIntoView({ block: 'center' });
  });
  const beforeDrag = await scrolled();
  await finger.press(row.locator('.row-grip'));
  await page.waitForTimeout(700);
  await finger.moveToHeight(12);
  await expect(dragged).not.toHaveCount(0);
  await expect.poll(scrolled).toBe(0);
  expect(beforeDrag).toBeGreaterThan(0);
  await finger.takeAway();
  await expect(dragged).toHaveCount(0);
  await expect(work).toContainText(['api', 'docs', 'infra', 'mobile']);

  await row.getByRole('button').tap();
  await expect(page.getByRole('heading', { name: 'mobile', exact: true })).toBeVisible();
});

test("a drag by the dots closes an open folder's menu, and lands in the folder under it", async ({ page }) => {
  await keepFolders(page, [
    { name: 'Apps', repositories: ['lunch/app'] },
    { name: 'Work', repositories: ['lunch/api', 'lunch/docs', 'lunch/infra', 'lunch/mobile'] },
  ]);
  const work = page.getByRole('region', { name: 'Work', exact: true }).getByRole('listitem');
  const finger = await fingerOn(page);
  await page.getByLabel('Edit Apps', { exact: true }).click();
  const menu = page.getByRole('button', { name: 'Rename', exact: true });
  await expect(menu).toBeVisible();
  await finger.press(repositoryRow(page, 'lunch/infra').locator('.row-grip'));
  await expect(menu).toBeHidden();
  await finger.moveTo(repositoryRow(page, 'lunch/api'), { x: 4, y: 6 });
  await expect(repositoryRow(page, 'lunch/api')).toHaveClass(/row-drop-before/u);
  await finger.lift();
  await expect(work).toContainText(['infra', 'api', 'docs', 'mobile']);
});

test('a dialog scrolls near its edges under a drag, the page behind it stays, and Escape leaves the order', async ({
  page,
}) => {
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 0, height: 420 });
  const rows = await openProfilesOfApp(page);
  const dialog = page.getByRole('dialog');
  const base = rows.filter({ hasText: 'base' });
  const finger = await fingerOn(page);
  const pageScroll = await page.evaluate(() => scrollY);
  const names = ['teams/website', 'teams/mobile', 'archived'];

  await finger.press(base.locator('.layer-grip'));
  await finger.moveToHeight(410);
  await expect(rows.filter({ hasText: 'archived' })).toBeInViewport({ ratio: 1 });
  await expect(base).toHaveClass(/layer-dragged/u);
  await page.keyboard.press('Escape');
  await expect(page.locator('.layer-dragged, .drag-label')).toHaveCount(0);
  await finger.lift();
  await expect(dialog).toBeVisible();
  await expect(rows).toContainText(['base', ...names]);

  await finger.press(base.locator('.layer-grip'));
  await finger.moveToHeight(410);
  await expect(rows.last()).toHaveClass(/layer-drop-after/u);
  await finger.lift();
  await expect(rows).toContainText([...names, 'base']);
  expect(await page.evaluate(() => scrollY)).toBe(pageScroll);
});

test('rows keep their place while a sync holds back their dots, even one that a finger is dragging', async ({
  page,
}) => {
  await moveProfilesToGitHub(page);
  await openPage(page, 'Profiles');
  await expect(page.getByRole('button', { name: 'Sync', exact: true })).toBeEnabled();
  const base = rowNamed(page, 'base');
  const dots = base.locator('.row-grip');
  const checkbox = base.getByRole('checkbox');
  const teams = page.getByRole('region', { name: 'teams', exact: true });
  const finger = await fingerOn(page);
  await expect(dots).toBeVisible();
  const start = (await checkbox.boundingBox())?.x;

  await finger.press(dots);
  await finger.moveTo(rowNamed(page, 'shared-web'), { x: 4, y: 20 });
  await expect(base).toHaveClass(/row-dragged/u);
  await page.evaluate(() => {
    window.dispatchEvent(new Event('hold-config'));
  });
  await page.getByRole('button', { name: 'Sync', exact: true }).dispatchEvent('click');
  await expect(dots).toBeHidden();
  expect((await checkbox.boundingBox())?.x).toBe(start);
  await page.evaluate(() => window.dispatchEvent(new Event('release-config')));
  await expect(dots).toBeVisible();
  await finger.moveTo(teams.locator('.folder-heading'), { x: 4, y: 20 });
  await expect(teams).toHaveClass(/folder-drop/u);
  await finger.lift();
  await expect(page.locator('.row-dragged, .folder-drop, .drag-label')).toHaveCount(0);
  await expect(teams.getByText('base', { exact: true })).toBeVisible();
});

test("a long name from a repository's folder stays beside its number", async ({ page }) => {
  await keepFolders(page, [
    { name: 'Work', repositories: ['lunch/app'], profiles: ['teams/a-name-too-long-for-one-line-on-a-phone.yaml'] },
  ]);
  await openProfilesOfApp(page);
  const inherited = page.getByRole('dialog').locator('.layers').first().getByRole('listitem');
  await expect(inherited).toBeVisible();
  const indent = await inherited.evaluate((row) => {
    const text = document.createRange();
    text.selectNodeContents(row);
    return Math.min(...[...text.getClientRects()].map((line) => line.left)) - row.getBoundingClientRect().left;
  });
  expect(indent).toBeGreaterThan(30);
});

test.describe('with a mouse', () => {
  test.use({ isMobile: false, hasTouch: false, viewport: { width: 1280, height: 800 } });

  for (const name of ['shared variables', 'profile with a shared variable', 'secrets of a profile']) {
    test(`${name} fits a desktop`, async ({ page }) => {
      const screen = screens[name];
      expect(screen).toBeDefined();
      await expectToFit(page, screen!);
    });
  }

  test('profiles are dragged into order, and Escape leaves the order as it was', async ({ page }) => {
    const rows = await openProfilesOfApp(page);
    const base = rows.filter({ hasText: 'base' });
    const upperHalf = { x: 120, y: 8 };
    const lowerHalf = { x: 120, y: 40 };
    await dragOver(page, base, rows.filter({ hasText: 'teams/mobile' }), lowerHalf);
    await page.mouse.up();
    await expect(rows).toContainText(['teams/website', 'teams/mobile', 'base', 'archived']);

    await dragOver(page, base, rows.first(), upperHalf);
    await expect(rows.first()).toHaveClass(/layer-drop-before/u);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.locator('.layer-dragged, .layer-drop-before')).toHaveCount(0);
    await expect(rows).toContainText(['teams/website', 'teams/mobile', 'base', 'archived']);

    const heading = page.getByRole('heading', { name: 'Profiles for lunch/app', exact: true });
    await dragOver(page, base, heading, upperHalf);
    await page.mouse.up();
    await expect(rows).toContainText(['base', 'teams/website', 'teams/mobile', 'archived']);

    await dragOver(page, base, rows.last(), lowerHalf);
    await page.mouse.up();
    await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('.panel-profiles').getByRole('listitem')).toContainText([
      'teams/website',
      'teams/mobile',
      'archived',
      'base',
    ]);
  });

  test('a repository dragged onto a folder moves there with the selected ones, open or closed', async ({ page }) => {
    await keepFolders(
      page,
      [
        { name: 'Archive', repositories: [] },
        { name: 'Work', repositories: ['lunch/api', 'lunch/docs'] },
      ],
      ['Archive'],
    );
    const archive = page.getByRole('region', { name: 'Archive', exact: true });
    const work = page.getByRole('region', { name: 'Work', exact: true });
    await dragOver(page, repositoryRow(page, 'lunch/infra'), repositoryRow(page, 'lunch/docs'), { x: 200, y: 10 });
    await expect(work).toHaveClass(/folder-drop/u);
    await page.mouse.up();
    await expect(work.getByRole('listitem')).toContainText([/^api/u, /^docs/u, /^infra/u]);
    await expect(work).not.toHaveClass(/folder-drop/u);

    for (const name of ['lunch/app', 'lunch/docs']) {
      await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
    }
    await dragOver(page, repositoryRow(page, 'lunch/app'), archive, { x: 120, y: 10 });
    await expect(repositoryRow(page, 'lunch/docs')).toHaveClass(/row-dragged/u);
    await page.mouse.up();
    await expect(work.getByRole('listitem')).toHaveCount(2);
    await expect(page.getByRole('heading', { name: /selected$/u })).toHaveCount(0);
    await archive.getByRole('button', { name: /^Archive/u }).click();
    await expect(archive.getByRole('listitem')).toContainText([/^app/u, /^docs/u]);
  });

  test('a repository dragged by its link to GitHub moves as it does by the rest of its row', async ({ page }) => {
    await keepFolders(page, [{ name: 'Work', repositories: ['lunch/api'] }]);
    const work = page.getByRole('region', { name: 'Work', exact: true });
    const infra = repositoryRow(page, 'lunch/infra');
    await expect(infra.getByRole('link')).toHaveAttribute('draggable', 'false');
    await infra.getByRole('link').hover();
    await page.mouse.down();
    await page.mouse.move(0, 0);
    await expect(infra).toHaveClass(/row-dragged/u);
    await work.hover({ position: { x: 120, y: 10 } });
    await page.mouse.up();
    await expect(work.getByRole('listitem')).toContainText([/^api/u, /^infra/u]);
  });

  test('a repository dragged onto a folder that applies its profiles opens the review of a move', async ({ page }) => {
    await keepFolders(page, [
      { name: 'Work', repositories: ['lunch/api'], profiles: ['base.yaml'], applyProfilesOnMove: true },
    ]);
    await dragOver(page, repositoryRow(page, 'lunch/infra'), repositoryRow(page, 'lunch/api'), { x: 200, y: 10 });
    await page.mouse.up();
    await expect(page).toHaveURL(/\/apply$/u);
    await expect(page.getByRole('button', { name: 'Leave out Wiki, repository.has_wiki', exact: true })).toBeVisible();
  });

  test("a folder's repositories are dragged into order in the list, while its order shows", async ({ page }) => {
    await keepFolders(page, [{ name: 'Work', repositories: ['lunch/api', 'lunch/docs', 'lunch/infra'] }]);
    const rows = page.getByRole('region', { name: 'Work', exact: true }).getByRole('listitem');
    const upperHalf = { x: 200, y: 8 };
    await dragOver(page, repositoryRow(page, 'lunch/infra'), rows.first(), upperHalf);
    await expect(rows.first()).toHaveClass(/row-drop-before/u);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.locator('.row-dragged, .row-drop-before')).toHaveCount(0);
    await expect(rows).toContainText([/^api/u, /^docs/u, /^infra/u]);

    await dragOver(page, repositoryRow(page, 'lunch/infra'), rows.first(), upperHalf);
    await page.mouse.up();
    await expect(rows).toContainText([/^infra/u, /^api/u, /^docs/u]);
    await page.reload();
    await expect(rows).toContainText([/^infra/u, /^api/u, /^docs/u]);

    await page.getByText('Sort:').click();
    await page.getByRole('radio', { name: 'Name, Z to A', exact: true }).check();
    await page.keyboard.press('Escape');
    await expect(rows).toContainText([/^infra/u, /^docs/u, /^api/u]);
    await dragOver(page, repositoryRow(page, 'lunch/api'), rows.first(), upperHalf);
    await expect(page.locator('.row-drop-before, .folder-drop')).toHaveCount(0);
    await page.mouse.up();
    await expect(rows).toContainText([/^infra/u, /^docs/u, /^api/u]);
  });

  test('profiles are dragged into a folder with the selected ones, and into order there', async ({ page }) => {
    await page.goto('/profiles');
    const teams = page.getByRole('region', { name: 'teams', exact: true });
    const rows = teams.getByRole('listitem');
    for (const name of ['shared-api', 'shared-web']) {
      await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
    }
    await teams.getByRole('button', { name: /^teams/u }).click();
    await expect(rows).toHaveCount(0);
    await dragOver(page, rowNamed(page, 'shared-web'), teams, { x: 120, y: 10 });
    await expect(teams).toHaveClass(/folder-drop/u);
    await expect(rowNamed(page, 'shared-api')).toHaveClass(/row-dragged/u);
    await page.mouse.up();
    await expect(rows).toContainText(['shared-api', 'shared-web', 'website']);
    await expect(page.getByRole('heading', { name: /selected$/u })).toHaveCount(0);

    const upperHalf = { x: 200, y: 8 };
    await dragOver(page, rowNamed(page, 'website'), rows.first(), upperHalf);
    await expect(rows.first()).toHaveClass(/row-drop-before/u);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.locator('.row-dragged, .row-drop-before')).toHaveCount(0);
    await expect(rows).toContainText(['shared-api', 'shared-web', 'website']);

    await dragOver(page, rowNamed(page, 'website'), rows.first(), upperHalf);
    await page.mouse.up();
    await expect(rows).toContainText(['website', 'shared-api', 'shared-web']);
    await page.reload();
    await expect(rows).toContainText(['website', 'shared-api', 'shared-web']);
  });

  test('a reusable definition is dragged into a folder inside another, and out of every folder', async ({ page }) => {
    await page.goto('/actions-policies');
    await newFolder(page, 'live/europe');
    const live = page.getByRole('region', { name: 'live', exact: true });
    const europe = page.getByRole('region', { name: 'live/europe', exact: true });
    const approved = rowNamed(page, 'Approved');
    await dragOver(page, approved, europe, { x: 120, y: 10 });
    await expect(europe).toHaveClass(/folder-drop/u);
    await expect(live).not.toHaveClass(/folder-drop/u);
    await page.mouse.up();
    await expect(europe.getByRole('listitem')).toContainText(['Approved']);
    await expect(page.getByText('Not in a folder', { exact: true })).toHaveCount(0);

    await dragOver(page, approved, live.getByRole('button', { name: /^live/u }), { x: 20, y: 10 });
    await expect(live).toHaveClass(/folder-drop/u);
    await page.mouse.up();
    await expect(europe.getByRole('listitem')).toHaveCount(0);
    await expect(live.getByRole('listitem')).toContainText(['Approved']);

    await dragOver(page, approved, page.getByText('Drop Actions policies here'), { x: 120, y: 10 });
    await page.mouse.up();
    await expect(live.getByRole('listitem')).toHaveCount(0);
    await expect(page.locator('.no-folder').getByRole('listitem')).toContainText(['Approved']);
    await expect(page).toHaveURL(/\/actions-policies$/u);
  });

  test('folders are dragged into order by their headings, among those in the same one', async ({ page }) => {
    await page.goto('/environments');
    for (const name of ['Apps', 'Live/East', 'Live/West', 'Work']) {
      await newFolder(page, name);
    }
    const names = page.locator('.folder-name');
    const folder = (name: string): Locator => page.getByRole('region', { name, exact: true });
    const drag = async (name: string, target: Locator, position: { x: number; y: number }): Promise<void> => {
      await folder(name).locator(':scope > .folder-heading .folder-toggle').hover();
      await page.mouse.down();
      await page.mouse.move(0, 0);
      await expect(folder(name)).toHaveClass(/folder-dragged/u);
      await target.hover({ position });
    };
    await expect(names).toHaveText(['Apps', 'Live', 'East', 'West', 'Work']);

    await drag('Work', folder('Apps'), { x: 200, y: 8 });
    await expect(folder('Apps')).toHaveClass(/folder-drop-before/u);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.locator('.folder-dragged, .folder-drop-before')).toHaveCount(0);
    await expect(names).toHaveText(['Apps', 'Live', 'East', 'West', 'Work']);

    await drag('Work', folder('Apps'), { x: 200, y: 8 });
    await page.mouse.up();
    await expect(names).toHaveText(['Work', 'Apps', 'Live', 'East', 'West']);

    await drag('Live/West', folder('Apps'), { x: 200, y: 8 });
    await expect(page.locator('.folder-drop-before, .folder-drop-after, .folder-drop')).toHaveCount(0);
    await folder('Live/East').hover({ position: { x: 200, y: 8 } });
    await expect(folder('Live/East')).toHaveClass(/folder-drop-before/u);
    await page.mouse.up();
    await expect(names).toHaveText(['Work', 'Apps', 'Live', 'West', 'East']);
    await page.reload();
    await expect(names).toHaveText(['Work', 'Apps', 'Live', 'West', 'East']);

    await keepFolders(page, [
      { name: 'Apps', repositories: ['lunch/api', 'lunch/docs'] },
      { name: 'Work', repositories: ['lunch/infra'] },
    ]);
    await drag('Apps', page.getByText('Not in a folder', { exact: true }), { x: 5, y: 5 });
    await expect(folder('Work')).toHaveClass(/folder-drop-after/u);
    await page.mouse.up();
    await expect(names).toHaveText(['Work', 'Apps']);
  });

  test('profiles do not drag while they are being synced', async ({ page }) => {
    await moveProfilesToGitHub(page);
    await page.getByRole('link', { name: 'Profiles', exact: true }).click();
    const base = rowNamed(page, 'base');
    await expect(base).toHaveAttribute('draggable', 'true');
    await page.evaluate(() => window.dispatchEvent(new Event('hold-config')));
    await page.getByRole('button', { name: 'Sync', exact: true }).click();
    await expect(base).toHaveAttribute('draggable', 'false');
    await page.evaluate(() => window.dispatchEvent(new Event('release-config')));
    await expect(base).toHaveAttribute('draggable', 'true');
  });

  test('a drop that is refused says why, and moves nothing', async ({ page }) => {
    await page.goto('/profiles');
    await dragOver(page, rowNamed(page, 'invalid'), page.getByRole('region', { name: 'teams', exact: true }), {
      x: 120,
      y: 10,
    });
    await page.mouse.up();
    await expect(page.locator('.toasts')).toContainText(
      "Nothing was moved.invalid doesn't load, so it can't be moved.",
    );
    await expect(page.locator('.no-folder').getByText('invalid', { exact: true })).toBeVisible();
  });

  test("closing a repository's panel gives the list the page, its scroll and the keyboard, until one is opened", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 420 });
    await page.goto('/');
    const row = page.locator('button.row[data-repository="lunch/mobile"]');
    await row.click();
    const panel = page.getByRole('complementary', { name: 'lunch/mobile', exact: true });
    const close = panel.getByRole('button', { name: 'Close the panel', exact: true });
    await expect(close).toBeVisible();
    await expect(page).toHaveURL(/\?repository=lunch\/mobile$/u);

    await page.evaluate(() => {
      scrollTo(0, document.documentElement.scrollHeight);
    });
    await expect(close).toBeInViewport({ ratio: 1 });

    await page.evaluate(() => {
      scrollTo(0, 120);
    });
    await close.click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator('.page-with-panel')).toHaveCount(0);
    await expect(row).toBeFocused();
    expect(await page.evaluate(() => scrollY)).toBe(120);
    await expect(page).toHaveURL('https://repotted.test/');

    await page.reload();
    await expect(row).toBeVisible();
    await expect(page.locator('.panel')).toHaveCount(0);
  });

  test('closing the panel of selected repositories deselects them, and shows no repository opened before', async ({
    page,
  }) => {
    await page.goto('/');
    await page.locator('summary', { hasText: 'Sort:' }).click();
    await page.getByRole('radio', { name: 'Name, Z to A', exact: true }).check();
    await page.locator('button.row[data-repository="lunch/docs"]').click();
    const chosen = page.getByRole('checkbox', { name: 'Select lunch/docs', exact: true });
    await chosen.check();
    await page.getByRole('checkbox', { name: 'Select lunch/api', exact: true }).check();
    await page
      .getByRole('complementary', { name: 'Selected repositories', exact: true })
      .getByRole('button', { name: 'Deselect all and close', exact: true })
      .press('Enter');
    await expect(page.locator('.panel')).toHaveCount(0);
    await expect(page.locator('.select-box:checked')).toHaveCount(0);
    await expect(chosen).toBeFocused();
    await expect(chosen).toBeInViewport({ ratio: 1 });
  });

  test("closing the panel that comes back after a hide leaves the hide's Undo", async ({ page }) => {
    await page.goto('/');
    await page.locator('button.row[data-repository="lunch/docs"]').click();
    await page.getByRole('checkbox', { name: 'Select lunch/api', exact: true }).check();
    await page.getByRole('button', { name: 'Hide from list', exact: true }).click();
    await page.getByRole('button', { name: 'Close the panel', exact: true }).click();
    await expect(page.locator('.panel')).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByRole('heading', { name: '1 repository selected', exact: true })).toBeVisible();
  });

  test('closing the panel of a selected profile or definition deselects it', async ({ page }) => {
    for (const [path, name, panel] of [
      ['/profiles', 'base', 'Selected profiles'],
      ['/rulesets', 'Main', 'Selected rulesets'],
      ['/environments', 'production', 'Selected environments'],
      ['/actions-policies', 'Approved', 'Selected Actions policies'],
      ['/variables', 'APPLE_TEAM_ID', 'Selected variables'],
    ] as const) {
      await page.goto(path);
      const checkbox = page.getByRole('checkbox', { name: `Select ${name}`, exact: true });
      await checkbox.check();
      await page
        .getByRole('complementary', { name: panel, exact: true })
        .getByRole('button', { name: 'Deselect all and close', exact: true })
        .click();
      await expect(page.locator('.panel')).toHaveCount(0);
      await expect(checkbox).not.toBeChecked();
      await expect(checkbox).toBeFocused();
    }
  });
});

test('a panel has a close button only where it sits beside the list', async ({ page }) => {
  await page.goto('/');
  const phone = await page.evaluate(() => matchMedia('(max-width: 760px)').matches);
  await page.getByRole('checkbox', { name: 'Select lunch/api', exact: true }).check();
  await expect(page.getByRole('heading', { name: '1 repository selected', exact: true })).toBeVisible();
  const close = page.locator('.panel-close');
  await expect(close).toHaveCount(phone ? 0 : 1);
  if (!phone) {
    const box = await close.boundingBox();
    expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
  }
  await page.getByRole('checkbox', { name: 'Select lunch/api', exact: true }).uncheck();
  await page.locator('button.row[data-repository="lunch/api"]').click();
  await expect(page.getByRole('heading', { name: 'api', exact: true })).toBeVisible();
  await expect(close).toHaveCount(phone ? 0 : 1);
  await expect(page.getByRole('button', { name: 'Back to repositories', exact: true })).toHaveCount(phone ? 1 : 0);
});

test('unsaved reference changes preview their entries before saving', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('shared-api', { exact: true }).click();
  await page.getByRole('tab', { name: 'Environments', exact: true }).click();
  await page.getByRole('button', { name: 'Remove production reference', exact: true }).click();
  const panel = page.getByRole('tabpanel');
  await expect(panel.locator('.shared-definition-row')).toHaveCount(0);
  await expect(panel).toContainText('The profile manages no environments');
  await expect(panel).toContainText('Save reference changes before editing these entries.');
  await expect(panel.getByRole('button', { name: 'New environment', exact: true })).toBeDisabled();
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await save.click();
  await expect(save).toBeDisabled();
  await page
    .getByRole('combobox', { name: 'Use a reusable environment', exact: true })
    .selectOption('definitions/environment/production.yaml');
  const production = panel.getByRole('button', { name: /production.*Waits 15 minutes/u });
  await expect(production).toBeVisible();
  await expect(production).toBeDisabled();
  await save.click();
  await expect(production).toBeEnabled();
});

test('unknown keys can be previewed and saved away without another edit', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('unknown-keys', { exact: true }).click();
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeEnabled();
  const previewButton = page.getByRole('button', { name: 'Preview', exact: true });
  if (!(await previewButton.isVisible())) {
    await page.locator('.bar-more > summary').click();
  }
  await previewButton.click();
  const preview = page.getByRole('dialog', { name: 'Preview changes to unknown-keys', exact: true });
  await expect(preview).toContainText('Saving removes unrecognized keys: mystery, repository.has_wikki.');
  await preview.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(preview).toHaveCount(0);
  // On the smallest phone the confirmation sits over the profile's row until it goes.
  await page.getByRole('button', { name: 'Dismiss confirmation' }).click();
  await page.getByText('unknown-keys', { exact: true }).click();
  await expect(save).toBeDisabled();
  await page.getByRole('button', { name: 'Show YAML', exact: true }).click();
  const yaml = page.getByRole('region', { name: 'unknown-keys as YAML', exact: true });
  await expect(yaml).toContainText('has_wiki: true');
  await expect(yaml).not.toContainText('mystery');
  await expect(yaml).not.toContainText('has_wikki');
});

test('configuration errors open in the forms and can be saved without editing YAML', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('configuration', { exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Profile YAML', exact: true })).toHaveCount(0);
  const wiki = page.getByRole('radiogroup', { name: 'Wiki', exact: true });
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(wiki).toHaveAttribute('aria-invalid', 'true');
  await expect(save).toBeDisabled();
  await wiki.getByRole('radio', { name: 'On', exact: true }).check();
  await page.getByRole('button', { name: 'Remove invalid configuration', exact: true }).click();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(wiki).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('tab', { name: 'Labels', exact: true }).click();
  await expect(page.getByText('keep', { exact: true })).toBeVisible();
});

test('the save bar covers nothing that follows it', async ({ page }) => {
  const overlap = (after: Locator): Promise<number> =>
    after.evaluate((element) => {
      window.scrollTo(0, document.documentElement.scrollHeight);
      const bar = document.querySelector('.save-bar')?.getBoundingClientRect();
      return (bar?.bottom ?? Number.POSITIVE_INFINITY) - element.getBoundingClientRect().top;
    });
  await page.goto('/profiles');
  await page.getByText('invalid', { exact: true }).click();
  await page.getByRole('button', { name: 'Show YAML', exact: true }).click();
  const yaml = page.getByRole('region', { name: 'invalid as YAML', exact: true });
  await expect(yaml).toBeVisible();
  expect(await overlap(yaml), 'the YAML').toBeLessThanOrEqual(0);

  if ((page.viewportSize()?.width ?? 0) <= 760) {
    await page.goto('/rulesets?definition=definitions%2Fruleset%2FMain.yaml');
    await expect(page.locator('.save-bar')).toBeVisible();
    expect(await overlap(page.locator('.definition-users')), 'what uses a definition').toBeLessThanOrEqual(0);
  }
});

test('forced colors show which option and which tab are chosen, on a border of their own', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/profiles');
  await page.getByText('base', { exact: true }).click();
  const bottomBorder = (locator: Locator): Promise<string> =>
    locator.evaluate((element) => {
      const { borderBottomWidth, borderBottomStyle, borderBottomColor } = getComputedStyle(element);
      return `${borderBottomWidth} ${borderBottomStyle} ${borderBottomColor}`;
    });
  const wiki = page.getByRole('radiogroup', { name: 'Wiki', exact: true });
  const chosen = await bottomBorder(wiki.locator('input:checked + span'));
  const other = await bottomBorder(wiki.locator('input:not(:checked) + span').first());
  expect(chosen).toMatch(/^3px solid /u);
  expect(other).toMatch(/^3px solid /u);
  expect(chosen).not.toBe(other);

  expect(await bottomBorder(page.locator('.tab[aria-selected="true"]'))).toBe(chosen);
  expect(await bottomBorder(page.locator('.tab[aria-selected="false"]').first())).toBe(other);
});

test('only a link among other words is underlined, and in forced colors every button that reads as a link', async ({
  page,
}) => {
  const line = (locator: Locator): Promise<string> =>
    locator.evaluate((element) => getComputedStyle(element).textDecorationLine);
  await page.goto('/rulesets');
  const row = page.locator('a.row').first();
  await row.waitFor();
  expect(await line(row)).toBe('none');
  expect(await line(row.locator('.row-name'))).toBe('none');

  await page.goto('/profiles');
  await page.getByText('base', { exact: true }).click();
  const back = page.getByRole('button', { name: 'All profiles', exact: true });
  const change = page.getByRole('button', { name: 'Change who the profile is for', exact: true });
  await expect(change).toBeVisible();
  expect(await line(back)).toBe('none');
  expect(await line(change)).toBe('underline');
  await page.emulateMedia({ forcedColors: 'active' });
  expect(await line(back)).toBe('underline');
});

test('the keyboard shows on the chosen label color', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('website', { exact: true }).click();
  await page.getByRole('tab', { name: /^Labels/u }).click();
  await page.getByRole('button', { name: 'New label', exact: true }).click();
  const chosen = page.getByRole('radio', { name: 'Dark red', exact: true });
  await chosen.check();
  const look = (color: string): Promise<{ outline: string; border: string }> =>
    page.locator(`.swatches label[title="${color}"] > span`).evaluate((element) => {
      const { outlineStyle, borderTopWidth } = getComputedStyle(element);
      return { outline: outlineStyle, border: borderTopWidth };
    });
  await page.getByRole('textbox', { name: /^Hex color/u }).focus();
  expect(await look('Dark red')).toEqual({ outline: 'none', border: '3px' });
  expect(await look('Orange')).toEqual({ outline: 'none', border: '1px' });

  await page.keyboard.press('Shift+Tab');
  await expect(chosen).toBeFocused();
  expect(await look('Dark red')).toEqual({ outline: 'solid', border: '3px' });
});

test('invalid profiles keep unsaved YAML across navigation and open the settings after repair', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('invalid', { exact: true }).click();
  const yaml = page.getByRole('textbox', { name: 'Profile YAML', exact: true });
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(yaml).toHaveValue('repository: [\n');
  await expect(page.getByText('Reading the profile…', { exact: true })).toHaveCount(0);
  await expect(save).toBeDisabled();
  await yaml.fill('merge: [\n');
  await expect(save).toBeDisabled();
  await page.getByRole('link', { name: 'Repotted', exact: true }).click();
  await openPage(page, 'Profiles');
  await page.getByText('invalid', { exact: true }).click();
  await expect(yaml).toHaveValue('merge: [\n');
  await yaml.fill('# Repaired\nrepository:\n  has_wiki: true\n');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByRole('tab', { name: 'Repository', exact: true })).toBeVisible();
  await expect(yaml).toHaveCount(0);
  await page.getByRole('button', { name: 'Show YAML', exact: true }).click();
  await expect(page.getByRole('region', { name: 'invalid as YAML' })).toContainText('# Repaired');
});

test('group actions sit beside the heading and above the description on phones', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) > 760, 'The desktop layout keeps its description beside the actions');
  await page.goto('/profiles');
  await page.getByText('website', { exact: true }).click();
  await expect(page.getByRole('region', { name: 'Features', exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  for (const name of ['About', 'Features']) {
    const group = page.getByRole('region', { name, exact: true });
    await group.scrollIntoViewIfNeeded();
    const heading = await group.getByRole('heading', { name, exact: true }).boundingBox();
    const action = await group.getByRole('button', { name: /^Stop managing all:/u }).boundingBox();
    const description = await group.locator('p').first().boundingBox();
    if (heading === null || action === null || description === null) {
      throw new Error(`${name} needs a heading, action, and description`);
    }
    expect(action.x, `${name}: action beside heading`).toBeGreaterThanOrEqual(heading.x + heading.width);
    expect(heading.y, `${name}: heading within action's row`).toBeGreaterThanOrEqual(action.y);
    expect(heading.y + heading.height, `${name}: heading within action's row`).toBeLessThanOrEqual(
      action.y + action.height,
    );
    expect(description.y, `${name}: description below action`).toBeGreaterThanOrEqual(action.y + action.height);
    expect(description.x, `${name}: description aligned with heading`).toBe(heading.x);
    expect(action.height, `${name}: touch target`).toBeGreaterThanOrEqual(44);
  }
});

async function expectTapsAcross44px(page: Page, checkbox: Locator): Promise<void> {
  await expect(checkbox).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const offsetsThatMiss = await checkbox.evaluate((element) => {
    element.scrollIntoView({ block: 'center' });
    const box = element.getBoundingClientRect();
    const centerX = box.left + box.width / 2;
    const centerY = box.top + box.height / 2;
    return [
      [-20, 0],
      [20, 0],
      [0, -20],
      [0, 20],
    ]
      .filter(
        ([offsetX = 0, offsetY = 0]) => document.elementFromPoint(centerX + offsetX, centerY + offsetY) !== element,
      )
      .map(([offsetX, offsetY]) => `${offsetX},${offsetY}`);
  });
  expect(offsetsThatMiss, "taps 20px from the box's center that miss it").toEqual([]);
}

test("a list entry's checkbox takes taps across a 44px target", async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('unfinished', { exact: true }).click();
  await page.getByRole('tab', { name: /^Labels/u }).click();
  const checkbox = page.getByRole('checkbox', { name: 'Select unfinished', exact: true });
  await expectTapsAcross44px(page, checkbox);
});

test('folder settings offer Save, Apply without edits, and Save and apply for all members', async ({ page }) => {
  await page.goto('/');
  for (const name of ['lunch/api', 'lunch/docs']) {
    await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
  }
  await newFolder(page);
  await openFolderProfiles(page);
  const dialog = page.getByRole('dialog', { name: 'Work', exact: true });
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  const apply = dialog.getByRole('button', { name: 'Apply', exact: true });
  const both = dialog.getByRole('button', { name: 'Save and apply', exact: true });
  await dialog.getByRole('combobox', { name: 'Add a profile' }).selectOption('base.yaml');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(apply).toBeDisabled();
  await expect(both).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
  for (const button of [apply, save, both]) {
    const offset = await button.evaluate((element) => {
      const label = element.querySelector('.pending-label > span[aria-hidden="false"]') ?? element;
      const range = document.createRange();
      range.selectNodeContents(label);
      const text = range.getBoundingClientRect();
      const control = element.getBoundingClientRect();
      return Math.abs((text.left + text.right) / 2 - (control.left + control.right) / 2);
    });
    expect(offset, 'button label centered').toBeLessThanOrEqual(1);
  }
  await save.click();
  await expect(dialog).not.toBeVisible();
  await expect(page).toHaveURL(/repotted\.test\/$/u);

  await openFolderProfiles(page);
  await expect(save).toBeDisabled();
  await expect(both).toBeDisabled();
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(page).toHaveURL(/\/batch$/u);
  for (const name of ['lunch/api', 'lunch/docs']) {
    await expect(page.getByRole('region', { name, exact: true })).toBeVisible();
  }

  await page.getByRole('link', { name: 'Repotted', exact: true }).click();
  await openFolderProfiles(page);
  await dialog.getByRole('combobox', { name: 'Add a profile' }).selectOption('teams/website.yaml');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await both.click();
  await expect(page).toHaveURL(/\/batch$/u);
  for (const name of ['lunch/api', 'lunch/docs']) {
    await expect(page.getByRole('region', { name, exact: true })).toBeVisible();
  }
  await page.getByRole('link', { name: 'Repotted', exact: true }).click();
  await openFolderProfiles(page);
  await expect(dialog.getByRole('button', { name: 'Remove teams/website', exact: true })).toBeVisible();
});

test('folder profiles only open move reviews when enabled', async ({ page }) => {
  await page.goto('/');
  await newFolder(page);
  await openFolderProfiles(page);
  const onMove = page.getByRole('checkbox', { name: 'Apply profiles and variables to repositories moved here' });
  await expect(onMove).not.toBeChecked();
  await page.getByRole('combobox', { name: 'Add a profile' }).selectOption('base.yaml');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Select lunch/api', exact: true }).check();
  await page.getByRole('combobox', { name: 'Move to a folder' }).selectOption('Work');
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(page).toHaveURL(/repotted\.test\/$/u);

  await openFolderProfiles(page);
  await onMove.check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/repotted\.test\/$/u);
  await page.getByRole('button', { name: /^infra /u }).click();
  await page.getByRole('combobox', { name: 'Folder', exact: true }).selectOption('Work');
  await expect(page.getByRole('button', { name: 'Leave out Wiki, repository.has_wiki', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/apply$/u);

  await page.getByRole('link', { name: 'Repotted', exact: true }).click();
  // Only new arrivals are reviewed, even with an existing member selected.
  for (const name of ['lunch/api', 'lunch/docs', 'lunch/mobile']) {
    await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
  }
  await page.getByRole('combobox', { name: 'Move to a folder' }).selectOption('Work');
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(page.getByRole('region', { name: 'All repositories', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/batch$/u);
  await expect(page.getByRole('region', { name: 'lunch/docs', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'lunch/mobile', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'lunch/api', exact: true })).toHaveCount(0);
});

test('folder tags add profiles immediately and reopen their ordered list', async ({ page }) => {
  await page.goto('/');
  await newFolder(page);
  const folder = page.getByRole('region', { name: 'Work', exact: true });
  const add = folder.getByLabel('Add a profile to Work', { exact: true });
  await add.click();
  await expect(folder.getByRole('button', { name: /^definitions\//u })).toHaveCount(0);
  await folder.getByRole('button', { name: 'base', exact: true }).click();
  const tags = folder.getByRole('button', { name: 'Profiles for Work: base', exact: true });
  await expect(tags).toBeVisible();
  await expect(add).toBeFocused();
  await expect(page).toHaveURL(/repotted\.test\/$/u);

  await add.click();
  await expect(folder.getByRole('button', { name: 'base', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(add).toBeFocused();
  await tags.click();
  const dialog = page.getByRole('dialog', { name: 'Work', exact: true });
  await expect(dialog.getByRole('option', { name: /^definitions\//u })).toHaveCount(0);
  await expect(dialog.getByText('base', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Save and apply' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(tags).toBeFocused();
  await page.reload();
  await expect(tags).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await tags.click();
  await dialog.getByRole('button', { name: 'Remove base', exact: true }).click();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(add).toBeFocused();
  await expect
    .poll(() =>
      folder
        .locator('.folder-profiles')
        .evaluate(
          (element) =>
            element.getBoundingClientRect().width -
            (element.querySelector('summary')?.getBoundingClientRect().width ?? 0),
        ),
    )
    .toBe(0);
});

test('folder profiles collapse and expand on resize while keeping one header row', async ({ page }) => {
  await page.goto('/');
  for (const name of ['lunch/docs', 'lunch/mobile']) {
    await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
  }
  await newFolder(page, 'Personal Configs');
  const folder = page.getByRole('region', { name: 'Personal Configs', exact: true });
  const add = folder.getByLabel('Add a profile to Personal Configs', { exact: true });
  for (const name of ['base', 'teams/website']) {
    await add.click();
    await folder.getByRole('button', { name, exact: true }).click();
  }
  const tags = folder.getByRole('button', { name: 'Profiles for Personal Configs: base, teams/website', exact: true });
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(tags.getByText('2 profiles', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(tags.getByText('base', { exact: true })).toBeVisible();
  await expect(tags.getByText('website', { exact: true })).toBeVisible();

  await page.setViewportSize({ width: 667, height: 844 });
  const changedMetrics = await page.addStyleTag({ content: '.folder-profile-names .tag { letter-spacing: 0.3px; }' });
  await expect
    .poll(() =>
      tags.locator('.folder-profile-names').evaluate((element) => {
        const label = element.getBoundingClientRect();
        const control = element.parentElement?.getBoundingClientRect();
        return (
          getComputedStyle(element).visibility === 'visible' &&
          control !== undefined &&
          label.left >= control.left &&
          label.right <= control.right
        );
      }),
    )
    .toBe(true);
  await changedMetrics.evaluate((element) => {
    element.parentNode?.removeChild(element);
  });

  for (const width of [768, 800]) {
    await page.setViewportSize({ width, height: 900 });
    await folder.getByRole('checkbox', { name: 'Select lunch/docs', exact: true }).check();
    await expect
      .poll(() =>
        tags.evaluate((element) => {
          const control = element.getBoundingClientRect();
          return [...element.children]
            .filter((child) => {
              const style = getComputedStyle(child);
              return style.visibility === 'visible' && style.display !== 'none';
            })
            .every((child) => {
              const content = child.getBoundingClientRect();
              return content.left >= control.left && content.right <= control.right;
            });
        }),
      )
      .toBe(true);
    await folder.getByRole('checkbox', { name: 'Select lunch/docs', exact: true }).uncheck();
  }
  await page.setViewportSize({ width: 390, height: 844 });

  for (const name of ['shared-api', 'shared-web']) {
    await add.click();
    await folder.getByRole('button', { name, exact: true }).click();
  }
  const count = folder.getByRole('button', { name: /^Profiles for Personal Configs:/u });
  await expect(count.getByText('4 profiles', { exact: true })).toBeVisible();
  for (const width of [320, 375, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const boxes = await folder.locator('.folder-heading > *').evaluateAll((elements) =>
      elements.map((element) => {
        const box = element.getBoundingClientRect();
        return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, height: box.height };
      }),
    );
    for (const box of boxes) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
      expect(box.height).toBe(44);
      expect(box.top).toBe(boxes[0]?.top);
    }
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width);
    await expect(add).toBeVisible();
  }
  await count.click();
  const dialog = page.getByRole('dialog', { name: 'Personal Configs', exact: true });
  await expect(dialog.locator('.layer-name > span:first-child')).toHaveText([
    'base',
    'teams/website',
    'shared-api',
    'shared-web',
  ]);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(count).toBeFocused();

  const menu = folder.getByLabel('Edit Personal Configs', { exact: true });
  await menu.click();
  await folder.getByRole('button', { name: 'Select all in Personal Configs', exact: true }).click();
  await expect(folder.getByRole('checkbox', { name: 'Select lunch/docs', exact: true })).toBeChecked();
  await expect(folder.getByRole('checkbox', { name: 'Select lunch/mobile', exact: true })).toBeChecked();
  await expect(menu).toBeFocused();
  await menu.click();
  await folder.getByRole('button', { name: 'Deselect all in Personal Configs', exact: true }).click();
  await expect(folder.getByRole('checkbox', { name: 'Select lunch/docs', exact: true })).not.toBeChecked();
  await expect(folder.getByRole('checkbox', { name: 'Select lunch/mobile', exact: true })).not.toBeChecked();
  await menu.click();
  await folder.getByRole('button', { name: 'Select all in Personal Configs', exact: true }).focus();
  await page.setViewportSize({ width: 900, height: 900 });
  await expect(menu).toBeFocused();
  await expect(folder.locator('.folder-menu')).toHaveJSProperty('open', false);
  await folder.getByRole('button', { name: 'Select all in Personal Configs', exact: true }).focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(menu).toBeFocused();
});

test('folder profiles save and open a review for an existing repository', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('checkbox', { name: 'Select lunch/infra', exact: true }).check();
  await newFolder(page);
  await openFolderProfiles(page);
  const review = page.getByRole('button', { name: 'Save and apply', exact: true });
  await expect(review).toBeDisabled();
  await page.getByRole('combobox', { name: 'Add a profile' }).selectOption('base.yaml');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await review.click();

  await expect(page).toHaveURL(/\/apply$/u);
  await expect(page.getByRole('button', { name: 'Leave out Wiki, repository.has_wiki', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Repotted', exact: true }).click();
  await openFolderProfiles(page);
  await expect(page.getByRole('dialog').getByText('base', { exact: true })).toBeVisible();
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`a control that is off looks off, under the pointer too, in the ${colorScheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto('/profiles');
    await page.getByRole('heading', { name: 'Profiles', exact: true }).waitFor();
    const filled = ['button', 'button button-primary', 'button button-danger'];
    const withAriaDisabled = [...filled, 'button button-quiet', 'menu-item'];
    const names = [...withAriaDisabled, 'link', 'row'];
    await page.evaluate((classes) => {
      document.body.innerHTML = classes
        .map(
          (name) => `<button class="${name}" data-state="on">${name}</button>
            <button class="${name}" data-state="disabled" disabled>${name}</button>
            <button class="${name}" data-state="aria-disabled" aria-disabled="true">${name}</button>`,
        )
        .join('');
    }, names);
    const control = (name: string, state: string): Locator =>
      page.locator(`button[class="${name}"][data-state="${state}"]`);
    const look = (name: string, state: string): Promise<Record<string, string>> =>
      control(name, state).evaluate((element) => {
        const { color, backgroundColor, borderColor, filter, textDecorationLine, cursor } = getComputedStyle(element);
        return { color, backgroundColor, borderColor, filter, textDecorationLine, cursor };
      });
    for (const name of names) {
      const on = await look(name, 'on');
      if (name !== 'link') {
        await control(name, 'on').hover();
        expect(await look(name, 'on'), `${name} on, under the pointer`).not.toEqual(on);
      }
      const off = await look(name, 'disabled');
      expect(off['color'], name).not.toBe(on['color']);
      expect(off['cursor'], name).toBe('default');
      if (filled.includes(name)) {
        expect(off, `${name} beside a plain button`).toEqual(await look('button', 'disabled'));
      }
      for (const state of withAriaDisabled.includes(name) ? ['disabled', 'aria-disabled'] : ['disabled']) {
        expect(await look(name, state), `${name} ${state}`).toEqual(off);
        await control(name, state).hover();
        expect(await look(name, state), `${name} ${state} under the pointer`).toEqual(off);
      }
    }
  });
}

for (const [state, path] of [
  ['', '/'],
  [' beside queued applies', '/?queued-applies'],
] as const) {
  test(`the header keeps to one row${state}`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('link', { name: 'Repotted' })).toBeVisible();
    await expect(page.locator('.queue-menu')).toHaveCount(state === '' ? 0 : 1);
    await page.evaluate(() => document.fonts.ready);
    const middles = await page.evaluate(() =>
      [...document.querySelectorAll('.shell-bar > :not(.shell-bar-end), .shell-bar-end > :not(.visually-hidden)')].map(
        (part) => {
          const box = part.getBoundingClientRect();
          return Math.round(box.top + box.height / 2);
        },
      ),
    );
    expect(middles.length, 'parts of the bar').toBeGreaterThan(1);
    for (const middle of middles) {
      expect(Math.abs(middle - (middles[0] ?? 0)), "distance from the first part's line").toBeLessThanOrEqual(2);
    }
  });
}

test("a folder's profiles and a reusable item are at least 44px tall to the touch", async ({ page }) => {
  await page.goto('/');
  await newFolder(page);
  await openFolderProfiles(page);
  await page.getByRole('combobox', { name: 'Add a profile' }).selectOption('base.yaml');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  const heightOf = async (locator: Locator): Promise<number> => {
    await expect(locator).toBeVisible();
    return (await locator.boundingBox())?.height ?? 0;
  };
  expect(await heightOf(page.locator('.folder-profile-tags'))).toBeGreaterThanOrEqual(44);
  expect(await heightOf(page.locator('.folder-profile-plus'))).toBeGreaterThanOrEqual(44);

  await page.goto('/rulesets');
  expect(await heightOf(page.getByRole('link', { name: /Main Branch Used by 2 profiles/u }))).toBeGreaterThanOrEqual(
    44,
  );
});

test('a button at work shows the progress cursor, and groups and small headings have no browser frame or space', async ({
  page,
}) => {
  await page.goto('/profiles');
  await page.getByRole('heading', { name: 'Profiles', exact: true }).waitFor();
  await page.evaluate(() => {
    document.body.innerHTML = `<button class="button" aria-disabled="true" aria-busy="true">Saving</button>
      <fieldset class="settings-group"><legend>Ownership</legend></fieldset><h3>Own profiles</h3>`;
  });
  await expect(page.locator('button')).toHaveCSS('cursor', 'progress');
  await expect(page.locator('fieldset')).toHaveCSS('border-top-width', '0px');
  await expect(page.locator('fieldset')).toHaveCSS('padding-left', '0px');
  await expect(page.locator('h3')).toHaveCSS('margin-top', '0px');
});

test("a repository's checkbox takes taps across a 44px target", async ({ page }) => {
  await page.goto('/');
  const checkbox = page.getByRole('checkbox', { name: 'Select lunch/api' });
  await expectTapsAcross44px(page, checkbox);
});

test("a repository's link to GitHub is clear of its name and tags, and leaves the row as it is", async ({
  page,
  context,
}) => {
  await page.goto('/');
  for (const name of ['lunch/api', longestRepository, 'trae/claude-plugins']) {
    const row = repositoryRow(page, name);
    const link = row.getByRole('link', { name: `Open ${name} on GitHub in a new tab`, exact: true });
    await expect(link).toHaveAttribute('href', `https://github.com/${name}`);
    await expectTapsAcross44px(page, link);
    const textUnderLink = await row.evaluate((element) => {
      const target = element.querySelector('.github-link')?.getBoundingClientRect() ?? new DOMRect();
      return [...element.querySelectorAll('.row-name > *, .tag, .pill')]
        .filter((text) =>
          [...text.getClientRects()].some(
            (box) =>
              box.right > target.left && box.left < target.right && box.bottom > target.top && box.top < target.bottom,
          ),
        )
        .map((text) => text.textContent);
    });
    expect(textUnderLink, `${name}: under its link`).toEqual([]);

    const newTab = context.waitForEvent('page');
    await link.click();
    await (await newTab).close();
    await expect(row.locator('button.row')).toHaveAttribute('aria-pressed', 'false');
    await expect(row.getByRole('checkbox')).not.toBeChecked();
  }
});

test("a panel beside the list on a small tablet leaves a row's name a line of its own", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await keepFolders(page, [{ name: 'Work', repositories: ['lunch/api'] }]);
  const row = repositoryRow(page, 'lunch/docs');
  await row.locator('button.row').click();
  await expect(page.locator('.page-with-panel')).toBeVisible();
  const name = await row.locator('.row-name').boundingBox();
  const tags = await row.locator('.tags').boundingBox();
  expect(tags?.y).toBeGreaterThanOrEqual((name?.y ?? Infinity) + (name?.height ?? 0));
});

test('a batch shows labels and the affected repositories, keeping the confirmation in step with exclusions', async ({
  page,
}) => {
  await page.goto('/');
  for (const name of ['lunch/app', longestRepository, 'lunch/api']) {
    await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
  }
  const selected = page.getByRole('complementary', { name: 'Selected repositories' });
  await selected.getByRole('combobox', { name: 'Apply a profile to them' }).selectOption({ label: 'base' });
  await selected.getByRole('button', { name: 'Review apply' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Apply to several repositories');
  await expect(page.locator('.page-heading').getByText('base', { exact: true })).toBeVisible();

  const all = page.getByRole('region', { name: 'All repositories', exact: true });
  const wiki = all.getByRole('list', { name: 'Repositories affected by Wiki', exact: true });
  await expect(all.getByText('Wiki', { exact: true })).toBeVisible();
  await expect(all).not.toContainText('repository.has_wiki');
  await expect(wiki.getByRole('listitem')).toHaveText([longestRepository, 'lunch/api', 'lunch/app']);
  expect(await page.evaluate(elementsPastViewportEdges), 'the batch and repository lists fit').toEqual([]);

  await page
    .getByRole('region', { name: 'lunch/app', exact: true })
    .getByRole('button', { name: 'Leave out Wiki, repository.has_wiki, for lunch/app', exact: true })
    .click();
  await expect(wiki.getByRole('listitem')).toHaveText([longestRepository, 'lunch/api']);
  await page.getByRole('checkbox', { name: `Apply to ${longestRepository} in this batch`, exact: true }).uncheck();
  await expect(wiki.getByRole('listitem')).toHaveText(['lunch/api']);
  await expect(
    page.getByRole('list', { name: 'Repositories to change', exact: true }).getByRole('listitem'),
  ).toHaveText(['lunch/api', 'lunch/app']);

  await all.getByRole('button', { name: 'Leave out Wiki everywhere', exact: true }).click();
  await expect(wiki).toHaveCount(0);
  await all.getByRole('button', { name: 'Put back Wiki everywhere', exact: true }).click();
  await expect(wiki.getByRole('listitem')).toHaveText(['lunch/api', 'lunch/app']);
  await page.getByRole('button', { name: 'Apply to 2 repositories', exact: true }).click();

  const confirmation = page.getByRole('dialog', { name: 'Apply to 2 repositories?' });
  await expect(confirmation.getByRole('listitem')).toHaveText(['lunch/api', 'lunch/app']);
  await expect(confirmation.getByRole('button', { name: 'Cancel' })).toBeFocused();
  expect(await page.evaluate(elementsPastViewportEdges), 'the confirmation fits').toEqual([]);
  await confirmation.getByRole('button', { name: 'Apply now', exact: true }).click();
  await expect(page.getByText('1 repository is still in the batch.', { exact: true })).toBeVisible();
});

test('a batch links each repository to GitHub, in the review and beside how it ended', async ({ page }) => {
  await page.goto('/');
  for (const name of ['lunch/api', longestRepository]) {
    await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
  }
  const selected = page.getByRole('complementary', { name: 'Selected repositories' });
  await selected.getByRole('combobox', { name: 'Apply a profile to them' }).selectOption({ label: 'base' });
  await selected.getByRole('button', { name: 'Review apply' }).click();
  const linkTo = (name: string): Locator =>
    page.getByRole('link', { name: `Open ${name} on GitHub in a new tab`, exact: true });
  for (const name of ['lunch/api', longestRepository]) {
    await expect(page.getByRole('region', { name, exact: true }).locator(linkTo(name))).toHaveAttribute(
      'href',
      `https://github.com/${name}`,
    );
    await expectTapsAcross44px(page, linkTo(name));
  }

  await page.getByRole('checkbox', { name: `Apply to ${longestRepository} in this batch`, exact: true }).uncheck();
  await page.getByRole('button', { name: 'Apply to 1 repository', exact: true }).click();
  await page.getByRole('button', { name: 'Apply now', exact: true }).click();
  const results = page.getByRole('list', { name: 'How each repository ended', exact: true });
  await expect(results.getByText('lunch/api', { exact: true })).toBeVisible();
  await expect(results.locator(linkTo('lunch/api'))).toBeVisible();
  await expectTapsAcross44px(page, results.locator(linkTo('lunch/api')));
  expect(await page.evaluate(elementsPastViewportEdges), 'the results fit').toEqual([]);
});

test('Go to it focuses the ruleset pattern that holds Save back', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('website', { exact: true }).click();
  await page.getByRole('tab', { name: /^Rulesets/u }).click();
  await page.getByRole('button', { name: 'New ruleset', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Main');
  await page
    .getByRole('group', { name: 'Include', exact: true })
    .getByRole('checkbox', { name: 'Branches by pattern' })
    .check();
  const pattern = page.getByRole('textbox', { name: 'Branch patterns', exact: true });
  await pattern.fill('release/*');

  await page.getByRole('button', { name: '1 thing to fix', exact: true }).click();
  await page.getByRole('button', { name: 'Go to it', exact: true }).click();

  await expect(pattern).toBeFocused();
  await page.getByRole('button', { name: 'Back to rulesets', exact: true }).click();
  await page.getByRole('tab', { name: /^Repository/u }).click();
  await page.getByRole('tab', { name: /^Rulesets/u }).click();
  await expect(page.getByRole('button', { name: 'New ruleset', exact: true })).toBeVisible();
});

test('a ruleset stays open under each name typed after the save that added it', async ({ page }) => {
  await page.goto('/profiles');
  // A save that repairs a profile leaves it open.
  await page.getByText('configuration', { exact: true }).click();
  await chooseOption(page, 'Wiki', 'On');
  await page.getByRole('button', { name: 'Remove invalid configuration', exact: true }).click();
  await page.getByRole('tab', { name: /^Rulesets/u }).click();
  await page.getByRole('button', { name: 'New ruleset', exact: true }).click();
  const name = page.getByRole('textbox', { name: 'Name', exact: true });
  await name.fill('Main');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Everything is saved.', { exact: true })).toBeVisible();

  await name.press('End');
  await name.pressSequentially(' branch');

  await expect(name).toHaveValue('Main branch');
  await expect(name).toBeFocused();
});

test('each option of a pull request or status check rule can be left to the repository, and fits', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('website', { exact: true }).click();
  await page.getByRole('tab', { name: /^Rulesets/u }).click();
  await page.getByRole('button', { name: 'New ruleset', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Main');
  await page.getByRole('checkbox', { name: /^Require a pull request before merging/u }).check();
  await page.getByRole('checkbox', { name: /^Require status checks to pass/u }).check();

  const codeOwners = page.getByRole('radiogroup', { name: 'Require review from code owners', exact: true });
  await expect(codeOwners.getByRole('radio', { checked: true })).toHaveCount(0);
  await chooseOption(page, 'Require review from code owners', 'Off');
  await chooseOption(page, 'Require branches to be up to date before merging', 'On');
  expect(await page.evaluate(elementsPastViewportEdges), 'the options fit').toEqual([]);

  await page.getByRole('button', { name: 'Leave Require review from code owners to GitHub', exact: true }).click();
  await expect(codeOwners.getByRole('radio', { checked: true })).toHaveCount(0);
});

test('an environment says above its form why it cannot be saved, and counts one minute as one', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('website', { exact: true }).click();
  await page.getByRole('tab', { name: /^Environments/u }).click();
  await page.getByRole('button', { name: 'New environment', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('production');
  await page.getByRole('textbox', { name: 'Wait timer, in minutes', exact: true }).fill('1');
  await chooseOption(page, 'Required reviewers', 'None');
  await chooseOption(page, 'Prevent self-review', 'On');
  const problem = page.getByRole('alert').filter({ hasText: 'Prevent self-review needs at least one' });
  await expect(problem).toBeVisible();

  await page.getByRole('button', { name: '1 thing to fix', exact: true }).click();
  await page.getByRole('button', { name: 'Go to it', exact: true }).click();
  await expect(problem).toBeFocused();

  await chooseOption(page, 'Prevent self-review', 'Off');
  await expect(problem).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to environments', exact: true }).click();
  await expect(page.getByRole('button', { name: /^production.*Waits 1 minute(?!s)/u })).toBeVisible();
});

test('Go to it focuses a bypass list whose mode no longer fits its target', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('website', { exact: true }).click();
  await page.getByRole('tab', { name: /^Rulesets/u }).click();
  await page.getByRole('button', { name: 'New ruleset', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Main');
  await page.getByRole('button', { name: 'Manage the bypass list', exact: true }).click();
  await page.getByText('Add bypass', { exact: true }).click();
  await page.getByRole('button', { name: 'Repository admin', exact: true }).click();
  await page.getByRole('combobox', { name: 'When Repository admin can bypass' }).selectOption('pull_request');
  await chooseOption(page, 'Applies to', 'Tags');

  await page.getByRole('button', { name: '1 thing to fix', exact: true }).click();
  await expect(page.getByRole('heading', { name: '1 thing to fix before you save' })).toBeVisible();
  expect(await page.evaluate(elementsPastViewportEdges), 'bypass list and save problems fit').toEqual([]);
  await page.getByRole('button', { name: 'Go to it', exact: true }).click();

  await expect(page.getByRole('region', { name: 'Bypass list', exact: true })).toBeFocused();
});

test('the bypass list keeps the keyboard in place as actors come and go', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('website', { exact: true }).click();
  await page.getByRole('tab', { name: /^Rulesets/u }).click();
  await page.getByRole('button', { name: 'New ruleset', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Main');
  await page.getByRole('button', { name: 'Manage the bypass list', exact: true }).click();
  const addBypass = page.getByText('Add bypass', { exact: true });
  await expect(addBypass).toBeFocused();

  for (const role of ['Repository admin', 'Maintain', 'Write']) {
    await addBypass.click();
    await page.getByRole('button', { name: role, exact: true }).click();
    await expect(addBypass).toBeFocused();
  }

  await page.getByRole('button', { name: 'Remove Maintain', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Select Write', exact: true })).toBeFocused();

  await page.getByRole('checkbox', { name: 'Select all', exact: true }).check();
  await page.locator('summary', { hasText: 'Set mode' }).click();
  await page.getByRole('button', { name: 'Exempt', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'When Write can bypass' })).toHaveValue('exempt');
  await expect(page.getByRole('combobox', { name: 'When Repository admin can bypass' })).toHaveValue('exempt');

  await page.getByRole('button', { name: 'Remove selected', exact: true }).click();
  await expect(addBypass).toBeFocused();

  await addBypass.click();
  await page.getByRole('button', { name: 'GitHub App…', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'GitHub App', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(addBypass).toBeFocused();
});

test('deleting an assigned profile names what it is taken off, then takes it off', async ({ page }) => {
  await page.goto('/');
  await assignBaseProfileWidely(page);
  await openPage(page, 'Profiles');
  await page.getByText('base', { exact: true }).click();
  await page.getByRole('button', { name: 'Delete profile', exact: true }).click();

  const dialog = page.getByRole('dialog', { name: 'Delete base?', exact: true });
  const sentence = 'This will unassign this profile from 24 repositories and 1 folder:';
  await expect(dialog.getByText(sentence, { exact: true })).toBeVisible();
  const users = dialog.getByRole('list', { name: sentence });
  await expect(users.getByRole('listitem')).toHaveCount(25);
  await expect(users.getByText('Folder Work, with 0 repositories', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  const remove = dialog.getByRole('button', { name: 'Unassign and delete', exact: true });
  await remove.scrollIntoViewIfNeeded();
  await expect(remove).toBeInViewport({ ratio: 1 });

  await remove.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'Select base', exact: true })).toHaveCount(0);
  const saved = await page.evaluate(() => [
    localStorage.getItem('repotted:repository-profiles'),
    localStorage.getItem('repotted:repository-folders'),
  ]);
  expect(saved.join(' ')).not.toContain('base.yaml');
});

test('saving a profile offers to apply the change where the repositories get it', async ({ page }) => {
  await page.goto('/profiles');
  await saveBaseWithSettings(page, { Projects: 'On' });
  const dialog = page.getByRole('dialog');
  await expect(page.getByText("base saved. There's nothing new to apply.", { exact: true })).toBeVisible();
  await expect(dialog).toHaveCount(0);

  await saveBaseWithSettings(page, { Wiki: 'On' });
  await expect(dialog.getByRole('heading', { name: 'Apply this change to 2 repositories?' })).toBeVisible();
  await expect(dialog.getByRole('listitem')).toHaveCount(2);
  await expect(dialog.getByRole('button', { name: 'Review apply', exact: true })).toBeFocused();
  await leaveSavedChangeUnapplied(page);
  await expect(page).toHaveURL('/profiles');

  await saveBaseWithSettings(page, { Wiki: 'Off' });
  await dialog.getByRole('button', { name: 'Review apply', exact: true }).click();
  await expect(page).toHaveURL('/batch');
});

test("a shared variable's new value is written where it is selected, and the header's queue confirms it", async ({
  page,
}) => {
  await page.goto('/variables?assigned-variables&definition=definitions%2Fvariable%2FAPPLE_TEAM_ID.yaml');
  await page.getByRole('textbox', { name: 'Value', exact: true }).waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event('hold-github')));
  await saveVariable(page, 'Z9Y8X7W6V5');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('status').filter({ hasText: 'Reading its values from GitHub…' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Not now', exact: true })).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Update repositories', exact: true })).toBeDisabled();

  await page.evaluate(() => window.dispatchEvent(new Event('release-github')));
  const app = dialog.getByRole('checkbox', { name: /^lunch\/app\s*Repository variable, from profile ios-app/u });
  const infra = dialog.getByRole('checkbox', { name: /^lunch\/infra\s*Repository variable, from folder Work/u });
  await expect(app).toBeChecked();
  await expect(infra).not.toBeChecked();
  await expect(dialog.getByRole('button', { name: 'Not now', exact: true })).toBeFocused();
  await expect(dialog.getByRole('checkbox', { name: /a-preview-environment-with-a-long-name/u })).toBeDisabled();

  await app.uncheck();
  await expect(dialog.getByRole('heading', { name: 'Update APPLE_TEAM_ID?', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Update repositories', exact: true })).toBeDisabled();
  await app.check();
  await infra.check();
  await infra.press('Enter');
  await expect(infra).toBeFocused();
  await dialog.getByRole('button', { name: 'Update 2 repositories', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('link', { name: /^APPLE_TEAM_ID/u })).toBeFocused();
  await expect(page.getByText('Applied to 2 repositories.', { exact: true })).toBeVisible();
});

test('saved draft problems offer navigation without an ineffective Reset', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('unfinished', { exact: true }).click();
  await page.getByRole('button', { name: '1 thing to fix', exact: true }).click();
  const problems = page.getByRole('region', { name: '1 thing to fix before you save', exact: true });

  await expect(problems.getByRole('button', { name: /^Reset/u })).toHaveCount(0);
  await expect(problems.getByText('Saved in a draft. Edit it or discard the draft.')).toBeVisible();
  await problems.getByRole('button', { name: 'Go to it', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Hex color', exact: true })).toBeFocused();
});

test('import waits for its file, then opens it unsaved on its page until Save', async ({ page }) => {
  await page.goto('/actions-policies');
  await page.evaluate(() => {
    const read = (file: File): Promise<string> => Blob.prototype.text.call(file);
    File.prototype.text = async function () {
      await new Promise<void>((resolve) => window.addEventListener('release-import', () => resolve(), { once: true }));
      return read(this);
    };
  });
  await importFile(
    page,
    'policy.yaml',
    'kind: actions-policy\nactions_policies: [{ name: Approved, enforcement: active }]\n',
  );
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toHaveAttribute('aria-busy', 'true');
  await page.evaluate(() => window.dispatchEvent(new Event('release-import')));
  await expect(page.getByRole('heading', { name: 'policy', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Actions policies', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Repository', exact: true })).toHaveCount(0);
  await expect(page.getByText('Not saved yet.', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'All Actions policies', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Discard this import?', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Stay', exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL('/actions-policies');
  await expect(page.getByRole('link', { name: /^policy Used by 0 profiles/u })).toBeVisible();
});

test('importing a profile with reusable items asks how to keep them', async ({ page }) => {
  await page.goto('/profiles');
  await importFile(
    page,
    'service.yaml',
    [
      'references: { rulesets: [../definitions/ruleset/Main.yaml, ../definitions/ruleset/tags.yaml] }',
      'bundled:',
      '  ../definitions/ruleset/Main.yaml: { kind: ruleset, rulesets: [{ name: Main, enforcement: disabled }] }',
      '  ../definitions/ruleset/tags.yaml: { kind: ruleset, rulesets: [{ name: Tags, enforcement: active }] }',
      '',
    ].join('\n'),
  );
  const dialog = page.getByRole('dialog', { name: 'Save its reusable items separately?' });
  const continuing = dialog.getByRole('button', { name: 'Continue', exact: true });
  await expect(dialog.getByRole('textbox')).toHaveValue('Main');
  await expect(continuing).toBeDisabled();
  // Typed a letter at a time, since the field must stay once the name is free.
  await dialog.getByRole('textbox').press('End');
  await dialog.getByRole('textbox').pressSequentially(' imported');
  await expect(dialog.getByRole('textbox')).toHaveValue('Main imported');
  await expect(continuing).toBeEnabled();
  await continuing.click();
  await expect(page.getByText(/^With 2 new reusable items/u)).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL('/profiles');
  await openPage(page, 'Rulesets');
  await expect(page.getByRole('link', { name: /^Main imported No type Used by 1 profile/u })).toBeVisible();
});

test('going back from the question about reusable items drops the import', async ({ page }) => {
  const dialog = page.getByRole('dialog', { name: 'Save its reusable items separately?' });
  await page.goto('/rulesets');
  await openPage(page, 'Profiles');
  await importFile(
    page,
    'service.yaml',
    'references: { rulesets: [./tags.yaml] }\nbundled:\n  ./tags.yaml: { kind: ruleset, rulesets: [{ name: Tags, enforcement: active }] }\n',
  );
  await expect(dialog).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Rulesets', exact: true })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await openPage(page, 'Profiles');
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

test('an import takes the keyboard, and drops the notice about its name once the name changes', async ({ page }) => {
  await page.goto('/profiles');
  await importFile(page, 'base.yaml', 'repository: { has_wiki: false }\n');
  await expect(page.getByRole('link', { name: 'All profiles', exact: true })).toBeFocused();
  const notice = page.locator('.import-page .notice-problem');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(notice).toHaveText(/^base\.yaml is already in/u);
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('base imported');
  await expect(notice).toHaveCount(0);
});

test('an import asks for no folder when its library has none', async ({ page }) => {
  await page.goto('/rulesets');
  await importFile(page, 'protect-main.yaml', 'kind: ruleset\nrulesets: [{ name: Main, enforcement: active }]\n');
  await expect(page.getByText('definitions/ruleset/protect-main.yaml', { exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Folder', exact: true })).toHaveCount(0);
});

test('an imported profile starts in no folder, and is offered those that hold profiles', async ({ page }) => {
  const folder = page.getByRole('combobox', { name: 'Folder', exact: true });
  await page.goto('/profiles');
  await importFile(page, 'service.yaml', 'repository: { has_wiki: false }\n');
  await expect(folder).toHaveValue('');
  await expect(folder.locator('option')).toHaveText(['None', 'teams']);
  await folder.selectOption('teams');
  await expect(page.getByText('teams/service.yaml', { exact: true })).toBeVisible();
});

test('a library offers its own folders, by their names in it', async ({ page }) => {
  await page.goto('/rulesets');
  await page.getByRole('button', { name: 'Import', exact: true }).waitFor();
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent('write-profile-file', {
        detail: {
          path: 'definitions/ruleset/release/Tags.yaml',
          text: 'kind: ruleset\nrulesets: [{ name: Tags, enforcement: active }]\n',
        },
      }),
    ),
  );
  await expect.poll(() => keptFilesUnder(page, '/profiles/browser/definitions/ruleset/release/Tags.yaml')).toBe(1);
  await page.reload();
  await importFile(
    page,
    'protect-main.yaml',
    'kind: ruleset\nrulesets: [{ name: Protect main, enforcement: active }]\n',
  );
  const folder = page.getByRole('combobox', { name: 'Folder', exact: true });
  await expect(folder.locator('option:checked')).toHaveText('None');
  await expect(folder.locator('option')).toHaveText(['None', 'release']);
});

test('an import file preselects how to keep its reusable items', async ({ page }) => {
  await page.goto('/profiles');
  await importFile(
    page,
    'service.yaml',
    'keep_bundled: inside\nreferences: { rulesets: [../definitions/ruleset/Main.yaml] }\nbundled:\n  ../definitions/ruleset/Main.yaml: { kind: ruleset, rulesets: [{ name: Main, enforcement: disabled }] }\n',
  );
  const dialog = page.getByRole('dialog', { name: 'Save its reusable items separately?' });
  const selectedByFile = dialog.getByText('Selected by the import file', { exact: true });
  await expect(dialog.getByRole('radio', { name: /^Keep in the profile/u })).toBeChecked();
  await expect(selectedByFile).toBeVisible();
  await dialog.getByRole('radio', { name: /^Save as reusable/u }).check();
  await expect(selectedByFile).toHaveCount(0);
  await dialog.getByRole('radio', { name: /^Keep in the profile/u }).check();
  await expect(selectedByFile).toBeVisible();
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByText('Not saved yet.', { exact: true })).toBeVisible();
  await expect(page.getByText(/new reusable item/u)).toHaveCount(0);
});

test('a problem with one way to keep reusable items leaves the other one open', async ({ page }) => {
  await page.goto('/profiles');
  await importFile(
    page,
    'service.yaml',
    [
      'keep_bundled: inside',
      'references: { rulesets: [./personal.yaml, "./a:b.yaml"] }',
      'bundled:',
      '  ./personal.yaml: { kind: ruleset, owner_type: user, rulesets: [{ name: Personal, enforcement: active }] }',
      '  "./a:b.yaml": { kind: ruleset, owner_type: organization, rulesets: [{ name: Team, enforcement: active }] }',
      '',
    ].join('\n'),
  );
  const dialog = page.getByRole('dialog', { name: 'Save its reusable items separately?' });
  const continuing = dialog.getByRole('button', { name: 'Continue', exact: true });
  const problem = dialog.getByRole('alert');
  await dialog.getByRole('radio', { name: /^Save as reusable/u }).check();
  await expect(problem).toBeVisible();
  await expect(continuing).toBeDisabled();
  await dialog.getByRole('radio', { name: /^Keep in the profile/u }).check();
  await expect(problem).toHaveCount(0);
  await continuing.click();
  await expect(problem).toHaveText("The profile's reusable definitions are for different owner types");
  await dialog.getByRole('radio', { name: /^Save as reusable/u }).check();
  await expect(problem).not.toHaveText(/different owner types/u);
});

test('a carried name a sync takes while the choice is open asks for another name', async ({ page }) => {
  await moveProfilesToGitHub(page);
  await page.evaluate(() => window.dispatchEvent(new Event('hold-config')));
  await page.getByRole('button', { name: 'Sync', exact: true }).click();
  await openPage(page, 'Profiles');
  await importFile(
    page,
    'service.yaml',
    'references: { rulesets: [../definitions/ruleset/Release.yaml] }\nbundled:\n  ../definitions/ruleset/Release.yaml: { kind: ruleset, rulesets: [{ name: Release, enforcement: active }] }\n',
  );
  const dialog = page.getByRole('dialog', { name: 'Save its reusable items separately?' });
  await expect(dialog.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled();
  await expect(dialog.getByRole('textbox')).toHaveCount(0);
  await page.evaluate(() => {
    window.dispatchEvent(
      new CustomEvent('push-config-file', {
        detail: {
          path: 'definitions/ruleset/Release.yaml',
          text: 'kind: ruleset\nrulesets: [{ name: Release, enforcement: evaluate }]\n',
        },
      }),
    );
    window.dispatchEvent(new Event('release-config'));
  });
  await expect(dialog.getByText('A different one has this name.', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled();
});

test('a carried name taken after the dialog opens asks for another name on Continue', async ({ page }) => {
  await page.goto('/profiles');
  await importFile(
    page,
    'service.yaml',
    'references: { rulesets: [../definitions/ruleset/Release.yaml] }\nbundled:\n  ../definitions/ruleset/Release.yaml: { kind: ruleset, rulesets: [{ name: Release, enforcement: active }] }\n',
  );
  const dialog = page.getByRole('dialog', { name: 'Save its reusable items separately?' });
  const continuing = dialog.getByRole('button', { name: 'Continue', exact: true });
  await expect(continuing).toBeEnabled();
  await expect(dialog.getByRole('textbox')).toHaveCount(0);
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent('write-profile-file', {
        detail: {
          path: 'definitions/ruleset/Release.yaml',
          text: 'kind: ruleset\nrulesets: [{ name: Release, enforcement: evaluate }]\n',
        },
      }),
    ),
  );
  await continuing.click();
  await expect(dialog.getByRole('textbox')).toHaveValue('Release');
  await expect(dialog.getByText('A different one has this name.', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(continuing).toBeDisabled();
  await dialog.getByRole('textbox').press('End');
  await dialog.getByRole('textbox').pressSequentially(' imported');
  await expect(continuing).toBeEnabled();
  await continuing.click();
  await expect(page.getByText('Not saved yet.', { exact: true })).toBeVisible();
});

test('a new reusable environment stays in the profile through a linked definition', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('shared-api', { exact: true }).click();
  await page.getByRole('tab', { name: 'Environments', exact: true }).click();
  const panel = page.getByRole('tabpanel');
  await expect(panel.getByRole('combobox', { name: 'Use a reusable environment', exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'New environment', exact: true }).click();
  await panel.getByRole('textbox', { name: 'Name', exact: true }).fill('staging');
  await panel.getByRole('textbox', { name: 'Wait timer, in minutes', exact: true }).fill('5');
  await panel.getByRole('checkbox', { name: /^Also save as a reusable environment/u }).check();
  await panel.getByRole('textbox', { name: 'Reusable definition name', exact: true }).fill('Staging deployment');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await save.click();
  await expect(save).toBeDisabled();
  await expect(panel.getByText('Staging deployment', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Show YAML', exact: true }).click();
  const yaml = page.getByRole('region', { name: 'shared-api as YAML', exact: true });
  await expect(yaml).toContainText('definitions/environment/Staging deployment.yaml');
  await expect(yaml).not.toContainText('wait_timer: 5');
  await panel.getByRole('button', { name: 'Back to environments', exact: true }).click();
  await panel.getByRole('button', { name: /staging.*Waits 5 minutes/u }).click();
  await expect(panel.getByRole('textbox', { name: 'Wait timer, in minutes', exact: true })).toHaveValue('5');
});

for (const [type, label] of [
  ['restrict_action_events', 'Restrict events'],
  ['restrict_actions_actors', 'Restrict actors'],
]) {
  test(`restoring the ${type} policy rule preserves its omitted allowlist`, async ({ page }) => {
    await page.goto('/actions-policies');
    await importFile(
      page,
      'partial-policy.yaml',
      `kind: actions-policy\nactions_policies: [{ name: Partial, rules: [{ type: ${type} }] }]\n`,
    );
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('link', { name: /^partial-policy /u }).click();
    const save = page.getByRole('button', { name: 'Save definition', exact: true });
    const rule = page.getByRole('checkbox', { name: new RegExp(`^${label}`, 'u') });
    await expect(save).toBeDisabled();
    await rule.uncheck();
    await expect(save).toBeEnabled();
    await rule.check();
    await expect(save).toBeDisabled();
  });
}

test('named Actions policies edit workflow rules and link alongside general settings', async ({ page }) => {
  await page.goto('/actions-policies?new');
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Release workflows');
  await page.getByRole('textbox', { name: /^Target name/u }).fill('Release');
  await page.getByRole('button', { name: 'Create definition', exact: true }).click();
  await chooseOption(page, 'Enforcement', 'Active');
  await chooseOption(page, 'Workflow targeting', 'Selected workflows');
  const save = page.getByRole('button', { name: /^Save(?: definition)?$/u });
  await expect(save).toBeDisabled();
  await page
    .getByRole('textbox', { name: 'Include workflow paths', exact: true })
    .fill('.github/workflows/release.yml');
  await page.getByRole('checkbox', { name: /^Restrict events/u }).check();
  await page.getByRole('textbox', { name: 'Allowed events', exact: true }).fill('release\nworkflow_dispatch');
  await page.getByRole('checkbox', { name: /^Restrict actors/u }).check();
  await page.getByRole('button', { name: 'Add actor', exact: true }).click();
  await expect(save).toBeDisabled();
  await page.getByRole('button', { name: '1 thing to fix', exact: true }).click();
  await page.getByRole('button', { name: 'Go to it', exact: true }).click();
  const actorId = page.getByRole('textbox', { name: 'Actor ID', exact: true });
  await expect(actorId).toBeFocused();
  await expect(actorId).toHaveAccessibleDescription("Enter the actor's numeric GitHub ID.");
  await expect(page.getByRole('textbox', { name: 'Allowed events', exact: true })).toHaveAttribute(
    'aria-invalid',
    'false',
  );
  await actorId.fill('1234');
  await save.click();
  await expect(page).toHaveURL('/actions-policies');
  await page.getByRole('link', { name: /^Release workflows /u }).click();
  await page.getByRole('button', { name: 'Show YAML', exact: true }).click();
  const yaml = page.getByRole('region', { name: 'Release workflows as YAML', exact: true });
  await expect(yaml).toContainText('actions_policies:');
  await expect(yaml).toContainText('restrict_action_events');
  await expect(yaml).toContainText('allowed_actors:');
  await page.goto('/profiles');
  await page.getByText('shared-api', { exact: true }).click();
  await page.getByRole('tab', { name: 'Actions policies', exact: true }).click();
  await page
    .getByRole('combobox', { name: 'Use a reusable Actions policy', exact: true })
    .selectOption('definitions/actions-policy/Release workflows.yaml');
  await save.click();
  await expect(save).toBeDisabled();
  const panel = page.getByRole('tabpanel');
  await expect(panel.getByRole('button', { name: /^Release active, 2 rules/u })).toBeVisible();
  await expect(panel.getByRole('button', { name: /^Approved active, 1 rule/u })).toBeVisible();
  await page.getByRole('tab', { name: 'Actions', exact: true }).click();
  await expect(page.getByRole('radiogroup', { name: 'Actions', exact: true })).toBeVisible();
});

test("a batch says that a profile's draft is left out of each repository", async ({ page }) => {
  await page.goto('/profiles');
  await page.getByRole('button', { name: 'Import', exact: true }).waitFor();
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent('write-profile-file', {
        detail: {
          path: 'drafted.yaml',
          text: 'repository: { has_wiki: false }\ndrafts: { repository: { has_projects: false } }\n',
        },
      }),
    ),
  );
  await expect.poll(() => keptFilesUnder(page, '/profiles/browser/drafted.yaml')).toBe(1);
  await page.goto('/');
  for (const name of ['lunch/app', 'lunch/api']) {
    await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
  }
  const selected = page.getByRole('complementary', { name: 'Selected repositories' });
  await selected.getByRole('combobox', { name: 'Apply a profile to them' }).selectOption({ label: 'drafted' });
  await selected.getByRole('button', { name: 'Review apply' }).click();

  for (const name of ['lunch/app', 'lunch/api']) {
    const notice = page.getByRole('region', { name, exact: true }).locator('.notice');
    await expect(notice.getByText("The profile's draft is left out. It holds:", { exact: true })).toBeVisible();
    await expect(notice.getByRole('listitem')).toHaveText(['“Projects” in Repository']);
  }
  expect(await page.evaluate(elementsPastViewportEdges), 'the notices fit').toEqual([]);
});

test('an environment says what Protected branches goes by, only once that is chosen', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('base', { exact: true }).click();
  await page.getByRole('tab', { name: /^Environments/u }).click();
  await page.getByRole('button', { name: 'New environment', exact: true }).click();
  const branches = page.getByRole('radiogroup', { name: 'Deployment branches', exact: true });
  await expect(branches).toHaveAccessibleDescription('');
  await chooseOption(page, 'Deployment branches', 'Protected branches');
  await expect(branches).toHaveAccessibleDescription(/no branch protection rules, every branch can deploy/u);
  await chooseOption(page, 'Deployment branches', 'Any branch');
  await expect(branches).toHaveAccessibleDescription('');
});

/** Whether the open tooltip leaves the row of the setting it explains in view. */
function isTooltipClearOfItsSetting(button: Element): boolean {
  const setting = button.closest('.setting-head')?.getBoundingClientRect();
  const tip = document.querySelector(':popover-open')?.getBoundingClientRect();
  return setting !== undefined && tip !== undefined && (tip.top >= setting.bottom || tip.bottom <= setting.top);
}

async function openActionsOfBase(page: Page): Promise<void> {
  await page.goto('/profiles');
  await page.getByText('base', { exact: true }).click();
  await page.getByRole('tab', { name: 'Actions', exact: true }).click();
}

test('a tooltip opens by tap under its setting, one at a time, and closes by a tap elsewhere', async ({ page }) => {
  await openActionsOfBase(page);
  const about = page.getByRole('button', { name: 'About Allowed actions', exact: true });
  const tip = page.getByText('blocks every action from outside your account');
  await expect(about).toHaveAccessibleDescription(/blocks every action from outside your account/u);
  await expect(tip).toBeHidden();
  await expectTapsAcross44px(page, about);

  await about.tap();
  await expect(tip).toBeInViewport({ ratio: 1 });
  expect(await about.evaluate(isTooltipClearOfItsSetting)).toBe(true);
  expect(await page.evaluate(elementsPastViewportEdges), 'elements past the edges').toEqual([]);

  await page.getByRole('button', { name: 'About Default permissions', exact: true }).tap();
  await expect(tip).toBeHidden();
  const next = page.getByText('the token workflows get can only read');
  await expect(next).toBeVisible();
  await page.getByRole('heading', { name: 'Policy', exact: true }).tap();
  await expect(next).toBeHidden();
});

test('a tooltip opens and closes from the keyboard, which stays on its button', async ({ page }) => {
  await openActionsOfBase(page);
  const about = page.getByRole('button', { name: 'About Allowed actions', exact: true });
  const tip = page.getByText('blocks every action from outside your account');
  await about.press('Enter');
  await expect(tip).toBeVisible();
  await expect(about).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await expect(about).toBeFocused();
  await about.press('Space');
  await expect(tip).toBeVisible();
  await about.press('Space');
  await expect(tip).toBeHidden();
});

test('a tooltip opens under a mouse, stays while the mouse is on its text, and a click keeps it open', async ({
  page,
}) => {
  await openActionsOfBase(page);
  const about = page.getByRole('button', { name: 'About Allowed actions', exact: true });
  const tip = page.getByText('blocks every action from outside your account');
  const elsewhere = page.getByRole('heading', { name: 'Workflow permissions', exact: true });
  await about.hover();
  await expect(tip).toBeVisible();
  await tip.hover();
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 800)));
  await expect(tip).toBeVisible();
  await elsewhere.hover();
  await expect(tip).toBeHidden();

  await about.hover();
  await expect(tip).toBeVisible();
  await about.click();
  await elsewhere.hover();
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 800)));
  await expect(tip).toBeVisible();
});

test('the tooltip of a setting taller than the screen still opens on the screen', async ({ page }) => {
  await page.goto('/profiles');
  await page.getByText('base', { exact: true }).click();
  await page.getByRole('tab', { name: /^Rulesets/u }).click();
  await page.getByRole('button', { name: 'New ruleset', exact: true }).click();
  await page.getByRole('checkbox', { name: /^Require status checks to pass/u }).check();
  const manyChecks = Array.from({ length: 60 }, (_, index) => `check ${index}`);
  await page.getByRole('textbox', { name: 'Status checks', exact: true }).fill(manyChecks.join('\n'));
  const about = page.getByRole('button', { name: 'About Status checks', exact: true });
  await about.evaluate((element) => {
    element.closest('.setting-head')?.scrollIntoView({ block: 'start' });
  });
  const roomOverSetting = await about.evaluate(
    (element) => element.closest('.setting-head')?.getBoundingClientRect().top,
  );
  expect(roomOverSetting, 'room over the setting').toBeLessThan(80);
  await about.tap();
  await expect(page.getByText("type the job's name, not the workflow's")).toBeInViewport({ ratio: 1 });
});
