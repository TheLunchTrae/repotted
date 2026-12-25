import { type GitHub, GitHubError } from './client.js';

export const readsAtOnceForOneRepository = 16;

const readLimits = new WeakMap<GitHub, number>();

/**
 * Sends the read now, to be awaited after others: its failure waits for that
 * turn, so the one that surfaces is the one reading in turn would meet. Where
 * `github` takes one GET at a time, the read is sent at its turn instead.
 */
export function begin<Value>(github: GitHub, read: () => Promise<Value>): () => Promise<Value> {
  if (readLimits.get(github) === 1) {
    return read;
  }
  const begun = read();
  begun.catch(() => undefined);
  return () => begun;
}

export async function readInOrder<Item, Value>(
  github: GitHub,
  items: readonly Item[],
  read: (item: Item) => Promise<Value>,
): Promise<Value[]> {
  const values: Value[] = [];
  for (const valueOf of items.map((item) => begin(github, () => read(item)))) {
    values.push(await valueOf());
  }
  return values;
}

/**
 * Gives `work` a GitHub with at most `limit` GETs open at a time, or fewer
 * where `github` itself has a lower limit. After a rate limit, or once `work`
 * has settled, no further GET is sent.
 */
export async function withReadLimit<Result>(
  github: GitHub,
  limit: number,
  work: (limited: GitHub) => Promise<Result>,
): Promise<Result> {
  const lowestLimit = Math.min(limit, readLimits.get(github) ?? limit);
  const waiting: (() => void)[] = [];
  let open = 0;
  let reasonToSendNoMore: Error | undefined;
  const limited: GitHub = {
    async request(method, path, body) {
      if (method !== 'GET') {
        return github.request(method, path, body);
      }
      if (open < lowestLimit) {
        open += 1;
      } else {
        await new Promise<void>((resolve) => {
          waiting.push(resolve);
        });
      }
      try {
        if (reasonToSendNoMore !== undefined) {
          throw reasonToSendNoMore;
        }
        return await github.request(method, path);
      } catch (error) {
        if (error instanceof GitHubError && error.rateLimited) {
          reasonToSendNoMore ??= error;
        }
        throw error;
      } finally {
        const startNext = waiting.shift();
        if (startNext === undefined) {
          open -= 1;
        } else {
          startNext();
        }
      }
    },
  };
  readLimits.set(limited, lowestLimit);
  try {
    return await work(limited);
  } finally {
    reasonToSendNoMore ??= new Error('Nothing waits for this read any more');
  }
}
