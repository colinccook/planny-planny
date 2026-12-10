import { defineConfig } from '@playwright/test';
import { defineBddConfig } from 'playwright-bdd';

// Two suites with different guarantees:
// - integration: real React app + real local Supabase container
// - component:   in-step HTML harnesses (page.setContent) — no backend
const integrationTestDir = defineBddConfig({
  features: 'tests/integration/features/**/*.feature',
  steps: [
    'tests/integration/steps/**/*.ts',
    // The shared `test` instance lives here. It must be discoverable by
    // bddgen so it knows which `base.extend()` produced the fixtures.
    'tests/support/fixtures.ts',
  ],
  outputDir: '.features-gen/integration',
});

const componentTestDir = defineBddConfig({
  features: 'tests/component/features/**/*.feature',
  steps: [
    'tests/component/steps/**/*.ts',
    'tests/support/fixtures.ts',
  ],
  outputDir: '.features-gen/component',
});

const mobileViewport = {
  browserName: 'chromium' as const,
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
};

export default defineConfig({
  retries: process.env.CI ? 1 : 0,
  reporter: 'html',
  use: {
    baseURL: 'http://127.0.0.1:5173',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    screenshot: 'only-on-failure',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'integration',
      testDir: integrationTestDir,
      // Route-based failure injection must see app requests before the PWA
      // worker handles them.
      use: { ...mobileViewport, serviceWorkers: 'block' },
    },
    {
      name: 'component',
      testDir: componentTestDir,
      use: mobileViewport,
    },
  ],
  // The Vite dev server is shared by both projects. Integration tests
  // additionally require a local Supabase stack (`supabase start`); component
  // tests only need the dev server (one harness uses `page.goto('/login')`
  // purely to obtain a real origin for `sessionStorage`).
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1',
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: !process.env.CI,
  },
});
