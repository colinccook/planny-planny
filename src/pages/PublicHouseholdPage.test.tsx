// @HouseholdSharing #UnitTesting #Frontend !PublicHouseholdPage
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { createMemoryRouter, MemoryRouter, RouterProvider, Routes, Route } from 'react-router-dom'

const mockFrom = vi.fn()

vi.mock('../lib/supabase', () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
  },
}))

import PublicHouseholdPage from './PublicHouseholdPage'

function createWrapper() {
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(
      MemoryRouter,
      { initialEntries: ['/shared/test-token'] },
      createElement(Routes, null,
        createElement(Route, { path: '/shared/:token', element: children })
      )
    )
  }
}

describe('PublicHouseholdPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows not found when token is invalid', async () => {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: null, error: { message: 'Not found' } }),
        }),
      }),
    })

    render(createElement(PublicHouseholdPage), { wrapper: createWrapper() })
    const errorMsg = await screen.findByText(/Shared plan not found/)
    expect(errorMsg).toBeDefined()
  })

  it('ignores a late failure from a previous link and clears errors on navigation', async () => {
    const failed = { data: null, error: new Error('Not found') }
    let finishSlow!: (result: typeof failed) => void
    const slow = new Promise<typeof failed>((resolve) => { finishSlow = resolve })
    const single = vi.fn().mockReturnValueOnce(slow).mockResolvedValueOnce(failed)
      .mockResolvedValue({ data: { id: 'b', name: 'Current household' }, error: null })
    mockFrom.mockImplementation((table: string) => {
      const empty = { data: [], error: null }
      const query = {
        select: () => query, eq: () => table === 'reactions' ? empty : query,
        single, gte: () => query, order: () => table === 'meal_ideas' ? empty : query,
        limit: () => empty,
      }
      return query
    })
    const router = createMemoryRouter([{ path: '/shared/:token', element: <PublicHouseholdPage /> }],
      { initialEntries: ['/shared/slow'] })
    render(<RouterProvider router={router} />)
    await act(() => router.navigate('/shared/invalid'))
    expect(await screen.findByText(/Shared plan not found/)).toBeDefined()
    await act(() => router.navigate('/shared/current'))
    await act(async () => { finishSlow(failed) })
    expect(screen.getByText('Current household')).toBeDefined()
  })

  it('shows household name and meal plans when valid', async () => {
    const mockHousehold = {
      id: 'h1',
      name: 'Smith Family',
      alias: null,
      default_adults: 2,
      default_children: 0,
      default_babies: 0,
      public_share_token: 'test-token',
      created_by: 'u1',
      created_at: '',
    }

    const mockPlans = [
      { id: 'mp1', household_id: 'h1', date: '2025-12-25', title: 'Christmas Dinner', description: 'Turkey and stuffing', created_by: 'u1', created_at: '', updated_at: '' },
    ]

    let callCount = 0
    mockFrom.mockImplementation((table: string) => {
      callCount++
      if (table === 'households') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({ data: mockHousehold, error: null }),
            }),
          }),
        }
      }
      if (table === 'meal_plans') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              gte: vi.fn().mockReturnValue({
                order: vi.fn().mockReturnValue({
                  limit: vi.fn().mockResolvedValue({ data: mockPlans, error: null }),
                }),
              }),
            }),
          }),
        }
      }
      if (table === 'meal_ideas') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              order: vi.fn().mockResolvedValue({
                data: [
                  { id: 'idea1', household_id: 'h1', title: 'Lasagne', created_by: 'u1', created_at: '' },
                ],
                error: null,
              }),
            }),
          }),
        }
      }
      // reactions
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValue({
            data: [
              { target_type: 'meal_plan', target_id: 'mp1' },
              { target_type: 'meal_plan', target_id: 'mp1' },
              { target_type: 'meal_idea', target_id: 'idea1' },
            ],
            error: null,
          }),
        }),
      }
    })

    render(createElement(PublicHouseholdPage), { wrapper: createWrapper() })
    const name = await screen.findByText('Smith Family')
    expect(name).toBeDefined()
    const plan = await screen.findByText('Christmas Dinner')
    expect(plan).toBeDefined()
    expect(screen.getByText('Turkey and stuffing')).toBeDefined()

    // Public viewers see ideas + vote totals.
    expect(await screen.findByText('Lasagne')).toBeDefined()
    expect(screen.getByTestId('public-meal-votes-mp1').textContent).toContain('2')
    expect(screen.getByTestId('public-idea-votes-idea1').textContent).toContain('1')

    // Public viewers do NOT see events or voter names anywhere.
    expect(screen.queryByText(/visitors/i)).toBeNull()

    // The unused callCount avoids a lint warning.
    expect(callCount).toBeGreaterThan(0)
  })
})
