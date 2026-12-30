# @People

Owners and Members can list the people they plan meals for. People are not
accounts, memberships, or invitations; a planner need not be a diner.

## Plan for someone

1. In **Settings → People & outcomes**, choose **Add person**.
2. Enter a name and a portion category (adult, child, or baby). Birth year
   and month are optional; no day is collected. Age is an estimate,
   independent of the portion category.
3. Open a person's details to add outcomes such as **Try more vegetables**.
   Put goals for everyone in **Household outcomes** instead.
4. Optionally select **Use People for default headcounts**. Active diners
   count by category, including zero when nobody is active. Turning it off
   restores manual defaults. [Day adjustments](headcounts.md) still apply.
5. Archive a person or outcome to stop suggesting it without deleting
   history. Restoring a person makes their archived outcomes available to
   restore individually.

Owners and Members can also ask [Claude](claude-integration.md) to correct
a portion category or age estimate or to create, edit, or archive a goal.
Claude asks for approval before writing. A connector-supplied age estimate
is labelled in the app and takes precedence without changing birth details.
Clear it in the person's form to use the birth details again, if provided.

**Privacy:** only Owners and Members see the roster. Connected planners using
those roles see outcome wording, rough age bands, a pseudonymous diner
reference, and portion totals, but not names or birth fields. Do not include
names or sensitive details in outcome wording that you don't want shared.

![People and household outcomes in Settings](../screenshots/planning/people.png)
![Personal outcomes and optional birth fields](../screenshots/planning/person.png)
![Person details after a connector edit](../screenshots/planning/connector-diner-edit.png)

## API and tests

[`get_household_planning` / `save_household_planning`](../../supabase/migrations/20261211000002_household_planning.sql)
read and update the versioned planning document. Saving includes the last
seen revision so a concurrent edit isn't lost. For the meal checklist and
connector projection, see [@MealOutcomes](meal-outcomes.md) and
[DR-026](../drs/dr-026-private-meal-planning.md).

[Find `@People` scenarios and implementation references](https://github.com/colinccook/planny-planny/search?q=@People&type=code).
