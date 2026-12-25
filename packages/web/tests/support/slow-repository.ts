import { FakeGitRepository } from '../../../core/tests/support/fake-git.js';

/** A config repository whose answers can be held back, or refused, from any moment on. */
export class SlowRepository extends FakeGitRepository {
  requests = 0;
  loseConnectionAfterNextCommit = false;
  beforeNextCommit: (() => unknown) | undefined;
  beforeAnsweringNextCommit: (() => unknown) | undefined;
  #held: PromiseWithResolvers<undefined> | undefined;
  #refusal: Error | undefined;
  #refusedMethod: string | undefined;

  hold(): void {
    this.#held = Promise.withResolvers<undefined>();
  }

  release(): void {
    this.#held?.resolve(undefined);
    this.#held = undefined;
  }

  /** `method` alone, such as the PATCH that ends a commit, or everything when it is left out. */
  refuse(refusal: Error | undefined, method?: string): void {
    this.#refusal = refusal;
    this.#refusedMethod = method;
  }

  override async request(...args: Parameters<FakeGitRepository['request']>): Promise<unknown> {
    this.requests += 1;
    await this.#held?.promise;
    if (this.#refusal !== undefined && (this.#refusedMethod ?? args[0]) === args[0]) {
      throw this.#refusal;
    }
    if (args[0] !== 'PATCH') {
      return super.request(...args);
    }
    const before = this.beforeNextCommit;
    this.beforeNextCommit = undefined;
    await before?.();
    const answer = await super.request(...args);
    const beforeAnswering = this.beforeAnsweringNextCommit;
    this.beforeAnsweringNextCommit = undefined;
    await beforeAnswering?.();
    if (this.loseConnectionAfterNextCommit) {
      this.loseConnectionAfterNextCommit = false;
      this.refuse(new Error("GitHub can't be reached."));
    }
    return answer;
  }
}
