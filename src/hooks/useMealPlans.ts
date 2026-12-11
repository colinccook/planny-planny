import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import type { AppRow, Database, LegacyInsert } from '../types/database'
import { documentSelect } from '../lib/documentContent'
import { invalidateAfter, queryKeys } from '../lib/queryKeys'
import {
  fetchMealPlans,
  fetchMealPlan,
  rescheduleMealPlan,
  saveMealPlan,
  type MealPlanWithIngredients,
} from '../lib/mealPlans'

type DayContext = AppRow<'day_contexts'>
type DayContextInsert = LegacyInsert<'day_contexts'>
type DayContextUpdate = Omit<Database['public']['Tables']['day_contexts']['Update'], 'document'>
type DayPlaceholder = AppRow<'day_placeholders'>

export type { MealPlanWithIngredients } from '../lib/mealPlans'

// ── Meal Plans ──────────────────────────────────────────────

export function useMealPlans(
  householdId: string | undefined,
  startDate: string,
  endDate: string,
) {
  return useQuery({
    queryKey: queryKeys.mealPlans(householdId, startDate, endDate),
    queryFn: householdId ? () => fetchMealPlans(householdId, startDate, endDate) : undefined,
    enabled: !!householdId,
  })
}

export function useMealPlan(householdId: string | undefined, id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.mealPlan(householdId, id),
    queryFn: householdId && id ? () => fetchMealPlan(householdId, id) : undefined,
    enabled: !!householdId && !!id,
  })
}

export function useSaveMealPlan() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: saveMealPlan,
    onSuccess: (_data, { householdId }) => {
      invalidateAfter(queryClient, ['meal_plans', 'meal_plan_ingredients'], householdId)
    },
  })
}

export function useDeleteMealPlan() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({
      id,
      householdId,
    }: {
      id: string
      householdId: string
    }) => {
      const { error } = await supabase.from('meal_plans').delete().eq('id', id)
      if (error) throw error
      return { householdId }
    },
    onSuccess: ({ householdId }) => {
      invalidateAfter(queryClient, 'meal_plans', householdId)
    },
  })
}

export function useCopyMealPlan() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({
      meal,
      targetDate,
      move,
    }: {
      meal: MealPlanWithIngredients
      targetDate: string
      move: boolean
    }) => {
      await rescheduleMealPlan({ householdId: meal.household_id, id: meal.id, targetDate, move })
    },
    onSuccess: (_data, { meal, move }) => {
      invalidateAfter(
        queryClient,
        move ? 'meal_plans' : ['meal_plans', 'meal_plan_ingredients'],
        meal.household_id,
      )
    },
  })
}

// ── Day Contexts ────────────────────────────────────────────

export function useDayContexts(
  householdId: string | undefined,
  startDate: string,
  endDate: string,
) {
  return useQuery({
    queryKey: queryKeys.dayContexts(householdId, startDate, endDate),
    queryFn: async () => {
      if (!householdId) return []
      // Fetch all contexts that overlap with [startDate, endDate].
      // A multi-day context (end_date set) overlaps when:
      //   ctx.date <= endDate AND ctx.end_date >= startDate
      // A single-day context (end_date null) is treated as end_date = date, so:
      //   ctx.date <= endDate AND ctx.date >= startDate
      // Combined filter:
      //   date <= endDate AND (end_date >= startDate OR (end_date IS NULL AND date >= startDate))
      const { data, error } = await supabase
        .from('day_contexts')
        .select(documentSelect.day_contexts)
        .eq('household_id', householdId)
        .lte('date', endDate)
        .or(`end_date.gte.${startDate},and(end_date.is.null,date.gte.${startDate})`)
        .order('created_at', { ascending: true })

      if (error) throw error
      return (data ?? []) as DayContext[]
    },
    enabled: !!householdId,
  })
}

export function useCreateDayContext() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ event_name, extra_adults, extra_children, extra_babies, ...fields }: DayContextInsert) => {
      const { data, error } = await supabase
        .from('day_contexts')
        .insert({ ...fields, document: { event_name, extra_adults, extra_children, extra_babies } })
        .select(documentSelect.day_contexts)
        .single()

      if (error) throw error
      return data as DayContext
    },
    onSuccess: (_data, variables) => {
      invalidateAfter(queryClient, 'day_contexts', variables.household_id)
    },
  })
}

export function useUpdateDayContext() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({
      id,
      householdId,
      event_name,
      extra_adults,
      extra_children,
      extra_babies,
      ...updates
    }: DayContextUpdate & { id: string; householdId: string }) => {
      const { data, error } = await supabase
        .from('day_contexts')
        .update({ ...updates, document: { event_name, extra_adults, extra_children, extra_babies } })
        .eq('id', id)
        .eq('household_id', householdId)
        .select(documentSelect.day_contexts)
        .single()

      if (error) throw error
      return { data: data as DayContext, householdId }
    },
    onSuccess: ({ householdId }) => {
      invalidateAfter(queryClient, 'day_contexts', householdId)
    },
  })
}

export function useDeleteDayContext() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({
      id,
      householdId,
    }: {
      id: string
      householdId: string
    }) => {
      const { error } = await supabase.from('day_contexts').delete().eq('id', id)
      if (error) throw error
      return { householdId }
    },
    onSuccess: ({ householdId }) => {
      invalidateAfter(queryClient, 'day_contexts', householdId)
    },
  })
}

// ── Day Placeholders ────────────────────────────────────────

export function useDayPlaceholders(householdId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.dayPlaceholders(householdId),
    queryFn: async () => {
      if (!householdId) return []
      const { data, error } = await supabase
        .from('day_placeholders')
        .select(documentSelect.day_placeholders)
        .eq('household_id', householdId)

      if (error) throw error
      return (data ?? []) as DayPlaceholder[]
    },
    enabled: !!householdId,
  })
}
