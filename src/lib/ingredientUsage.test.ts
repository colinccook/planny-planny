// @Ingredients #UnitTesting #Backend
import { expect, it, vi } from 'vitest'
import { fetchIngredientUsage } from './ingredientUsage'

const range = vi.fn()
vi.mock('./supabase', () => ({
  supabase: {
    from: () => ({
      select() { return this },
      eq() { return this },
      order() { return this },
      range,
    }),
  },
}))

const row = { ingredient_id: 'a', meal_plans: { date: '2026-01-01' } }
const fullPage = Array.from({ length: 1000 }, () => row)

it.each([1000, 1002])('counts all %i links and retains the latest date', async (count) => {
  const rows = [...fullPage, { ...row, meal_plans: { date: '2026-02-01' } }, row].slice(0, count)
  range.mockImplementation((start: number, end: number) => ({ data: rows.slice(start, end + 1) }))
  expect(await fetchIngredientUsage('home')).toEqual([{
    ingredient_id: 'a', usage_count: count,
    last_planned_date: count === 1000 ? '2026-01-01' : '2026-02-01',
  }])
})

it('rejects incomplete counts if a later page fails', async () => {
  range.mockResolvedValueOnce({ data: fullPage }).mockResolvedValueOnce({ error: new Error('Offline') })
  await expect(fetchIngredientUsage('home')).rejects.toThrow('Offline')
})
