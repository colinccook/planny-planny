# !DayMealsSection

The day loads reviews for its listed meals only for Owners and Members.
It opens the [Outcomes checklist](meal-goal-tray.md) separately from the
[Meal status tray](outcome-tray.md).

Reusable UI documentation for **!DayMealsSection**.

## Purpose and value

This component packages a repeatable piece of the Planny Planny interface so users get a consistent, accessible interaction wherever the same state appears. Its value is the behaviour it makes easy to discover and operate, not merely its visual appearance.

## Source and lookup

- [Authoritative source: `DayMealsSection.tsx`](../../src/components/calendar/DayMealsSection.tsx)
- [Search all `!DayMealsSection` references](https://github.com/colinccook/planny-planny/search?q=!DayMealsSection&type=code)
- [Find tests that render or drive it](https://github.com/colinccook/planny-planny/search?q=!DayMealsSection+repo%3Acolinccook%2Fplanny-planny&type=code)
- [Canonical !UiComponents index](../ui-components.md)

## Dependencies

- `import { useMemo, useState } from 'react'`
- `import type { Database } from '../../types/database'`
- `import {`
- `import {`
- `import { useMealOutcomes } from '../../hooks/useMealOutcomes'`
- `import { useAuth } from '../../hooks/useAuth'`
- `import { canRecordOutcomes, type Audience } from '../../lib/permissions'`
- `import { canRecordOutcomeOn, todayString } from '../../lib/outcomes'`
- `import { useOverlay } from '../ui/OverlayProvider'`
- `import MealCard from './MealCard'`
- `import CopyMealTray from './CopyMealTray'`
- `import OutcomeTray from './OutcomeTray'`
- `import MealPromptGenerator from './MealPromptGenerator'`
- `import Tray from '../ui/Tray'`
- `import type { Reactor } from '../ui/ReactionButton'`

## Public API

The public API is the exported TypeScript surface; prefer the typed props and callbacks in the source over reaching into implementation details.

- `export default function DayMealsSection({`

## States and visual walkthrough

Document screenshots for each state that users can encounter. Capture at 390×844 and store them under `docs/screenshots/components/day-meals-section/`.

| State | Suggested filename | What to show |
| --- | --- | --- |
| Default | `01-default.png` | Initial usable state |
| Loading or empty | `02-loading-or-empty.png` | Waiting or no-data state, when applicable |
| Active / focused | `03-active.png` | The primary interaction in progress |
| Error / disabled | `04-error-or-disabled.png` | Validation, failure, or permission state |
| Completed | `05-complete.png` | Result after the interaction |

Playwright tests can create these documentation snapshots with `await page.screenshot({ path: 'docs/screenshots/components/day-meals-section/03-active.png', fullPage: true })`. Keep the test setup deterministic, avoid credentials in screenshots, and update images when the observable states change.

## Consumption notes

Use the component through its exported API and keep data fetching, mutations, and permissions in the surrounding hook/service layer. Follow the existing component tests for required providers, fixture data, and observable interaction names.

## Maintenance

Update this page, API notes, screenshots, and test links whenever this component gains a prop, state, dependency, or user-visible behaviour.
