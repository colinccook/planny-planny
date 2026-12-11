# !HouseholdPlanningSettings

The **People & outcomes** section of [Settings](settings-page.md) lists active
and archived diners, links to **Add person** and their details, and hosts the
household's outcome editor. Owners and Members can opt into People-based
headcounts or encouraged reviews. Both switches start off.

The [component](../../src/components/settings/HouseholdPlanningSettings.tsx)
takes a household ID and uses the revision-aware planning hook for reads and
updates. Loading and save failures appear inside the section.

![People & outcomes in Settings](../screenshots/planning/people.png)

[Journey](../features/people.md) · [Code and test lookup](https://github.com/colinccook/planny-planny/search?q=!HouseholdPlanningSettings&type=code)
