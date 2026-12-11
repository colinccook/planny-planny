# @MealCalendar

Moving a meal keeps its ingredients, reactions, Meal status and [goal
review](meal-outcomes.md). Copying keeps the meal content and ingredients
but starts a fresh review. Per-day portions use the [effective household
defaults](headcounts.md) plus visitor or absence adjustments.

Planning, viewing, copying, moving, and deleting meals by day.

## Why it matters

This capability helps a household plan, decide, or collaborate with less friction. The value is measured by the user journey below: a person can discover the capability, complete the task, and see the result reflected in the shared meal-planning experience.

## User journey

1. Open a day and choose **Add meal**, or edit an existing meal card.
2. Set its title, notes and ingredients, then save them together. A failed
   save keeps your input so you can retry.
3. Use **Copy** on a meal card to plan a new instance with the same
   ingredients. Choose **Move** to reschedule the original and keep its
   reactions and outcome.
4. If an edit link points to a meal you can no longer open, go back to
   the day. A temporary load failure also gives you a **Try again** action.

The app and connector copy operations use caller-authorized PostgREST RPCs;
the database applies the entire meal-and-ingredient change or none of it.

## Screenshots and visual walkthrough

Capture these states at the mobile viewport (390×844) and add the resulting images under `docs/screenshots/meal-calendar/`:

| State | Suggested filename |
| --- | --- |
| Entry point | `01-entry.png` |
| In-progress or empty state | `02-in-progress.png` |
| Completed state | `03-complete.png` |
| Meal unavailable | [Mobile screenshot](../screenshots/meal-edit-unavailable.png) |
| Temporary load failure | [Mobile screenshot](../screenshots/meal-edit-retry.png) |

The Playwright BDD scenarios are the source of truth for the journey. A scenario can save a snapshot with `await page.screenshot({ path: 'docs/screenshots/meal-calendar/04-edge-case.png', fullPage: true })`; keep screenshots deterministic and refresh them when the behaviour changes.

## Tests and implementation

- [Search all `@MealCalendar` references](https://github.com/colinccook/planny-planny/search?q=@MealCalendar&type=code)
- [Search the feature directory](../features.md)

## Maintenance

Update this page, its screenshots, and the linked scenarios whenever the user journey or value proposition changes.
