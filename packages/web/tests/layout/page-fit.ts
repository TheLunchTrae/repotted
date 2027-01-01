import { expect, type Locator, type Page } from '@playwright/test';

export function elementsPastViewportEdges(): string[] {
  const width = document.documentElement.clientWidth;
  const found: string[] = [];
  const report = (element: Element, problem: string): void => {
    const name = (element.getAttribute('aria-label') ?? element.textContent).trim().slice(0, 40);
    found.push(`<${element.localName} class="${element.getAttribute('class') ?? ''}"> ${name} ${problem}`);
  };
  for (const element of document.body.querySelectorAll('*')) {
    if (
      element.scrollWidth > element.clientWidth + 1 &&
      ['auto', 'scroll'].includes(getComputedStyle(element).overflowX) &&
      !element.matches('.code, .guide-code, textarea') &&
      element.checkVisibility({ visibilityProperty: true })
    ) {
      report(element, `is ${element.clientWidth} wide, and what it holds ${element.scrollWidth}`);
    }
    const box = element.getBoundingClientRect();
    if (
      box.width === 0 ||
      (box.right <= width + 1 && box.left >= -1) ||
      !element.checkVisibility({ visibilityProperty: true })
    ) {
      continue;
    }
    // The page itself doesn't count: clipping it hides what sticks out rather than fitting it.
    let held = false;
    for (
      let parent = element.parentElement;
      parent !== document.body && parent !== null && !held;
      parent = parent.parentElement
    ) {
      held = getComputedStyle(parent).overflowX !== 'visible';
    }
    if (!held) {
      report(element, `spans ${Math.round(box.left)} to ${Math.round(box.right)}`);
    }
  }
  return found;
}

export async function expectHeaderInViewOnceScrolled(page: Page): Promise<void> {
  const header = page.getByRole('banner');
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 0, height: 480 });
  await page.evaluate(() => {
    scrollTo(0, document.documentElement.scrollHeight);
  });
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await expect(header).toBeInViewport({ ratio: 1 });
}

export async function boxOf(locator: Locator): Promise<{ readonly top: number; readonly bottom: number }> {
  return locator.evaluate((element) => {
    const { top, bottom } = element.getBoundingClientRect();
    return { top, bottom };
  });
}
