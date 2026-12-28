import { z } from 'zod';

import { visibleText } from '../shared/visible-text.js';
import type { ConfigurationProblem } from './editing.js';

export class ProfileError extends Error {
  readonly problems: readonly ConfigurationProblem[];

  constructor(message: string, options?: ErrorOptions & { readonly problems?: readonly ConfigurationProblem[] }) {
    super(message, options);
    this.name = 'ProfileError';
    this.problems = options?.problems ?? [];
  }
}

/** On lines of their own, to which nothing the file holds can add one. */
export function problemsOnLines(error: z.ZodError): string {
  return z.prettifyError(
    new z.ZodError(error.issues.map((issue) => ({ ...issue, message: visibleText(issue.message) }))),
  );
}
