# DR-027: Rehearse the populated document upgrade before merge

- **Status:** Active
- **Theme:** `#ContinuousIntegration`
- **Extends:** [DR-023](dr-023-premerge-smoke-checks.md)

## Context

A fresh database can accept a migration that fails or silently changes values
when applied to an occupied database. The document rollout intentionally
remains compatible with the older web app and Edge Functions, which is not
exercised by an empty install alone.

## Decision

Keep the existing fresh-start and focused PR checks. In the PR integration
job, also seed a disposable local Supabase stack at the last pre-document
migration and apply pending migrations. Assert that representative rows,
nulls, links, legacy writes, and document writes survive. Run the existing
and new PR smoke journeys against that upgraded stack. The `main` deployment
gates and database-before-Edge-before-Pages order do not change.

## Alternatives

| Option | Benefit | Cost |
| --- | --- | --- |
| Only test a fresh install | Fast and already in CI | Misses data-dependent failures and compatibility regressions |
| Rehearse against a live copy in CI | More representative data | Copies private data into test infrastructure and needs hosted credentials |
| Synthetic pre-upgrade fixture | Repeatable, private, catches known compatibility cases | Not a substitute for a backup or checking lock duration on realistic volumes |

## Consequences

Keep synthetic upgrade fixtures free of credentials and production data.
The rehearsal command requires explicit opt-in to reset an expendable local
stack. Before merging an auto-deploying schema change, confirm a recoverable
hosted backup and the operating window; do not reset or downgrade the hosted
database for an app or Edge rollback.
