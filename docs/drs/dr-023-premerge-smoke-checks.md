# DR-023: Pre-merge smoke checks

- **Status:** Active
- **Theme:** `#ContinuousIntegration`
- **Supersedes:** [DR-013](dr-013-continuous-integration.md)

## Context

The unit-only PR workflow could pass even when app compilation or a real
Supabase journey failed. Those failures blocked deployment, but they reached
`main` first.

## Decision

Run Vitest, lint, type-checking, and Playwright's `@pr-smoke` integration
subset on pull requests into `main`. Smoke scenarios use a fresh local
Supabase stack and have no deployment jobs or production credentials.
Choose scenarios that test capabilities a unit suite cannot, such as a
real migration, an app-to-database write or an MCP tool call. Keep the
complete `main` and deploy pipeline unchanged.

## Alternatives

| Option | Benefit | Cost |
| --- | --- | --- |
| Keep unit-only PR checks | Fastest feedback | Live application regressions are discovered after merging |
| Run all browser checks twice | Maximum pre-merge confidence | Makes every PR pay for the complete test and Lighthouse pipeline |
| Run focused PR smoke | Covers critical boundaries before merge | The smoke tags need to be kept representative |

## Consequences

Deployments stay gated by the full `main` workflow. PR reviewers get an
independent integration result and Playwright artifacts on failure.
