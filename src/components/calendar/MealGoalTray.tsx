import { useState } from 'react'
import { useSaveMealGoalReview } from '../../hooks/useHouseholdPlanning'
import type { MealGoalReview, PlanningDocument } from '../../lib/householdPlanning'
import Tray from '../ui/Tray'

interface Props {
  householdId: string
  mealId: string
  mealTitle: string
  planning: PlanningDocument
  existing?: MealGoalReview
  isOpen: boolean
  onClose: () => void
}

export default function MealGoalTray({ householdId, mealId, mealTitle, planning, existing, isOpen, onClose }: Props) {
  const [checked, setChecked] = useState(() => Object.keys(existing?.ticks ?? {}))
  const [none, setNone] = useState(existing?.none_applied ?? false)
  const [revision] = useState(existing?.revision ?? 0)
  const save = useSaveMealGoalReview()
  const groups = [
    { id: null, name: 'Household' },
    ...planning.diners.map(({ id, name }) => ({ id, name })),
  ]
  const outcomes = planning.outcomes.filter(({ id, archived }) => !archived || existing?.ticks[id])
  const alreadyReviewed = existing?.none_applied || Object.keys(existing?.ticks ?? {}).length > 0

  function persist(outcomeIds: string[], noneApplied: boolean) {
    save.mutate({ householdId, mealId, revision, outcomeIds, noneApplied }, { onSuccess: onClose })
  }

  return (
    <Tray isOpen={isOpen} onClose={onClose} title={`Outcomes: ${mealTitle}`}
      description="Which outcomes did this meal or its plan support? Recording is optional.">
      <form className="space-y-3 pb-2" onSubmit={(event) => {
        event.preventDefault()
        persist(checked, none)
      }}>
        {groups.map((group) => {
          const goals = outcomes.filter((outcome) => outcome.diner_id === group.id)
          if (goals.length === 0) return null
          return (
            <fieldset key={group.id ?? 'household'} className="rounded-lg border border-gray-200 px-3 pb-1">
              <legend className="px-1 text-sm font-semibold text-gray-800">{group.name}</legend>
              {goals.map((goal) => (
                <label key={goal.id} className="flex min-h-11 items-center gap-3 py-2 text-sm text-gray-800">
                  <input type="checkbox" className="size-4 shrink-0 accent-emerald-700" checked={checked.includes(goal.id)}
                    disabled={save.isPending} onChange={(event) => {
                      setChecked(event.target.checked ? [...checked, goal.id] : checked.filter((id) => id !== goal.id))
                      setNone(false)
                    }} />
                  <span className="min-w-0 break-words">
                    {goal.title}{goal.archived && <span className="ml-1 text-xs text-gray-600">(archived)</span>}
                    {goal.detail && <span className="block text-xs text-gray-600">{goal.detail}</span>}
                    {checked.includes(goal.id) && existing?.ticks[goal.id] === 'mcp' && (
                      <span className="block text-xs text-gray-600">Ticked by connected planner</span>
                    )}
                  </span>
                </label>
              ))}
            </fieldset>
          )
        })}
        {(planning.encourage || existing?.none_applied) && (
          <label className="flex min-h-11 items-center gap-3 rounded-lg bg-gray-50 px-3 text-sm text-gray-800">
            <input type="checkbox" className="size-4 accent-emerald-700" checked={none} disabled={save.isPending}
              onChange={(event) => {
                setNone(event.target.checked)
                if (event.target.checked) setChecked([])
              }} />
            None applied
          </label>
        )}
        {save.isError && <p role="alert" className="text-sm text-red-700">{save.error.message}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={save.isPending}
            className="min-h-11 rounded-md bg-emerald-700 px-3 text-sm font-medium text-white disabled:opacity-50">
            {save.isPending ? 'Saving...' : 'Save outcomes'}
          </button>
          {alreadyReviewed && (
            <button type="button" disabled={save.isPending} className="min-h-11 px-3 text-sm text-gray-700"
              onClick={() => persist([], false)}>Clear review</button>
          )}
        </div>
      </form>
    </Tray>
  )
}
