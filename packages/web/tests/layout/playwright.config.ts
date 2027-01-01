import { defineConfig } from '@playwright/test';

// Each project is a touch screen that the web app and the docs must fit. Chromium comes from
// `playwright install chromium`, or from the path in CHROMIUM_PATH, for a
// machine that has its own.
const screens = {
  'small-phone': { width: 320, height: 568 },
  phone: { width: 375, height: 667 },
  'large-phone': { width: 390, height: 844 },
  'phone-landscape': { width: 667, height: 375 },
  tablet: { width: 768, height: 1024 },
};
const executablePath = process.env['CHROMIUM_PATH'];

// eslint-disable-next-line import/no-default-export -- Playwright reads the config from the module's default export
export default defineConfig({
  testDir: '../../..',
  testMatch: ['web/tests/layout/layout.spec.ts', 'docs/tests/layout/docs.spec.ts'],
  outputDir: '../../../../artifacts/web-layout',
  forbidOnly: process.env['CI'] !== undefined,
  use: {
    // The tests serve the sites at this address from memory; nothing reaches the network.
    baseURL: 'https://repotted.test',
    isMobile: true,
    hasTouch: true,
    screenshot: 'only-on-failure',
    ...(executablePath === undefined ? {} : { launchOptions: { executablePath } }),
  },
  projects: Object.entries(screens).map(([name, viewport]) => ({ name, use: { viewport } })),
});
