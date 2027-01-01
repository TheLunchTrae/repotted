import type { Warning } from '@repotted/core';
import type { JSX } from 'preact';

import { sectionTitles } from '../../app/apply/comparison.js';
import { counted } from '../../app/counted.js';

export function asSentence(reason: string): string {
  return `${reason.charAt(0).toUpperCase()}${reason.slice(1)}${/[.?!]$/u.test(reason) ? '' : '.'}`;
}

function placeInWords({ section, key, field }: Warning): string {
  return [section === undefined ? undefined : sectionTitles[section], key, field]
    .filter((part) => part !== undefined)
    .join(' › ');
}

/** What GitHub doesn't offer the repository is no news, since nobody looks there for it. */
export function WhatWasNotRead({ warnings }: { readonly warnings: readonly Warning[] }): JSX.Element | null {
  const news = warnings.filter(({ cause }) => cause === 'refused' || cause === 'unloadable');
  return news.length === 0 ? null : (
    <details class="notice notice-drift">
      <summary>
        {counted(news.length, 'thing')} the repository has can't be shown here, so this apply leaves{' '}
        {news.length === 1 ? 'it' : 'them'} as {news.length === 1 ? 'it is' : 'they are'}
      </summary>
      <ul class="small">
        {news.map((warning, index) => (
          <li key={index}>
            <strong>{placeInWords(warning)}</strong>: {asSentence(warning.message)}
          </li>
        ))}
      </ul>
    </details>
  );
}
