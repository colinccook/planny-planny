# !EditRecordUnavailable

The meal and todo edit routes show this state instead of opening a new
record form when the requested record cannot be loaded.

- If the record is gone or no longer accessible in this household, choose
  **Back to day**.
- If the lookup fails, choose **Try again** to reload that record without
  leaving the page.

The route owns the scoped query and supplies a retry callback only for a
load failure. The UI does not distinguish an inaccessible record from a
deleted one.

[Missing meal](../screenshots/meal-edit-unavailable.png) ·
[Retry a meal lookup](../screenshots/meal-edit-retry.png) ·
[Missing todo](../screenshots/todo-edit-unavailable.png)

[Implementation](../../src/components/calendar/EditRecordUnavailable.tsx) ·
[Tests and references](https://github.com/colinccook/planny-planny/search?q=%21EditRecordUnavailable&type=code)
