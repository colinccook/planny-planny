# !DinerPlanningPage

**Settings → People & outcomes → Add person** or a person's name opens
`/settings/people/new` or `/settings/people/:dinerId`. The form needs a name
and portion category, not a birth date. If a year is entered, a month may be
added. The person must belong to the active household.

The [route](../../src/pages/DinerPlanningPage.tsx) checks the active role,
reads the shared planning document, and saves through the planning hook.
It can archive or restore the person; their prior ticks stay attached to
the original meals.

When a connected planner sets an age band, the form labels it as an age
estimate. Clear the estimate and save to use birth details again without
editing them. Connector changes refresh the open page.

![Person details and personal outcomes](../screenshots/planning/person.png)
![Age estimate and personal outcome after connector edits](../screenshots/planning/connector-diner-edit.png)

[Journey](../features/people.md) · [Code and test lookup](https://github.com/colinccook/planny-planny/search?q=!DinerPlanningPage&type=code)
