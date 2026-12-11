# @Headcounts

The calendar shows adults, children and babies for each day, including
visitors and absences. These counts are planning portions, not a list of
who ate a meal.

1. **Settings → Household settings** sets the manual default counts.
2. Owners and Members can switch to active diners by category under
   [People & outcomes](people.md). Adding or archiving a person then updates
   the default. Turning this setting off restores the manual counts.
3. On a day, add a visitor or absence. An event spanning multiple days
   applies those adjustments each day. The displayed count never goes
   below zero for a category.
4. The calendar, meal prompt, and connected planning tools use the
   effective defaults. A connected planner uses `list_events` for
   adjustments on a particular date.

Signed-in collaborators receive only the effective counts, not the roster.
The [People settings screenshot](../screenshots/planning/people.png) shows
the switch. The [portion resolver](../../src/lib/portions.ts) combines saved
manual counts with the roster projection.

[Find `@Headcounts` tests](https://github.com/colinccook/planny-planny/search?q=@Headcounts&type=code)
and the [visitor/roster integration journey](../../tests/integration/features/settings/people.feature).
