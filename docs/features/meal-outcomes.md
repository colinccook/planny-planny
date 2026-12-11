# @MealOutcomes

**Meal status** says what happened: **As planned** or **Didn't happen**.
**Outcomes** separately records whether a meal or its plan supported
household or personal goals. Neither is required to use the other.

1. An Owner or Member sets [household or personal goals](people.md) in
   Settings.
2. Open a day and choose **Outcomes** on a meal. Tick the goals it
   supported, grouped by household and person. A future plan or a missed
   meal can support a goal such as planning the shop.
3. Turn on **Encourage recording outcomes** to highlight unreviewed meals
   and offer **None applied**. Unticked/blank and explicitly none are
   different. Clear a review to return it to blank. Turning off
   encouragement preserves any already-reviewed meals.
4. When a connected planner adds a tick, the tray identifies its source.
   Correct the tick in the app or chat. Moving a meal keeps its review;
   copying starts a fresh review and deleting removes it.

![A meal review with personal and household goals and None applied](../screenshots/planning/meal-outcomes.png)

The app's [Meal status flow and success counter](../outcomes.md#meal-status-and-the-success-counter)
are unchanged. [People and Outcomes access](../permissions.md) is narrower
than Meal status: Honoured Guests can still record status, not goal ticks.

## API and tests

- [`get_meal_goal_reviews` and `change_meal_goal_review`](../../supabase/migrations/20261211000002_household_planning.sql)
  handle scoped, revision-checked reviews. Realtime invalidates affected queries.
- [MCP goal context and correction](chatgpt-plugin.md#planning-with-outcomes)
  explains automatic ticks, coverage, and the 30-day history.
- [Search `@MealOutcomes`](https://github.com/colinccook/planny-planny/search?q=@MealOutcomes&type=code)
  for legacy status tests; the new checklist is exercised in
  [`people.feature`](../../tests/integration/features/settings/people.feature).
