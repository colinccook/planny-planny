# DR-024: Bounded MCP meal pages and complete history

- **Status:** Active
- **Theme:** `#McpDataVolume`
- **Supersedes:** [DR-022](dr-022-mcp-data-volume.md)

## Context

A date-only `list_meals` continuation cannot advance when one day contains
more meals than the requested limit. The history tools also read past meals
and household ingredients once, which silently caps them at PostgREST's
response limit.

## Decision

Keep DR-022's text and structured results, compact aggregations, default date
ranges, and raw page limits. `list_meals` returns `next_cursor` when more rows
exist; pass it as `cursor` with the original date range. The cursor orders
by date, creation timestamp and ID. `next_from` is still supplied when a
date-only continuation can advance safely. On a split day, `next_from` is
null and the cursor is the only continuation.

The history tools fetch rows in bounded, ID-ordered batches before
aggregating. An ingredient that hasn't been used in the requested period can
still appear with a zero count.

## Alternatives

| Option | Benefit | Cost |
| --- | --- | --- |
| Return an entire busy day | Keep date-only continuation | Can exceed the caller's page size |
| Use a numeric offset | Simple | Inserts and deletes can shift following pages |
| Use a stable cursor | Advances within busy days without inflating pages | Callers must pass the cursor when dates alone are insufficient |

## Consequences

Existing tools and page limits do not change. Clients can list a busy day
without duplicate rows or follow-up loops, and aggregates need not return
raw rows to cover the full range.
