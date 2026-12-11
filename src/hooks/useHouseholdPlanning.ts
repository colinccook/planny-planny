import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  fetchHouseholdPlanning, fetchMealGoalReviews, saveHouseholdPlanning, saveMealGoalReview,
  type HouseholdPlanningData, type PlanningDocument,
} from '../lib/householdPlanning'
import { invalidateAfter, queryKeys } from '../lib/queryKeys'

export function useHouseholdPlanning(householdId?: string) {
  return useQuery({
    queryKey: queryKeys.householdPlanning(householdId),
    queryFn: householdId ? () => fetchHouseholdPlanning(householdId) : undefined,
    enabled: !!householdId,
    retry: false,
  })
}

export function useSaveHouseholdPlanning(householdId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ revision, document }: { revision: number; document: PlanningDocument }) =>
      saveHouseholdPlanning(householdId, revision, document),
    onSuccess: (saved) => {
      client.setQueryData<HouseholdPlanningData>(queryKeys.householdPlanning(householdId),
        (current) => !current || current.revision < saved.revision ? saved : current)
    },
    onSettled: () => invalidateAfter(client, ['planning_signals', 'household_portions'], householdId),
  })
}

export function useMealGoalReviews(householdId: string | undefined, mealIds: readonly string[]) {
  return useQuery({
    queryKey: queryKeys.mealGoalReviews(householdId, mealIds),
    queryFn: householdId ? () => fetchMealGoalReviews(householdId, mealIds) : undefined,
    enabled: !!householdId && mealIds.length > 0,
    retry: false,
  })
}

export function useSaveMealGoalReview() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: saveMealGoalReview,
    onSettled: (_data, _error, { householdId }) => invalidateAfter(client, 'planning_signals', householdId),
  })
}
