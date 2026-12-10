// @MealCalendar #IntegrationTesting #Backend #DatabaseSchemas !AddMealView !CopyMealTray !EditRecordUnavailable
import { randomUUID } from 'node:crypto'
import { expect, type Page, type WebSocketRoute } from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import { createBdd } from 'playwright-bdd'
import type { Database } from '../../../src/types/database'
import { toDateString } from '../../../src/lib/dates'
import { test, type SessionHandle } from '../../support/fixtures'
import { getAdminClient } from '../../support/supabaseAdmin'
import { seedUserWithHouseholds, cleanupSeededUser } from '../../support/seed'

const { Given, When, Then } = createBdd(test)
const title = 'Family pasta'
const mealLookup = (url: URL) => url.pathname === '/rest/v1/meal_plans' && url.searchParams.has('id')

function planningIds(session: SessionHandle) {
  const user = session.authedUser
  if (!user) throw new Error('No planning user')
  const [household, otherHousehold] = user.households
  return { user, householdId: household.id, otherHouseholdId: otherHousehold.id }
}

function dateFromToday(offset = 0) {
  const date = new Date()
  date.setDate(date.getDate() + offset)
  return toDateString(date)
}

function checked<T>({ data, error }: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (error || data == null) throw new Error(error?.message ?? 'No row returned')
  return data
}

function signedOutClient() {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? 'http://127.0.0.1:54321'
  const key = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY
  if (!key) throw new Error('Set SUPABASE_ANON_KEY to the local Supabase anon key')
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

async function authenticatedClient(user: { email: string; password: string }) {
  const client = signedOutClient()
  const { error } = await client.auth.signInWithPassword({ email: user.email, password: user.password })
  if (error) throw error
  return client
}

function findMeal(session: SessionHandle) {
  return getAdminClient().from('meal_plans')
    .select('*, meal_plan_ingredients(ingredients(name))')
    .eq('household_id', planningIds(session).householdId)
    .eq('title', title)
    .single()
}

async function updateMealInBrowser(page: Page, newTitle: string) {
  await page.getByTestId('title-field').click()
  await page.getByTestId('meal-title-input').fill(newTitle)
  await page.getByRole('button', { name: 'Close tray' }).click()
  await page.getByRole('button', { name: 'Update Meal' }).click()
  await expect(page.getByTestId('meal-card').getByText(newTitle)).toBeVisible()
}

Given('I have signed into my planning household', async ({ session }) => {
  await session.signInAs([
    { name: 'Planning household', role: 'owner' },
    { name: 'Other household', role: 'owner' },
  ])
})

Given('my planning day contains a meal with an ingredient, reaction and outcome', async ({ session }) => {
  const { user, householdId } = planningIds(session)
  const admin = getAdminClient()
  const meal = checked(await admin.from('meal_plans')
    .insert({ household_id: householdId, title, date: dateFromToday() }).select('id').single())
  const ingredient = checked(await admin.from('ingredients')
    .insert({ household_id: householdId, name: 'Tomato' }).select('id').single())
  const rows = await Promise.all([
    admin.from('meal_plan_ingredients').insert({ meal_plan_id: meal.id, ingredient_id: ingredient.id }),
    admin.from('meal_outcomes').insert({ household_id: householdId, meal_plan_id: meal.id, status: 'as_planned' }),
    admin.from('reactions').insert({
      household_id: householdId, target_id: meal.id, target_type: 'meal_plan', emoji: '👍', user_id: user.userId,
    }),
  ])
  for (const { error } of rows) if (error) throw error
})

When('I open a {word} edit link for a missing record', async ({ page }, record: string) => {
  const resource = record === 'todo' ? 'todos/edit' : 'edit'
  await page.goto(`/calendar/${dateFromToday()}/${resource}/${randomUUID()}`)
})

Then('the {word} editor reports that the record is unavailable', async ({ page }, record: string) => {
  await expect(page.getByRole('alert')).toHaveText(`This ${record} is no longer available in this household.`)
  await expect(page.getByRole('link', { name: 'Back to day' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^(Save|Update) (Meal|Todo)$/ })).toHaveCount(0)
  if (process.env.CAPTURE_RELIABILITY_SCREENSHOTS === 'true') {
    await page.screenshot({ path: `docs/screenshots/${record}-edit-unavailable.png`, animations: 'disabled' })
  }
})

When('the meal lookup fails while opening its edit link', async ({ page, session }) => {
  const meal = checked(await findMeal(session))
  await page.route(mealLookup, (route) => route.fulfill({
    status: 500, headers: { 'access-control-allow-origin': '*' }, json: { message: 'Temporary test failure' },
  }))
  await page.goto(`/calendar/${meal.date}/edit/${meal.id}`)
})

Then('I can retry and update the original meal', async ({ page, session }) => {
  await expect(page.getByRole('alert')).toHaveText('Could not load this meal.')
  await expect(page.getByRole('button', { name: 'Save Meal' })).toHaveCount(0)
  if (process.env.CAPTURE_RELIABILITY_SCREENSHOTS === 'true') {
    await page.screenshot({ path: 'docs/screenshots/meal-edit-retry.png', animations: 'disabled' })
  }
  const meal = checked(await findMeal(session))
  await page.unroute(mealLookup)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByTestId('title-field')).toContainText(title)
  await updateMealInBrowser(page, 'Updated family pasta')
  const saved = checked(await getAdminClient().from('meal_plans').select('title').eq('id', meal.id).single())
  expect(saved.title).toBe('Updated family pasta')
})

When('I move the meal to tomorrow from its day view', async ({ page }) => {
  await page.goto(`/calendar/${dateFromToday()}`)
  await page.getByRole('button', { name: `Copy ${title}` }).click()
  await page.getByTestId('move-checkbox').check()
  await page.getByTestId(`date-option-${dateFromToday(1)}`).click()
  await page.getByTestId('confirm-copy-button').click()
  await expect(page.getByTestId('meal-card').getByText(title)).toHaveCount(0)
})

Then('the same meal, ingredient, reaction and outcome are present on the new day', async ({ session }) => {
  const admin = getAdminClient()
  const meal = checked(await findMeal(session))
  expect(meal.date).toBe(dateFromToday(1))
  expect(meal.meal_plan_ingredients).toEqual([{ ingredients: { name: 'Tomato' } }])
  const outcome = checked(await admin.from('meal_outcomes').select('status').eq('meal_plan_id', meal.id).single())
  const reaction = checked(await admin.from('reactions').select('emoji').eq('target_id', meal.id).single())
  expect(outcome.status).toBe('as_planned')
  expect(reaction.emoji).toBe('👍')
})

async function otherIngredient(session: SessionHandle) {
  return checked(await getAdminClient().from('ingredients')
    .insert({ household_id: planningIds(session).otherHouseholdId, name: 'Different household salt' })
    .select('id').single())
}

When('I save the meal with an ingredient from a different household', async ({ session }) => {
  const { user, householdId } = planningIds(session)
  const meal = checked(await findMeal(session))
  const ingredient = await otherIngredient(session)
  const client = await authenticatedClient(user)
  const { error } = await client.rpc('save_meal_plan', {
    p_meal_id: meal.id, p_household_id: householdId, p_date: meal.date,
    p_title: 'Partly saved meal', p_description: null, p_ingredient_ids: [ingredient.id],
  })
  expect(error?.message).toBe('Ingredient not found in this household')
})

Then('the original meal title and ingredient are still present', async ({ session }) => {
  const meal = checked(await findMeal(session))
  expect(meal.meal_plan_ingredients).toEqual([{ ingredients: { name: 'Tomato' } }])
})

Then('a {string} trying to save a meal in that household is {string}', async ({ session }, role: string, result: string) => {
  const { user, householdId } = planningIds(session)
  let guest: Awaited<ReturnType<typeof seedUserWithHouseholds>> | undefined
  try {
    let client = signedOutClient()
    if (role === 'owner') client = await authenticatedClient(user)
    if (role === 'member' || role === 'honoured_guest' || role === 'voting_guest') {
      guest = await seedUserWithHouseholds({ households: [{ name: 'Guest home', role: 'owner' }] })
      const { error } = await getAdminClient().from('household_members')
        .insert({ household_id: householdId, user_id: guest.userId, role })
      if (error) throw error
      client = await authenticatedClient(guest)
    }
    const { error } = await client.rpc('save_meal_plan', {
      p_household_id: householdId, p_date: dateFromToday(), p_title: 'Role test meal',
      p_description: null, p_ingredient_ids: [],
    })
    if (result === 'allowed') expect(error).toBeNull()
    else expect(error).not.toBeNull()
  } finally {
    if (guest) await cleanupSeededUser(guest)
  }
})

When('the source has a stale ingredient from another household and I try to copy it', async ({ session }) => {
  const { user, householdId } = planningIds(session)
  const meal = checked(await findMeal(session))
  const ingredient = await otherIngredient(session)
  const { error: seedError } = await getAdminClient().from('meal_plan_ingredients')
    .insert({ meal_plan_id: meal.id, ingredient_id: ingredient.id })
  if (seedError) throw seedError
  const client = await authenticatedClient(user)
  const { error } = await client.rpc('reschedule_meal_plan', {
    p_household_id: householdId, p_meal_id: meal.id, p_date: dateFromToday(1), p_copy: true,
  })
  expect(error?.message).toBe('Ingredient not found in this household')
})

Then('no meal is saved on the destination day', async ({ session }) => {
  const meals = checked(await getAdminClient().from('meal_plans').select('id')
    .eq('household_id', planningIds(session).householdId).eq('date', dateFromToday(1)))
  expect(meals).toHaveLength(0)
})

Then('a meal change from another device appears after my connection returns', async ({ page, browser, session }) => {
  const meal = checked(await findMeal(session))
  const { user } = planningIds(session)
  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  })
  session.extraContexts.push(context)
  const second = await context.newPage()
  await user.signIn(second)

  const sockets = new Set<WebSocketRoute>()
  let blocked = false
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, (socket) => {
    if (blocked) {
      socket.close({ code: 4000, reason: 'Connection interrupted' })
      return
    }
    socket.connectToServer()
    sockets.add(socket)
  })
  const editPath = `/calendar/${meal.date}/edit/${meal.id}`
  await page.goto(`/calendar/${meal.date}`)
  await expect(page.getByTestId('meal-card').getByText(title)).toBeVisible()
  await expect.poll(() => sockets.size).toBeGreaterThan(0)

  await second.goto(editPath)
  await updateMealInBrowser(second, 'Before disconnect')
  await expect(page.getByTestId('meal-card').getByText('Before disconnect')).toBeVisible()

  blocked = true
  for (const socket of sockets) socket.close({ code: 4000, reason: 'Connection interrupted' })
  await second.goto(editPath)
  await updateMealInBrowser(second, 'While disconnected')
  await expect(page.getByTestId('meal-card').getByText('Before disconnect')).toBeVisible()

  blocked = false
  await expect(page.getByTestId('meal-card').getByText('While disconnected')).toBeVisible({ timeout: 15_000 })
})
