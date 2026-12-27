import { type JSX, render } from 'preact';
import { onTestFinished, vi } from 'vitest';

import { type FakeNode, stubDocument } from './fake-document.js';

export function pageDrawn(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve);
  });
}

/** Draws on a page where nothing has a size, and takes it away when the test ends. */
export function draw(element: JSX.Element, { masks = true }: { readonly masks?: boolean } = {}) {
  const body = stubDocument();
  vi.stubGlobal('CSS', { supports: () => masks });
  vi.stubGlobal('reportError', (error: unknown) => {
    throw error;
  });
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- Preact uses only what the fake has
  const parent = body as unknown as Element;
  onTestFinished(async () => {
    render(null, parent);
    // Preact runs effects up to 35 ms after it draws, and those of a page that is gone still name the document.
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    vi.unstubAllGlobals();
  });
  render(element, parent);
  const labeled = (label: string): FakeNode | undefined =>
    body.all((node) => node.attributes.get('aria-label') === label)[0];
  const press = async (label: string): Promise<void> => {
    const found = labeled(label) ?? body.all((node) => node.localName === 'button' && node.text === label)[0];
    if (found === undefined) {
      throw new Error(`There is no ${label} to press.`);
    }
    found.fire('click');
    await pageDrawn();
  };
  const fields = (): FakeNode[] => body.all((node) => node.localName === 'textarea');
  /** The label of each open field, which is what it is read out by. */
  const fieldNames = (): (string | undefined)[] =>
    fields().map(
      (field) =>
        body.all((node) => node.localName === 'label' && node.attributes.get('for') === field.attributes.get('id'))[0]
          ?.text,
    );
  const type = async (name: string, typed: string): Promise<void> => {
    fields()[fieldNames().indexOf(name)]?.fire('input', { currentTarget: { value: typed } });
    await pageDrawn();
  };
  return { body, labeled, press, fields, fieldNames, type };
}
