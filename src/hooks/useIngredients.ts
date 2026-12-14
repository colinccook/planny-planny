import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import type { AppRow, LegacyInsert } from '../types/database'
import { invalidateAfter, queryKeys } from '../lib/queryKeys'
import { documentSelect, type ContentPatch } from '../lib/documentContent'
import { fetchIngredientUsage } from '../lib/ingredientUsage'
export type { IngredientUsageStat } from '../lib/ingredientUsage'

type Ingredient = AppRow<'ingredients'>
type IngredientInsert = LegacyInsert<'ingredients'>

export function useIngredients(householdId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.ingredients(householdId),
    queryFn: async () => {
      if (!householdId) return []
      const { data, error } = await supabase
        .from('ingredients')
        .select(documentSelect.ingredients)
        .eq('household_id', householdId)
        .order('name', { ascending: true })

      if (error) throw error
      return data as Ingredient[]
    },
    enabled: !!householdId,
  })
}

export function useIngredientUsageStats(householdId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.ingredientUsageStats(householdId),
    queryFn: householdId ? () => fetchIngredientUsage(householdId) : undefined,
    enabled: !!householdId,
  })
}

export function useCreateIngredient() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ name, starred, warning, ...fields }: IngredientInsert) => {
      const { data, error } = await supabase
        .from('ingredients')
        .insert({ ...fields, document: { name, starred, warning } })
        .select(documentSelect.ingredients)
        .single()

      if (error) throw error
      return data as Ingredient
    },
    onSuccess: (_data, variables) => {
      invalidateAfter(queryClient, 'ingredients', variables.household_id)
    },
  })
}

export function useUpdateIngredient() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ id, householdId, updates }: {
      id: string
      householdId: string
      updates: ContentPatch<'ingredients'>
    }) => {
      const { data, error } = await supabase
        .from('ingredients')
        .update({ document: updates })
        .eq('id', id)
        .eq('household_id', householdId)
        .select(documentSelect.ingredients)
        .single()

      if (error) throw error
      return { data: data as Ingredient, householdId }
    },
    onSuccess: (result) => {
      invalidateAfter(queryClient, 'ingredients', result.householdId)
    },
  })
}

export function useDeleteIngredient() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ id, householdId }: { id: string; householdId: string }) => {
      const { error } = await supabase
        .from('ingredients')
        .delete()
        .eq('id', id)

      if (error) throw error
      return { householdId }
    },
    onSuccess: (result) => {
      invalidateAfter(queryClient, 'ingredients', result.householdId)
    },
  })
}
