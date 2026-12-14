// @Todos #IntegrationTesting #Frontend !TodoDetailView !TodoList !EditRecordUnavailable
import { expect } from '@playwright/test'
import { createBdd } from 'playwright-bdd'
import { addDays, toDateString } from '../../../src/lib/dates'
import { test } from '../../support/fixtures'
import { getAdminClient } from '../../support/supabaseAdmin'

const { When, Then } = createBdd(test)
const todoLookup = (url: URL) => url.pathname === '/rest/v1/todo_items' && url.searchParams.has('id')
const title = 'Buy potatoes'

When('I open the date picker for a {word} todo {int} days from today', async ({ page, session }, mode: string, offset: number) => {
  const household = session.authedUser?.households[0]
  if (!household) throw new Error('No planning household')
  const date = toDateString(addDays(new Date(), offset))
  const admin = getAdminClient()
  const { error } = await admin.from('meal_plans').insert({ household_id: household.id, date, title: 'Potato pie' })
  if (error) throw error
  let path = 'add'
  if (mode === 'existing') {
    const todo = await admin.from('todo_items').insert({ household_id: household.id, date, title }).select('id').single()
    if (todo.error) throw todo.error
    path = `edit/${todo.data.id}`
  }
  await page.goto(`/calendar/${date}/todos/${path}`)
  await page.getByTestId('todo-date-field').click()
})

Then('the selected date shows its planned meal exactly once', async ({ page }) => {
  const date = new URL(page.url()).pathname.split('/')[2]
  const option = page.getByTestId(`todo-date-option-${date}`)
  await expect(option).toContainText('Selected')
  await expect(option.getByText('Potato pie')).toHaveCount(1)
  await expect(page.getByTestId(`todo-date-option-${toDateString(new Date())}`)).toBeVisible()
  if (process.env.CAPTURE_RELIABILITY_SCREENSHOTS === 'true' && page.url().includes('/todos/edit/')) {
    await option.scrollIntoViewIfNeeded()
    await page.screenshot({ path: 'docs/screenshots/todos/distant-date.png', animations: 'disabled' })
  }
  await option.click()
  await page.getByTestId('todo-title-field').click()
  await page.getByTestId('todo-title-input').fill('Prepare potatoes')
  await page.getByRole('button', { name: 'Close tray' }).click()
  await page.getByRole('button', { name: /^(Save|Update) Todo$/ }).click()
  await expect(page.getByText('Prepare potatoes', { exact: true })).toBeVisible()
})

When('the todo lookup fails while opening a real todo edit link', async ({ page, session }) => {
  const household = session.authedUser?.households[0]
  if (!household) throw new Error('No planning household')
  const date = toDateString(new Date())
  const { data, error } = await getAdminClient().from('todo_items')
    .insert({ household_id: household.id, date, title }).select('id').single()
  if (error || !data) throw new Error(error?.message ?? 'Could not seed todo')
  await page.route(todoLookup, (route) => route.fulfill({
    status: 500, headers: { 'access-control-allow-origin': '*' }, json: { message: 'Temporary test failure' },
  }))
  await page.goto(`/calendar/${date}/todos/edit/${data.id}`)
})

Then('I can retry and update the original todo', async ({ page }) => {
  await expect(page.getByRole('alert')).toHaveText('Could not load this todo.')
  await expect(page.getByRole('button', { name: 'Save Todo' })).toHaveCount(0)
  const id = page.url().split('/').at(-1)
  if (!id) throw new Error('Todo edit URL has no ID')
  await page.unroute(todoLookup)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByTestId('todo-title-field')).toContainText(title)
  await page.getByTestId('todo-title-field').click()
  await page.getByTestId('todo-title-input').fill('Buy carrots')
  await page.getByRole('button', { name: 'Close tray' }).click()
  await page.getByRole('button', { name: 'Update Todo' }).click()
  await expect(page.getByText('Buy carrots', { exact: true })).toBeVisible()
  const { data, error } = await getAdminClient().from('todo_items').select('title').eq('id', id).single()
  expect(error).toBeNull()
  expect(data?.title).toBe('Buy carrots')
})
