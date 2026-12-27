import type { ConfigurationProblem } from './editing.js';

export class ProfileError extends Error {
  readonly problems: readonly ConfigurationProblem[];

  constructor(message: string, options?: ErrorOptions & { readonly problems?: readonly ConfigurationProblem[] }) {
    super(message, options);
    this.name = 'ProfileError';
    this.problems = options?.problems ?? [];
  }
}
