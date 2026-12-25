import { FakeGitHub } from '../../../core/tests/support/fake-github.js';

export class GitHubWithHeldRequests extends FakeGitHub {
  heldRequests = 0;
  #gate: PromiseWithResolvers<undefined> | undefined;

  hold(): void {
    this.#gate = Promise.withResolvers<undefined>();
  }

  async release(): Promise<void> {
    this.#gate?.resolve(undefined);
    this.#gate = undefined;
    // What waited lands over a few turns of the engine's own awaits.
    for (let turn = 0; turn < 50; turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  override async request(...args: Parameters<FakeGitHub['request']>): Promise<unknown> {
    if (this.#gate !== undefined) {
      this.heldRequests += 1;
      await this.#gate.promise;
    }
    return super.request(...args);
  }
}
