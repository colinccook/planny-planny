/**
 * Canonical TanStack Query key builders + the single source of truth for
 * "when table X changes, which cached queries do we have to refresh?".
 *
 * Two things live here:
 *
 *  1. `queryKeys` — builders so query keys are typed and never spelled
 *     differently in two places.
 *  2. `invalidateAfter(table, householdId, qc)` — the dependency graph
 *     used by both mutations (`onSuccess`) and the realtime subscription
 *     manager (`postgres_changes` callback).
 *
 * Why this exists: we used to scatter the "what depends on what" knowledge
 * across every mutation hook *and* the realtime manager. Adding a new
 * derived query (e.g. a weekly balance view) meant grepping the codebase
 * to find every place that might affect it. Putting the graph in one place
 * means a derived query only needs to be added to one map.
 *
 * If you add a new table or a new derived query, update `INVALIDATIONS`
 * here and every consumer benefits automatically.
 */
import type { QueryClient, QueryKey } from '@tanstack/react-query'

/** Names of the database tables that drive the realtime invalidation graph. */
export type HouseholdTable =
  | 'meal_plans'
  | 'meal_ideas'
  | 'todo_items'
  | 'reactions'
  | 'day_contexts'
  | 'ingredients'
  | 'day_placeholders'
  | 'household_members'
  | 'households'
  | 'meal_plan_ingredients'
  | 'meal_outcomes'
  | 'household_portions'
  | 'planning_signals'

type Hh = string | undefined

/**
 * Canonical query-key builders. The first segment of a key is the cache
 * "namespace"; the second is always the household id so the realtime
 * manager can fan-out invalidations along the same axis as RLS.
 */
export const queryKeys = {
  mealPlans: (householdId: Hh, startDate?: string, endDate?: string): QueryKey =>
    startDate !== undefined && endDate !== undefined
      ? ['meal-plans', householdId, startDate, endDate]
      : ['meal-plans', householdId],
  mealPlan: (householdId: Hh, id: Hh): QueryKey => ['meal-plans', householdId, 'detail', id],
  mealIdeas: (householdId: Hh, startDate?: string, endDate?: string): QueryKey =>
    startDate !== undefined && endDate !== undefined
      ? ['meal-ideas', householdId, startDate, endDate]
      : ['meal-ideas', householdId],
  todoItems: (householdId: Hh, startDate?: string, endDate?: string): QueryKey =>
    startDate !== undefined && endDate !== undefined
      ? ['todo-items', householdId, startDate, endDate]
      : ['todo-items', householdId],
  todoItem: (householdId: Hh, id?: string): QueryKey =>
    id === undefined ? ['todo-detail', householdId] : ['todo-detail', householdId, id],
  reactions: (
    householdId: Hh,
    targetType?: string,
    targetIds?: readonly string[],
  ): QueryKey => {
    if (targetType === undefined) return ['reactions', householdId]
    if (targetIds === undefined) return ['reactions', householdId, targetType]
    return ['reactions', householdId, targetType, ...targetIds]
  },
  dayContexts: (householdId: Hh, startDate?: string, endDate?: string): QueryKey =>
    startDate !== undefined && endDate !== undefined
      ? ['day-contexts', householdId, startDate, endDate]
      : ['day-contexts', householdId],
  dayPlaceholders: (householdId: Hh): QueryKey => ['day-placeholders', householdId],
  ingredients: (householdId: Hh): QueryKey => ['ingredients', householdId],
  ingredientUsageStats: (householdId: Hh): QueryKey => [
    'ingredient-usage-stats',
    householdId,
  ],
  planStreak: (householdId: Hh, startDate?: string): QueryKey =>
    startDate !== undefined
      ? ['plan-streak', householdId, startDate]
      : ['plan-streak', householdId],
  household: (householdId: Hh): QueryKey => ['household', householdId],
  householdMembers: (householdId: Hh): QueryKey => ['household-members', householdId],
  householdInvites: (householdId: Hh): QueryKey => ['household-invites', householdId],
  householdPlanning: (householdId: Hh): QueryKey => ['household-planning', householdId],
  mealGoalReviews: (householdId: Hh, mealIds: readonly string[] = []): QueryKey =>
    ['meal-goal-reviews', householdId, ...mealIds],
  mealPlanIngredients: (householdId: Hh): QueryKey => [
    'meal-plan-ingredients',
    householdId,
  ],
  /** Outcomes for the meals in a date window — same window as
   *  `mealPlans` so the calendar renders both with one fetch shape. */
  mealOutcomes: (householdId: Hh, startDate?: string, endDate?: string): QueryKey =>
    startDate !== undefined && endDate !== undefined
      ? ['meal-outcomes', householdId, startDate, endDate]
      : ['meal-outcomes', householdId],
  /** Cached "headline" stat shown on the unauthenticated welcome
   *  screen ("Successfully helped families plan N meals"). */
  publicStat: (key: string): QueryKey => ['public-stat', key],
  /** Top-level: every household the current user is a member of. */
  myHouseholds: (userId?: string): QueryKey =>
    userId !== undefined ? ['my-households', userId] : ['my-households'],
} as const

/**
 * The dependency graph: for each database table, list the query keys that
 * may have stale data after a row in that table changes. Mutations call
 * `invalidateAfter(table, householdId, queryClient)` after a successful
 * write, and `HouseholdRealtimeManager` does the same when Postgres pushes
 * a change over the websocket.
 *
 * Keep this list in sync with the queries declared above.
 */
const INVALIDATIONS: Record<HouseholdTable, (householdId: string) => QueryKey[]> = {
  meal_plans: (hh) => [
    queryKeys.mealPlans(hh), queryKeys.planStreak(hh), queryKeys.mealOutcomes(hh),
    queryKeys.ingredientUsageStats(hh),
  ],
  meal_ideas: (hh) => [queryKeys.mealIdeas(hh), queryKeys.reactions(hh, 'meal_idea')],
  todo_items: (hh) => [queryKeys.todoItems(hh), queryKeys.todoItem(hh)],
  reactions: (hh) => [queryKeys.reactions(hh)],
  day_contexts: (hh) => [queryKeys.dayContexts(hh)],
  ingredients: (hh) => [
    queryKeys.ingredients(hh), queryKeys.ingredientUsageStats(hh), queryKeys.mealPlans(hh),
  ],
  day_placeholders: (hh) => [queryKeys.dayPlaceholders(hh)],
  household_members: (hh) => [queryKeys.householdMembers(hh), queryKeys.myHouseholds()],
  households: (hh) => [queryKeys.household(hh), queryKeys.myHouseholds()],
  household_portions: () => [queryKeys.myHouseholds()],
  planning_signals: (hh) => [queryKeys.householdPlanning(hh), queryKeys.mealGoalReviews(hh)],
  meal_plan_ingredients: (hh) => [
    queryKeys.mealPlanIngredients(hh), queryKeys.mealPlans(hh), queryKeys.ingredientUsageStats(hh),
  ],
  meal_outcomes: (hh) => [
    queryKeys.mealOutcomes(hh), queryKeys.mealPlans(hh),
    queryKeys.publicStat('successful_meals_total'),
  ],
}

/**
 * Invalidate every cached query that depends on `table` for the given
 * household. Idempotent and safe to call from both mutation `onSuccess`
 * callbacks and realtime websocket handlers.
 */
export function invalidateAfter(
  qc: QueryClient,
  tables: HouseholdTable | readonly HouseholdTable[],
  householdId: string,
): void {
  const keys = (typeof tables === 'string' ? [tables] : tables)
    .flatMap((table) => INVALIDATIONS[table](householdId))
  const seen = new Set<string>()
  for (const queryKey of keys) {
    const key = JSON.stringify(queryKey)
    if (seen.has(key)) continue
    seen.add(key)
    void qc.invalidateQueries({ queryKey })
  }
}

/** Tables that have a `household_id` column we can filter realtime on. */
export const HOUSEHOLD_FILTERED_TABLES: readonly HouseholdTable[] = [
  'meal_plans',
  'meal_ideas',
  'todo_items',
  'reactions',
  'day_contexts',
  'ingredients',
  'day_placeholders',
  'household_members',
  'meal_outcomes',
] as const
