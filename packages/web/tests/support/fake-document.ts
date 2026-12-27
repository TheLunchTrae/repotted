import { vi } from 'vitest';

/** An element or a text, with what Preact needs of it to draw a page: no styles and no layout. */
export class FakeNode {
  readonly nodeType: number;
  readonly localName: string;
  readonly data: string;
  readonly attributes = new Map<string, string>();
  readonly style = { getPropertyValue: () => '', setProperty: () => undefined, removeProperty: () => undefined };
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];
  readonly #listeners = new Map<
    string,
    { readonly type: string; readonly listener: (this: FakeNode, event: unknown) => void }
  >();

  constructor(name: string, text?: string) {
    this.nodeType = text === undefined ? 1 : 3;
    this.localName = name;
    this.data = text ?? '';
  }

  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null;
  }

  get nextSibling(): FakeNode | null {
    const siblings = this.parentNode?.childNodes ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }

  get classes(): readonly string[] {
    return (this.attributes.get('class') ?? '').split(' ');
  }

  get text(): string {
    return this.data + this.childNodes.map((child) => child.text).join('');
  }

  insertBefore(child: FakeNode, before: FakeNode | null): FakeNode {
    child.parentNode?.removeChild(child);
    const place = before === null ? this.childNodes.length : this.childNodes.indexOf(before);
    this.childNodes.splice(place, 0, child);
    child.parentNode = this;
    return child;
  }

  removeChild(child: FakeNode): FakeNode {
    this.childNodes = this.childNodes.filter((other) => other !== child);
    child.parentNode = null;
    return child;
  }

  remove(): void {
    this.parentNode?.removeChild(this);
  }

  setAttribute(name: string, value: unknown): void {
    this.attributes.set(name, String(value));
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  addEventListener(type: string, listener: (this: FakeNode, event: unknown) => void): undefined {
    this.#listeners.set(type.toLowerCase(), { type, listener });
    return undefined;
  }

  /** Hands an event to what listens for it here. Nothing bubbles, so it goes to the element with the listener. */
  fire(type: string, event: Readonly<Record<string, unknown>> = {}): void {
    const listening = this.#listeners.get(type);
    if (listening === undefined) {
      throw new Error(`Nothing listens for ${type} on this ${this.localName}.`);
    }
    listening.listener.call(this, {
      currentTarget: this,
      preventDefault: () => undefined,
      ...event,
      type: listening.type,
    });
  }

  getBoundingClientRect(): Readonly<Record<'top' | 'bottom' | 'height', number>> {
    return { top: 0, bottom: 0, height: 0 };
  }

  /** Of a dialog, which a browser also closes as its form is sent. */
  open = false;

  showModal(): void {
    this.open = true;
  }

  focus(): void {
    Reflect.set(document, 'activeElement', this);
  }

  get nextElementSibling(): FakeNode | null {
    const sibling = this.nextSibling;
    return sibling === null || sibling.nodeType === 1 ? sibling : sibling.nextElementSibling;
  }

  closest(name: string): FakeNode | null {
    return this.localName === name ? this : (this.parentNode?.closest(name) ?? null);
  }

  removeEventListener(): undefined {
    return undefined;
  }

  contains(node: FakeNode | null): boolean {
    return node !== null && (node === this || this.contains(node.parentNode));
  }

  /** Finds by an element's name alone, and nothing for any other selector. */
  querySelector(name: string): FakeNode | null {
    return this.all((element) => element.localName === name)[0] ?? null;
  }

  /** Every element in it for which `matches` holds, in the page's order. */
  all(matches: (element: FakeNode) => boolean): FakeNode[] {
    return this.childNodes.flatMap((child) => [...(matches(child) ? [child] : []), ...child.all(matches)]);
  }
}

/** Until `vi.unstubAllGlobals`, a page to draw on where nothing has a size. Returns its body. */
export function stubDocument(): FakeNode {
  const body = new FakeNode('body');
  const listeners = { addEventListener: () => undefined, removeEventListener: () => undefined };
  vi.stubGlobal('document', {
    ...listeners,
    body,
    activeElement: null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElementNS: (_namespace: string, name: string) => new FakeNode(name),
    createTextNode: (text: string) => new FakeNode('#text', text),
  });
  vi.stubGlobal('window', listeners);
  vi.stubGlobal('addEventListener', listeners.addEventListener);
  vi.stubGlobal('removeEventListener', listeners.removeEventListener);
  vi.stubGlobal('getComputedStyle', () => ({ bottom: '0px' }));
  vi.stubGlobal('matchMedia', () => ({ ...listeners, matches: false }));
  const observer = function () {
    return { observe: () => undefined, disconnect: () => undefined };
  };
  vi.stubGlobal('ResizeObserver', observer);
  vi.stubGlobal('MutationObserver', observer);
  return body;
}
