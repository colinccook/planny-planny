import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import type { AppRow, LegacyInsert } from '../types/database'
import { documentSelect } from '../lib/documentContent'

type DayPlaceholder = AppRow<'day_placeholders'>
type DayPlaceholderInsert = LegacyInsert<'day_placeholders'>

export function useDayPlaceholders(householdId: string | undefined) {
  return useQuery<DayPlaceholder[]>({
    queryKey: ['day-placeholders', householdId],
    queryFn: async () => {
      if (!householdId) return []
      const { data, error } = await supabase
        .from('day_placeholders')
        .select(documentSelect.day_placeholders)
        .eq('household_id', householdId)
        .order('day_of_week', { ascending: true })

      if (error) throw error
      return (data ?? []) as DayPlaceholder[]
    },
    enabled: !!householdId,
  })
}

export function useUpsertDayPlaceholder() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ label, ...fields }: DayPlaceholderInsert) => {
      const { data, error } = await supabase
        .from('day_placeholders')
        .upsert({ ...fields, document: { label } }, { onConflict: 'household_id,day_of_week' })
        .select(documentSelect.day_placeholders)
        .single()

      if (error) throw error
      return data as DayPlaceholder
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: ['day-placeholders', variables.household_id],
      })
    },
  })
}

export function useDeleteDayPlaceholder() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ id, householdId }: { id: string; householdId: string }) => {
      const { error } = await supabase.from('day_placeholders').delete().eq('id', id)

      if (error) throw error
      return householdId
    },
    onSuccess: (householdId) => {
      queryClient.invalidateQueries({
        queryKey: ['day-placeholders', householdId],
      })
    },
  })
}
