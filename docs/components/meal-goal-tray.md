# !MealGoalTray

Open a meal card's **Outcomes** control to see household and personal goals.
Tick the ones the plan or meal supported, optionally mark **None applied**,
or clear a review. The tray labels archived and connected-planner ticks.
Meal status is recorded separately in [!OutcomeTray](outcome-tray.md).

The [tray](../../src/components/calendar/MealGoalTray.tsx) receives the
household and meal identifiers, planning definitions, and the existing
review. It sends the opening revision when saving and shows a conflict if
another device has changed the review.

![Optional outcomes checklist at 390 by 844](../screenshots/planning/meal-outcomes.png)

[Journey](../features/meal-outcomes.md) · [Code and test lookup](https://github.com/colinccook/planny-planny/search?q=!MealGoalTray&type=code)
