import { supabase } from './supabase'
import type { AppRow } from '../types/database'
import { documentSelect } from './documentContent'

type MealPlan = AppRow<'meal_plans'>
type MealPlanIngredient = AppRow<'meal_plan_ingredients'>
type Ingredient = AppRow<'ingredients'>

export type MealPlanWithIngredients = MealPlan & {
  meal_plan_ingredients: (MealPlanIngredient & { ingredients: Ingredient })[]
}

const mealWithIngredients = `${documentSelect.meal_plans}, meal_plan_ingredients(meal_plan_id, ingredient_id, ingredients(${documentSelect.ingredients}))` as const

export async function fetchMealPlans(
  householdId: string, startDate: string, endDate: string,
): Promise<MealPlanWithIngredients[]> {
  const { data, error } = await supabase
    .from('meal_plans')
    .select(mealWithIngredients)
    .eq('household_id', householdId)
    .gte('date', startDate)
    .lte('date', endDate)
    .order('created_at', { ascending: true })
  if (error) throw error
  return data as MealPlanWithIngredients[]
}

export async function fetchMealPlan(householdId: string, id: string): Promise<MealPlanWithIngredients | null> {
  const { data, error } = await supabase
    .from('meal_plans')
    .select(mealWithIngredients)
    .eq('household_id', householdId)
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  return data as MealPlanWithIngredients | null
}

export async function saveMealPlan(input: {
  householdId: string
  date: string
  title: string
  description: string | null
  ingredientIds: string[]
  id?: string
}) {
  const { error } = await supabase.rpc('save_meal_plan', {
    p_household_id: input.householdId,
    p_date: input.date,
    p_title: input.title,
    p_description: input.description,
    p_ingredient_ids: input.ingredientIds,
    p_meal_id: input.id,
  })
  if (error) throw error
}

export async function rescheduleMealPlan(input: {
  householdId: string
  id: string
  targetDate: string
  move: boolean
}) {
  const { error } = await supabase.rpc('reschedule_meal_plan', {
    p_household_id: input.householdId,
    p_meal_id: input.id,
    p_date: input.targetDate,
    p_copy: !input.move,
  })
  if (error) throw error
}
