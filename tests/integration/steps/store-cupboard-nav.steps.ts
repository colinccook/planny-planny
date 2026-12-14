// @StoreCupboard #IntegrationTesting #Frontend !CupboardHeader !CupboardList !TabBar
import { expect, type Page } from '@playwright/test'
import { createBdd } from 'playwright-bdd'
import { test } from '../../support/fixtures'
import { getAdminClient } from '../../support/supabaseAdmin'

const { When, Then } = createBdd(test)

const cupboard = (url: URL) => url.pathname === '/rest/v1/meal_plans' &&
  url.searchParams.getAll('date').includes('lte.2099-12-31')

async function failCupboardRequests(page: Page) {
  await page.route(cupboard, route => route.fulfill({ status: 400, json: { message: 'Unavailable' } }))
}

When('my shopping list cannot load', async ({ page }) => {
  await failCupboardRequests(page)
  await page.goto('/store-cupboard')
})

Then('I can retry before sharing the empty list', async ({ page }) => {
  await expect(page.getByRole('alert')).toHaveText('Could not load your shopping list.')
  await expect(page.getByTestId('cupboard-empty')).toHaveCount(0)
  const share = page.getByRole('button', { name: 'Share shopping list' })
  await expect(share).toHaveCount(0)
  if (process.env.CAPTURE_RELIABILITY_SCREENSHOTS === 'true') {
    await page.screenshot({ path: 'docs/screenshots/store-cupboard/retry.png', animations: 'disabled' })
  }
  await page.unroute(cupboard)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByTestId('cupboard-empty')).toBeVisible()
  await expect(share).toBeEnabled()
})

Then("another planner's ingredient rename and warning appear without reloading", async ({ page, session }) => {
  const household = session.authedUser?.households[0]
  if (!household) throw new Error('No planning household')
  await expect(page.getByText('Tomato', { exact: true })).toBeVisible()
  const { error } = await getAdminClient().from('ingredients')
    .update({ document: { name: 'Cherry tomato', warning: true } })
    .eq('household_id', household.id).eq('name', 'Tomato')
  if (error) throw error
  const item = page.getByRole('button', { name: /Cherry tomato, used in/ })
  await expect(item.getByLabel('Warning')).toBeVisible()
  if (process.env.CAPTURE_RELIABILITY_SCREENSHOTS === 'true') {
    await page.screenshot({ path: 'docs/screenshots/store-cupboard/updated.png', animations: 'disabled' })
  }
})

When('a shopping list refresh fails', async ({ page, session }) => {
  const household = session.authedUser?.households[0]
  if (!household) throw new Error('No planning household')
  await expect(page.getByText('Tomato', { exact: true })).toBeVisible()
  await failCupboardRequests(page)
  const { error } = await getAdminClient().from('ingredients')
    .update({ document: { name: 'Plum tomato' } }).eq('household_id', household.id)
  if (error) throw error
})

Then('I must refresh the cached list before sharing', async ({ page }) => {
  await expect(page.getByRole('alert')).toContainText('out of date')
  await expect(page.getByText('Tomato', { exact: true })).toBeVisible()
  const share = page.getByRole('button', { name: 'Share shopping list' })
  await expect(share).toBeDisabled()
  if (process.env.CAPTURE_RELIABILITY_SCREENSHOTS === 'true') {
    await page.screenshot({ path: 'docs/screenshots/store-cupboard/stale.png', animations: 'disabled' })
  }
  await page.unroute(cupboard)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('Plum tomato', { exact: true })).toBeVisible()
  await expect(share).toBeEnabled()
})

// Real-app navigation step used by the store-cupboard integration features.
// The harness-driven steps that exercise the in-step HTML fixture live in
// `tests/component/steps/store-cupboard.steps.ts`.

When('I navigate to the store cupboard page', async ({ page }) => {
  await page.goto('/store-cupboard')
})
