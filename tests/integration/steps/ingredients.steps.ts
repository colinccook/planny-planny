// @Ingredients #IntegrationTesting #Backend !IngredientsList !AddIngredientForm
import { randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'
import { createBdd } from 'playwright-bdd'
import { test } from '../../support/fixtures'
import { getAdminClient } from '../../support/supabaseAdmin'

const { Given, Then } = createBdd(test)

Given('an ingredient has been planned {int} times', async ({ session }, count: number) => {
  const household = session.authedUser?.households[0]
  if (!household) throw new Error('No planning household')
  const admin = getAdminClient()
  const ingredient = await admin.from('ingredients')
    .insert({ household_id: household.id, name: 'Rice' }).select('id').single()
  if (ingredient.error) throw ingredient.error
  const meals = Array.from({ length: count }, () => ({
    id: randomUUID(), household_id: household.id, title: 'Rice bowl', date: '2025-03-01',
  }))
  const inserted = await admin.from('meal_plans').insert(meals)
  if (inserted.error) throw inserted.error
  const links = await admin.from('meal_plan_ingredients').insert(meals.map(meal => ({
    meal_plan_id: meal.id, ingredient_id: ingredient.data.id,
  })))
  if (links.error) throw links.error
})

Then('the ingredient shows {int} uses', async ({ page }, count: number) => {
  await expect(page.getByText(`Used ${count} times`, { exact: true })).toBeVisible()
})
