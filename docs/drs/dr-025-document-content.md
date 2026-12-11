# DR-025: Versioned Postgres documents for application content

- **Status:** Active
- **Theme:** `#DatabaseSchemas`
- **Supersedes:** [DR-009](dr-009-database-schemas.md)

## Context

Most new meal-planning features add descriptive fields. Turning each field into
a column makes releases depend on migrating every hosted row even when the new
value is optional. We still need Postgres to enforce relationships, row access,
and constraints, and to query calendar windows without scanning documents.

## Decision

Store descriptive fields for households, meals, ideas, ingredients, events,
weekday themes, to-dos, and meal status as per-row versioned JSONB documents.
Keep IDs, foreign keys, dates and ordering keys, uniqueness, roles, user
preferences, votes, and aggregate statistics relational. Never put people or
per-meal goal reviews on publicly readable rows. Store them separately and
give the connector a deliberate planning projection, not the raw documents.

Keep the existing columns as database-maintained compatibility projections
for this rollout. Old writes patch the document and document writes update
the projections in the same transaction. New clients send keyed patches,
not replacements from stale reads. Optional document keys can evolve without
DDL; structural changes and new database invariants still use append-only SQL.
Version-aware adapters and database constraints cover the fields the app
depends on. Generated schema types are still the API contract.

## Alternatives

| Option | Benefit | Cost |
| --- | --- | --- |
| Keep all content relational | Strong database contracts for every field | More hosted migrations for optional content |
| One generic JSON collection | Easy to add any kind of record | Weak references, complicated RLS, less efficient calendar queries |
| Use Supabase file Storage | Suited for media and exports | No transactional document edits, relational queries, or row changes |
| JSONB per entity, relational envelope | Flexible content without giving up Postgres integrity | Versioned readers and temporary compatibility projections |

## Consequences

Backfills must prove per-row parity on a populated upgrade and preserve IDs,
timestamps, and relationships. The old application can run against the new
database during rollout or rollback. The compatibility columns are not removed
in the same release. A separate decision and migration can remove them after
legacy clients are no longer in use.
