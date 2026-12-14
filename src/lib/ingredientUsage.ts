import { supabase } from './supabase'

export interface IngredientUsageStat {
  ingredient_id: string
  usage_count: number
  last_planned_date: string | null
}

export async function fetchIngredientUsage(householdId: string): Promise<IngredientUsageStat[]> {
  const stats = new Map<string, IngredientUsageStat>()
  const pageSize = 1000
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from('meal_plan_ingredients')
      .select('ingredient_id, meal_plans!inner(date)')
      .eq('meal_plans.household_id', householdId)
      .order('meal_plan_id')
      .order('ingredient_id')
      .range(offset, offset + pageSize - 1)
    if (error) throw error

    for (const { ingredient_id, meal_plans } of data) {
      const stat = stats.get(ingredient_id)
      if (!stat) {
        stats.set(ingredient_id, { ingredient_id, usage_count: 1, last_planned_date: meal_plans.date })
      } else {
        stat.usage_count++
        if (!stat.last_planned_date || meal_plans.date > stat.last_planned_date) {
          stat.last_planned_date = meal_plans.date
        }
      }
    }
    if (data.length < pageSize) return Array.from(stats.values())
  }
}
