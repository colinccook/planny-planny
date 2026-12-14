# @Todos

When you add or edit a household or private todo, the date picker shows the next
14 days plus the original day in chronological order. Check the meal previews
before choosing a due date. [See a later date](../screenshots/todos/distant-date.png).

## Why it matters

This capability helps a household plan, decide, or collaborate with less friction. The value is measured by the user journey below: a person can discover the capability, complete the task, and see the result reflected in the shared meal-planning experience.

## User journey

1. Start from the relevant app screen or entry point.
2. Provide the small amount of information the household needs for this task.
3. Confirm the action and review the resulting state.
4. Return later to see the state preserved and, where applicable, synchronised for other household members.

An edit link never opens a new todo form. When a todo is missing or no
longer accessible, go back to the day. If loading fails temporarily, retry
from the edit screen.

## Screenshots and visual walkthrough

Capture these states at the mobile viewport (390×844) and add the resulting images under `docs/screenshots/todos/`:

| State | Suggested filename |
| --- | --- |
| Entry point | `01-entry.png` |
| In-progress or empty state | `02-in-progress.png` |
| Completed state | `03-complete.png` |
| Todo unavailable | [Mobile screenshot](../screenshots/todo-edit-unavailable.png) |

The Playwright BDD scenarios are the source of truth for the journey. A scenario can save a snapshot with `await page.screenshot({ path: 'docs/screenshots/todos/04-edge-case.png', fullPage: true })`; keep screenshots deterministic and refresh them when the behaviour changes.

## Tests and implementation

- [Search all `@Todos` references](https://github.com/colinccook/planny-planny/search?q=@Todos&type=code)
- [Search the feature directory](../features.md)

## Maintenance

Update this page, its screenshots, and the linked scenarios whenever the user journey or value proposition changes.
