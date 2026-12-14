import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import type { AppRow } from '../types/database'
import AccessLevelsLink from '../components/settings/AccessLevelsLink'
import { SkeletonBlock } from '../components/ui/Skeleton'

type Household = Pick<AppRow<'households'>, 'id' | 'name'>
type MealPlanRow = AppRow<'meal_plans'>
type MealIdeaRow = AppRow<'meal_ideas'>

// The public page deliberately reads a narrow subset of columns
// from `meal_plans` and `meal_ideas`. Mirror that here so we don't
// accidentally start rendering anything we didn't ask for.
type PublicMealPlan = Pick<MealPlanRow, 'id' | 'household_id' | 'date' | 'title' | 'description'>
type PublicMealIdea = Pick<MealIdeaRow, 'id' | 'household_id' | 'title' | 'created_at'>

interface IdeaWithCount extends PublicMealIdea {
  reactionCount: number
}

interface MealPlanWithCount extends PublicMealPlan {
  reactionCount: number
}

export default function PublicHouseholdPage() {
  const { token } = useParams<{ token: string }>()
  return <SharedPlan key={token} token={token} />
}

function SharedPlan({ token }: { token: string | undefined }) {
  const [household, setHousehold] = useState<Household | null>(null)
  const [mealPlans, setMealPlans] = useState<MealPlanWithCount[]>([])
  const [ideas, setIdeas] = useState<IdeaWithCount[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!token) return

    const fetchData = async () => {
      const { data: hData, error: hError } = await supabase
        .from('households')
        .select('id, name:document->>name')
        .eq('public_share_token', token)
        .single()

      if (hError || !hData) {
        setError('Shared plan not found or sharing has been disabled.')
        setLoading(false)
        return
      }

      setHousehold(hData as Household)

      const today = new Date().toISOString().split('T')[0]
      const { data: plans, error: plansError } = await supabase
        .from('meal_plans')
        .select('id, household_id, date, title:document->>title, description:document->>description')
        .eq('household_id', hData.id)
        .gte('date', today)
        .order('date', { ascending: true })
        .limit(14)

      if (plansError) {
        setError('Could not load the shared meal plan.')
        setLoading(false)
        return
      }

      const { data: ideaRows, error: ideasError } = await supabase
        .from('meal_ideas')
        // Only the columns the public page renders. We deliberately
        // skip `created_by` so the share link never exposes who
        // proposed an idea.
        .select('id, household_id, title:document->>title, created_at')
        .eq('household_id', hData.id)
        .order('created_at', { ascending: false })

      if (ideasError) {
        setError('Could not load the shared meal plan.')
        setLoading(false)
        return
      }

      // Fetch all reactions in one go and aggregate client-side.
      // The RLS policy added in migration 20260424000001 lets
      // anonymous viewers read reactions belonging to a shared
      // household; voter identity is intentionally never shown.
      const { data: reactionRows, error: reactionsError } = await supabase
        .from('reactions')
        .select('target_type, target_id')
        .eq('household_id', hData.id)

      if (reactionsError) {
        setError('Could not load the shared meal plan.')
        setLoading(false)
        return
      }

      const counts = new Map<string, number>()
      for (const r of reactionRows ?? []) {
        const key = `${r.target_type}:${r.target_id}`
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }

      setMealPlans(
        ((plans ?? []) as PublicMealPlan[]).map((p) => ({
          ...p,
          reactionCount: counts.get(`meal_plan:${p.id}`) ?? 0,
        })),
      )
      setIdeas(
        ((ideaRows ?? []) as PublicMealIdea[]).map((i) => ({
          ...i,
          reactionCount: counts.get(`meal_idea:${i.id}`) ?? 0,
        })),
      )
      setLoading(false)
    }

    fetchData()
  }, [token])

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50" data-testid="public-household-skeleton">
        <header className="flex items-start justify-between gap-2 bg-emerald-600 px-4 py-3">
          <div className="space-y-2">
            <SkeletonBlock className="h-5 w-32 bg-emerald-400/60" />
            <SkeletonBlock className="h-3 w-24 bg-emerald-400/40" />
          </div>
        </header>
        <main className="mx-auto max-w-sm space-y-6 p-4">
          <section>
            <SkeletonBlock className="mb-2 h-3 w-28" />
            <div className="space-y-2">
              {[1, 2, 3].map((i) => (
                <SkeletonBlock key={i} className="h-16 rounded-lg" />
              ))}
            </div>
          </section>
          <section>
            <SkeletonBlock className="mb-2 h-3 w-20" />
            <div className="space-y-2">
              {[1, 2].map((i) => (
                <SkeletonBlock key={i} className="h-10 rounded-lg" />
              ))}
            </div>
          </section>
        </main>
      </div>
    )
  }

  if (error || !household) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
        <div className="w-full max-w-sm rounded-lg bg-white p-6 text-center shadow">
          <h2 className="mb-2 text-lg font-bold text-gray-900">Not Found</h2>
          <p className="text-sm text-gray-500">{error}</p>
          <div className="mt-4 flex justify-center">
            <AccessLevelsLink />
          </div>
        </div>
      </div>
    )
  }

  const formatDate = (dateStr: string) => {
    const d = new Date(dateStr + 'T00:00:00')
    return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="flex items-start justify-between gap-2 bg-emerald-600 px-4 py-3">
        <div>
          <h1 className="text-lg font-bold text-white">{household.name}</h1>
          <p className="text-sm text-emerald-100">Shared meal plan</p>
        </div>
        <AccessLevelsLink className="text-emerald-50 hover:text-white" />
      </header>

      <main className="mx-auto max-w-sm space-y-6 p-4">
        <section data-testid="public-meals-section">
          <h2 className="mb-2 text-sm font-semibold text-gray-700">Upcoming meals</h2>
          {mealPlans.length === 0 ? (
            <div className="rounded-lg bg-white p-6 text-center shadow">
              <p className="text-sm text-gray-500">No upcoming meal plans.</p>
            </div>
          ) : (
            <div className="space-y-2">
              {mealPlans.map((plan) => (
                <div
                  key={plan.id}
                  className="rounded-lg bg-white p-3 shadow"
                  data-testid={`public-meal-${plan.id}`}
                >
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs font-medium text-emerald-600">
                      {formatDate(plan.date)}
                    </span>
                    {plan.reactionCount > 0 && (
                      <span
                        className="text-xs text-gray-500"
                        data-testid={`public-meal-votes-${plan.id}`}
                        aria-label={`${plan.reactionCount} ${plan.reactionCount === 1 ? 'vote' : 'votes'}`}
                      >
                        👍 {plan.reactionCount}
                      </span>
                    )}
                  </div>
                  <h3 className="mt-1 text-sm font-medium text-gray-900">{plan.title}</h3>
                  {plan.description && (
                    <p className="mt-0.5 text-xs text-gray-500">{plan.description}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <section data-testid="public-ideas-section">
          <h2 className="mb-2 text-sm font-semibold text-gray-700">Meal ideas</h2>
          {ideas.length === 0 ? (
            <div className="rounded-lg bg-white p-6 text-center shadow">
              <p className="text-sm text-gray-500">No meal ideas yet.</p>
            </div>
          ) : (
            <ul className="space-y-2">
              {ideas.map((idea) => (
                <li
                  key={idea.id}
                  className="flex items-center justify-between rounded-lg bg-white p-3 shadow"
                  data-testid={`public-idea-${idea.id}`}
                >
                  <span className="truncate text-sm font-medium text-gray-900">
                    {idea.title}
                  </span>
                  <span
                    className="shrink-0 text-xs text-gray-500"
                    data-testid={`public-idea-votes-${idea.id}`}
                    aria-label={`${idea.reactionCount} ${idea.reactionCount === 1 ? 'vote' : 'votes'}`}
                  >
                    👍 {idea.reactionCount}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <p className="rounded-md bg-emerald-50 p-3 text-center text-xs text-emerald-700">
          Public viewers see meals, ideas and vote totals. Events
          and individual voter names are kept private to household
          members.
        </p>
      </main>
    </div>
  )
}
