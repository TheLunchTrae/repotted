import { expect, test, vi } from 'vitest';

import { answered, FakeGitHub } from '../../../core/tests/support/fake-github.js';
import { VariablesOnGitHub } from '../../src/app/repositories/variables-on-github.js';

const path = 'GET /repos/lunch/app/actions/variables';

test('the variables on GitHub are read only when asked for, and only of the repository asked about', async () => {
  const github = new FakeGitHub({ variables: [{ name: 'TEAM', value: 't' }] });
  const request = vi.spyOn(github, 'request');
  const onGitHub = new VariablesOnGitHub(github, () => undefined);
  expect(onGitHub.of('lunch/app')).toBeUndefined();
  expect(request).not.toHaveBeenCalled();

  const reading = onGitHub.read('lunch/app');
  expect(onGitHub.of('Lunch/App')).toEqual({ kind: 'reading' });
  await reading;

  expect(onGitHub.of('lunch/app')).toEqual({ kind: 'read', variables: [{ name: 'TEAM', value: 't' }] });
  expect(onGitHub.of('lunch/api')).toBeUndefined();
});

test('a read that ends once the repository was left shows nothing', async () => {
  const onGitHub = new VariablesOnGitHub(new FakeGitHub(), () => undefined);
  const reading = onGitHub.read('lunch/app');
  onGitHub.close();
  await reading;

  expect(onGitHub.of('lunch/app')).toBeUndefined();
});

test('a refused read says why, and a refused sign-in goes to the sign-in page', async () => {
  const signedOut = vi.fn();
  const refused = new VariablesOnGitHub(new FakeGitHub().fail(path, answered(403, 'Forbidden')), signedOut);
  await refused.read('lunch/app');
  const read = refused.of('lunch/app');
  expect(read?.kind === 'failed' ? read.problem : undefined).toContain('Variables read');
  expect(signedOut).not.toHaveBeenCalled();

  const ended = new VariablesOnGitHub(new FakeGitHub().fail(path, answered(401, 'Bad credentials')), signedOut);
  await ended.read('lunch/app');
  expect(ended.of('lunch/app')?.kind).toBe('failed');
  expect(signedOut).toHaveBeenCalledOnce();
});
