import { z } from 'zod'
import { ageBands, portionCategories } from '../../supabase/functions/_shared/planningDinerOptions'
import { supabase } from './supabase'

export { portionCategories }

const dinerSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  category: z.enum(portionCategories),
  birth_year: z.number().int().nullable(),
  birth_month: z.number().int().nullable(),
  age_band: z.enum(ageBands).nullable().optional(),
  archived: z.boolean(),
}).catchall(z.json())
const outcomeSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  detail: z.string().nullable(),
  diner_id: z.uuid().nullable(),
  archived: z.boolean(),
}).catchall(z.json())
const planningSchema = z.object({
  revision: z.number().int(),
  document: z.object({
    version: z.literal(1),
    diners: z.array(dinerSchema),
    outcomes: z.array(outcomeSchema),
    roster_counts: z.boolean(),
    encourage: z.boolean(),
  }).catchall(z.json()),
})
const mealReviewSchema = z.object({
  meal_id: z.uuid(),
  revision: z.number().int(),
  ticks: z.record(z.uuid(), z.enum(['app', 'mcp'])),
  none_applied: z.boolean(),
})

export type Diner = z.infer<typeof dinerSchema>
export type PlanningOutcome = z.infer<typeof outcomeSchema>
export type HouseholdPlanningData = z.infer<typeof planningSchema>
export type PlanningDocument = HouseholdPlanningData['document']
export type MealGoalReview = z.infer<typeof mealReviewSchema>

export async function fetchHouseholdPlanning(householdId: string): Promise<HouseholdPlanningData> {
  const { data, error } = await supabase.rpc('get_household_planning', { p_household_id: householdId })
  if (error) throw new Error(error.message)
  return planningSchema.parse(data)
}

export async function saveHouseholdPlanning(householdId: string, revision: number, document: PlanningDocument) {
  const { data, error } = await supabase.rpc('save_household_planning', {
    p_household_id: householdId, p_revision: revision, p_document: document,
  })
  if (error) throw new Error(error.message)
  return { revision: data, document }
}

export async function fetchMealGoalReviews(householdId: string, mealIds: readonly string[]) {
  const reviews: MealGoalReview[] = []
  for (let start = 0; start < mealIds.length; start += 370) {
    const { data, error } = await supabase.rpc('get_meal_goal_reviews', {
      p_household_id: householdId, p_meal_ids: mealIds.slice(start, start + 370),
    })
    if (error) throw new Error(error.message)
    reviews.push(...z.array(mealReviewSchema).parse(data))
  }
  return reviews
}

export async function saveMealGoalReview(input: {
  householdId: string
  mealId: string
  revision: number
  outcomeIds: string[]
  noneApplied: boolean
}) {
  const { error } = await supabase.rpc('change_meal_goal_review', {
    p_household_id: input.householdId, p_meal_id: input.mealId,
    p_action: 'app', p_outcome_ids: input.outcomeIds,
    p_revision: input.revision, p_none_applied: input.noneApplied,
  })
  if (error) throw new Error(error.message)
}

export function roughAge(diner: Diner, now = new Date()): string | null {
  if (diner.age_band) return `Age estimate: ${diner.age_band}`
  if (diner.birth_year === null) return null
  const years = now.getFullYear() - diner.birth_year
  if (diner.birth_month === null) return years === 0 ? 'Under 1 year' : `About ${years} ${years === 1 ? 'year' : 'years'}`
  const months = years * 12 + now.getMonth() + 1 - diner.birth_month
  if (months < 24) return `About ${months} ${months === 1 ? 'month' : 'months'}`
  return `About ${Math.floor(months / 12)} years`
}
