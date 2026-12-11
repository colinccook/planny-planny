// @People #IntegrationTesting #HouseholdPlanning !SettingsPage !HouseholdPlanningSettings !DinerPlanningPage !PlanningOutcomesEditor !DayHeaderStrip !DayContextBadge !DayMealsSection !MealCard !MealGoalTray !OutcomeButton
import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { createBdd } from 'playwright-bdd'
import type { Database } from '../../../src/types/database'
import { test, performSignIn, type SessionHandle } from '../../support/fixtures'
import { cleanupSeededUser, seedUserWithHouseholds } from '../../support/seed'
import { getAdminClient } from '../../support/supabaseAdmin'

const { Given, When, Then } = createBdd(test)
const mealTitle = 'Roasted vegetable tray'
const day = '2026-04-06'
const goalName = 'Plan ahead'
const defaultPlan = { version: 1, diners: [], outcomes: [], encourage: false, roster_counts: false }
const settings = (page: Page) => page.getByTestId('household-planning')
const mealCard = (page: Page) => page.getByTestId('meal-card').filter({ hasText: mealTitle })

function owner(session: SessionHandle) {
  if (!session.authedUser) throw new Error('No signed-in planning household')
  return session.authedUser
}

function check<T>({ data, error }: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (error || data == null) throw new Error(error?.message ?? 'No row returned')
  return data
}

function anon() {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL
  const key = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY
  if (!url || !key) throw new Error('Set the local Supabase test environment variables.')
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

async function signIn(user: { email: string; password: string }) {
  const client = anon()
  const { error } = await client.auth.signInWithPassword({ email: user.email, password: user.password })
  if (error) throw error
  return client
}

async function mealId(householdId: string) {
  return check(await getAdminClient().from('meal_plans').select('id').eq('household_id', householdId)
    .eq('title', mealTitle).single()).id
}

async function seedPlanning(session: SessionHandle) {
  const user = owner(session)
  const home = user.households[0].id
  const client = await signIn(user)
  const goal = { id: randomUUID(), title: goalName, detail: null, archived: false, diner_id: null }
  const plan = {
    ...defaultPlan, encourage: true,
    diners: [{ id: randomUUID(), name: 'Private diner', category: 'child', birth_year: null, birth_month: null, archived: false }],
    outcomes: [goal],
  }
  expect(check(await client.rpc('save_household_planning', {
    p_household_id: home, p_revision: 0, p_document: plan,
  }))).toBe(1)
  return { home, client, plan, goal, meal: await mealId(home) }
}

async function addOutcome(page: Page, name: string) {
  await page.getByRole('button', { name: 'Add outcome', exact: true }).click()
  await page.getByLabel('Outcome name').fill(name)
  await page.getByRole('button', { name: 'Save outcome' }).click()
  await expect(page.getByText(name, { exact: true })).toBeVisible()
}

async function capture(page: Page, name: string) {
  if (process.env.CAPTURE_PLANNING_SCREENSHOTS === 'true') {
    await page.screenshot({ path: `docs/screenshots/planning/${name}.png`, animations: 'disabled' })
  }
}

Given('I own a household with a missed meal and a visitor', async ({ session }) => {
  const user = await session.signInAs([{ name: 'Willow Kitchen', role: 'owner' }])
  const household_id = user.households[0].id
  const admin = getAdminClient()
  const meal = check(await admin.from('meal_plans')
    .insert({ household_id, date: day, document: { title: mealTitle } }).select('id').single())
  const results = await Promise.all([
    admin.from('households').update({ document: { default_adults: 3, default_children: 0, default_babies: 0 } })
      .eq('id', household_id),
    admin.from('day_contexts').insert({ household_id, date: day, document: { event_name: 'Guest at dinner', extra_adults: 1 } }),
    admin.from('meal_outcomes').insert({ household_id, meal_plan_id: meal.id, status: 'did_not_happen',
      document: { reason: 'ate_out' } }),
  ])
  for (const { error } of results) if (error) throw error
})

When('I add a child called {string} without a birth date', async ({ page }, name: string) => {
  await page.goto('/settings')
  await settings(page).getByRole('link', { name: 'Add person' }).click()
  const form = page.locator('form').filter({ has: page.getByRole('heading', { name: 'Add person', level: 2 }) })
  await form.getByLabel('Name', { exact: true }).fill(name)
  await form.getByLabel('Portion category').selectOption('child')
  await expect(form.getByLabel('Month (optional)')).toBeDisabled()
  await form.getByRole('button', { name: 'Save person' }).click()
  await expect(settings(page).getByRole('link', { name: `${name} child` })).toBeVisible()
})

When('I add the personal outcome {string} for {string}', async ({ page }, outcome: string, name: string) => {
  await settings(page).getByRole('link', { name: `${name} child` }).click()
  await addOutcome(page, outcome)
  await capture(page, 'person')
})

When('I add the household outcome {string}', async ({ page }, name: string) => {
  await page.goto('/settings')
  await addOutcome(page, name)
  await settings(page).evaluate((panel) => panel.scrollIntoView({ block: 'center' }))
  await capture(page, 'people')
})

Then('I can switch from manual to People-based portions without losing the visitor', async ({ page }) => {
  await page.goto(`/calendar/${day}`)
  await expect(page.getByRole('img', { name: 'adults', exact: true }).locator('..')).toHaveText('4🧑')
  await expect(page.getByRole('img', { name: 'children', exact: true })).toHaveCount(0)
  await page.goto('/settings')
  await page.getByLabel('Use People for default headcounts').click()
  await expect(page.getByLabel('Use People for default headcounts')).toBeChecked()
  await page.goto(`/calendar/${day}`)
  await expect(page.getByRole('img', { name: 'adults', exact: true }).locator('..')).toHaveText('1🧑')
  await expect(page.getByRole('img', { name: 'children', exact: true }).locator('..')).toHaveText('1🧒')
})

Then('I can tick the personal and household outcomes without changing Meal status', async ({ page }) => {
  await mealCard(page).getByRole('button', { name: `Outcomes for ${mealTitle}` }).click()
  await expect(page.getByRole('checkbox', { name: 'None applied' })).toHaveCount(0)
  await page.getByRole('group', { name: 'Sam' }).getByRole('checkbox', { name: 'Try more vegetables' }).check()
  await page.getByRole('group', { name: 'Household' }).getByRole('checkbox', { name: 'Use whole ingredients' }).check()
  await page.getByRole('button', { name: 'Save outcomes' }).click()
  await expect(mealCard(page).getByText('Outcomes: 2 ticked')).toBeVisible()
  await expect(mealCard(page).getByText("Didn't happen")).toBeVisible()
})

Then('only encouragement offers an explicit {string} review', async ({ page }, none: string) => {
  await page.goto('/settings')
  await page.getByLabel('Encourage recording outcomes').click()
  await expect(page.getByLabel('Encourage recording outcomes')).toBeChecked()
  await page.goto(`/calendar/${day}`)
  await mealCard(page).getByRole('button', { name: `Outcomes: 2 ticked for ${mealTitle}` }).click()
  await capture(page, 'meal-outcomes')
  await page.getByRole('checkbox', { name: none }).check()
  await expect(page.getByRole('checkbox', { name: 'Try more vegetables' })).not.toBeChecked()
  await page.getByRole('button', { name: 'Save outcomes' }).click()
  await page.reload()
  await expect(mealCard(page).getByText(`Outcomes: ${none}`)).toBeVisible()
  await mealCard(page).getByRole('button', { name: `Outcomes: ${none} for ${mealTitle}` }).click()
  await page.getByRole('button', { name: 'Clear review' }).click()
  await expect(mealCard(page).getByText('Review outcomes')).toBeVisible()
  await expect(mealCard(page).getByText("Didn't happen")).toBeVisible()
})

Then('a {string} can see the meal but planning access is {string}', async ({ session, browser }, role: string, access: string) => {
  const { home, client, plan, goal, meal } = await seedPlanning(session)
  const allowed = access === 'allowed'
  const admin = getAdminClient()
  const share = randomUUID()
  const { error } = await admin.from('households').update({ public_share_token: share }).eq('id', home)
  if (error) throw error
  const other = role === 'owner' || role === 'public' ? undefined
    : await seedUserWithHouseholds({ households: [{ name: 'Separate household', role: 'owner' }] })
  try {
    if (other && (role === 'member' || role === 'honoured_guest' || role === 'voting_guest')) {
      const { error: joinError } = await admin.from('household_members').insert({
        household_id: home, user_id: other.userId, role,
      })
      if (joinError) throw joinError
    }
    const viewer = role === 'public' ? anon() : other ? await signIn(other) : client
    expect(check(await viewer.from('meal_plans').select('title:document->>title').eq('id', meal).single()))
      .toEqual({ title: mealTitle })
    const reads = await Promise.all([
      viewer.rpc('get_household_planning', { p_household_id: home }),
      viewer.rpc('get_meal_goal_reviews', { p_household_id: home, p_meal_ids: [meal] }),
      viewer.rpc('get_meal_planning_context', { p_household_id: home }),
    ])
    const writes = await Promise.all([
      viewer.rpc('save_household_planning', { p_household_id: home, p_revision: 1, p_document: plan }),
      viewer.rpc('change_meal_goal_review', { p_household_id: home, p_meal_id: meal, p_action: 'mcp_add', p_outcome_ids: [goal.id] }),
    ])
    for (const response of [...reads, ...writes]) {
      if (allowed) expect(response.error).toBeNull()
      else expect(response.error).toMatchObject({ code: '42501' })
    }
    const signals = await viewer.from('planning_signals').select('household_id').eq('household_id', home)
    if (role === 'public') expect(signals.error).toMatchObject({ code: '42501' })
    else expect(check(signals)).toEqual(allowed ? [{ household_id: home }] : [])

    if (other && role !== 'nonmember') {
      const { error: selectError } = await admin.from('profiles').update({ last_household_id: home }).eq('id', other.userId)
      if (selectError) throw selectError
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
      session.extraContexts.push(context)
      const page = await context.newPage()
      await performSignIn(page, other.email, other.password)
      await page.goto(`/calendar/${day}`)
      await expect(mealCard(page)).toBeVisible()
      if (allowed) await expect(mealCard(page).getByRole('button', { name: /^Outcomes/ })).toBeVisible()
      else await expect(mealCard(page).getByRole('button', { name: /outcomes/i })).toHaveCount(0)
    }
  } finally {
    if (other) await cleanupSeededUser(other)
  }
})

Then('stale and foreign changes are refused and review history follows the meal', async ({ session }) => {
  const { home, client, plan, goal, meal } = await seedPlanning(session)
  const review = { p_household_id: home, p_meal_id: meal, p_action: 'app', p_outcome_ids: [goal.id], p_revision: 0 }
  expect(check(await client.rpc('change_meal_goal_review', review))).toMatchObject({ revision: 1 })
  const stale = await client.rpc('change_meal_goal_review', { ...review, p_outcome_ids: [], p_none_applied: true })
  expect(stale.error).toMatchObject({ code: '40001' })
  const user = owner(session)
  const other = check(await getAdminClient().from('households')
    .insert({ created_by: user.userId, document: { name: 'Another home' } }).select('id, name').single())
  user.households.push({ ...other, role: 'owner' })
  expect((await getAdminClient().from('household_members').insert({
    household_id: other.id, user_id: user.userId, role: 'owner',
  })).error).toBeNull()
  expect((await client.rpc('change_meal_goal_review', { ...review, p_household_id: other.id })).error)
    .toMatchObject({ code: 'P0002' })
  const otherGoal = { ...goal, id: randomUUID() }
  check(await client.rpc('save_household_planning', {
    p_household_id: other.id, p_revision: 0, p_document: { ...defaultPlan, outcomes: [otherGoal] },
  }))
  const missingYear = await client.rpc('save_household_planning', {
    p_household_id: home, p_revision: 1, p_document: {
      ...plan, diners: [{ ...plan.diners[0], birth_month: 3 }],
    },
  })
  expect(missingYear.error).toMatchObject({ code: '22023' })
  const badGoal = await client.rpc('change_meal_goal_review', { ...review, p_revision: 1, p_outcome_ids: [otherGoal.id] })
  expect(badGoal.error).toMatchObject({ code: '22023' })

  const reschedule = { p_household_id: home, p_meal_id: meal, p_date: '2026-04-07' }
  const copy = check(await client.rpc('reschedule_meal_plan', { ...reschedule, p_copy: true }))
  const move = check(await client.rpc('reschedule_meal_plan', { ...reschedule, p_copy: false }))
  expect(move.id).toBe(meal)
  const loadReviews = () => client.rpc('get_meal_goal_reviews', { p_household_id: home, p_meal_ids: [meal, copy.id] })
  expect(check(await loadReviews())).toEqual([{ meal_id: meal, revision: 1, ticks: { [goal.id]: 'app' }, none_applied: false }])

  expect(check(await client.rpc('save_household_planning', {
    p_household_id: home, p_revision: 1, p_document: { ...plan, outcomes: [{ ...goal, archived: true }] },
  }))).toBe(2)
  expect((await client.rpc('save_household_planning', {
    p_household_id: home, p_revision: 1, p_document: plan,
  })).error).toMatchObject({ code: '40001' })
  expect((await client.rpc('change_meal_goal_review', {
    ...review, p_meal_id: copy.id, p_action: 'mcp_add',
  })).error).toMatchObject({ code: '22023' })
  expect(check(await loadReviews())).toHaveLength(1)
  expect((await client.from('meal_plans').delete().eq('id', meal)).error).toBeNull()
  expect(check(await loadReviews())).toEqual([])
})

Then('an open meal card reflects a review saved on another device', async ({ page, session }) => {
  const { home, client, goal, meal } = await seedPlanning(session)
  const joined = page.waitForEvent('websocket', { predicate: (socket) => socket.url().includes('/realtime/'), timeout: 10_000 })
  await page.goto(`/calendar/${day}`)
  await joined
  await expect(mealCard(page).getByText('Review outcomes')).toBeVisible()
  expect((await client.rpc('change_meal_goal_review', {
    p_household_id: home, p_meal_id: meal, p_action: 'app', p_revision: 0, p_outcome_ids: [goal.id],
  })).error).toBeNull()
  await expect(mealCard(page).getByText('Outcomes: 1 ticked')).toBeVisible()
})
