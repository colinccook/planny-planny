# !PlanningOutcomesEditor

The same editor appears in **People & outcomes** for household goals and in
person details for personal goals. Enter a name and optional planning detail.
Archive to hide the goal from new reviews; restore it without changing its ID.
The editor explains that connected planners can read this wording.

The [component](../../src/components/settings/PlanningOutcomesEditor.tsx)
takes the current planning record, a diner ID (or `null`), and a
revision-aware `onSave`. It shows validation and conflict errors inline.

![Personal outcome displayed on a person's details](../screenshots/planning/person.png)

[Journey](../features/people.md) · [Code and test lookup](https://github.com/colinccook/planny-planny/search?q=!PlanningOutcomesEditor&type=code)
