import type { SupabaseClient, RealtimeChannel } from '@supabase/supabase-js'
import type { QueryClient } from '@tanstack/react-query'
import type { Database } from '../types/database'
import {
  HOUSEHOLD_FILTERED_TABLES,
  invalidateAfter,
  type HouseholdTable,
} from './queryKeys'

/** Postgres operation type as reported by Supabase Realtime payloads. */
export type RealtimeEventType = 'INSERT' | 'UPDATE' | 'DELETE'

/** Callback fired for every realtime payload routed through the manager. */
export type RealtimeEventListener = (
  table: HouseholdTable,
  event: RealtimeEventType,
) => void

const REJOIN_BATCH_MS = 50

/**
 * Manages Supabase Realtime subscriptions scoped to a single household.
 * When the user switches households, the old channels are torn down
 * and new ones are created for the active household.
 *
 * The mapping from "table that changed" to "query keys that need
 * invalidating" lives in `src/lib/queryKeys.ts` (`invalidateAfter`),
 * not here. That keeps the dependency graph in one place so a new
 * derived query only needs to be added once.
 */
export class HouseholdRealtimeManager {
  private channels: RealtimeChannel[] = []
  private client: SupabaseClient<Database>
  private queryClient: QueryClient
  private currentHouseholdId: string | null = null
  private planningSubscribed = false
  private listener: RealtimeEventListener | null = null
  private generation = 0
  private refreshTimer: ReturnType<typeof setTimeout> | undefined
  private pendingRefresh = new Set<HouseholdTable>()

  constructor(client: SupabaseClient<Database>, queryClient: QueryClient) {
    this.client = client
    this.queryClient = queryClient
  }

  /**
   * Register (or replace) a callback that fires for every realtime row
   * change routed through this manager. Used to drive subtle sound
   * effects in sync with incoming events. Pass `null` to clear.
   */
  setEventListener(listener: RealtimeEventListener | null): void {
    this.listener = listener
  }

  private emit(table: HouseholdTable, event: string | undefined): void {
    if (!this.listener) return
    if (event !== 'INSERT' && event !== 'UPDATE' && event !== 'DELETE') return
    try {
      this.listener(table, event)
    } catch {
      // Listener errors must never break realtime invalidation.
    }
  }

  subscribe(householdId: string, includePlanning = false): void {
    this.unsubscribe()
    this.currentHouseholdId = householdId
    this.planningSubscribed = includePlanning
    const generation = this.generation

    const listen = (
      name: string,
      table: HouseholdTable,
      event: '*' | 'UPDATE' | 'INSERT',
      filter?: string,
    ) => {
      let joined = false
      const channel = this.client.channel(`${name}-${householdId}`)
      const receive = (payload?: { eventType?: string }) => {
        if (generation !== this.generation) return
        invalidateAfter(this.queryClient, table, householdId)
        this.emit(table, payload?.eventType)
      }
      const binding = { schema: 'public', table, ...(filter ? { filter } : {}) }
      if (event === '*') channel.on('postgres_changes', { ...binding, event }, receive)
      else if (event === 'UPDATE') channel.on('postgres_changes', { ...binding, event }, receive)
      else channel.on('postgres_changes', { ...binding, event }, receive)
      channel.subscribe((status) => {
        if (generation !== this.generation) return
        if (status !== 'SUBSCRIBED') {
          joined = false
        } else if (!joined) {
          joined = true
          this.pendingRefresh.add(table)
          if (this.refreshTimer !== undefined) return
          this.refreshTimer = setTimeout(() => {
            this.refreshTimer = undefined
            invalidateAfter(this.queryClient, [...this.pendingRefresh], householdId)
            this.pendingRefresh.clear()
          }, REJOIN_BATCH_MS)
        }
      })
      this.channels.push(channel)
    }

    for (const table of HOUSEHOLD_FILTERED_TABLES) {
      listen(table, table, '*', `household_id=eq.${householdId}`)
    }
    listen('households', 'households', 'UPDATE', `id=eq.${householdId}`)
    listen('meal-plan-ingredients', 'meal_plan_ingredients', '*')
    listen('household-portions', 'household_portions', '*', `household_id=eq.${householdId}`)
    if (includePlanning) {
      listen('planning-updates', 'planning_signals', 'UPDATE', `household_id=eq.${householdId}`)
      listen('planning-start', 'planning_signals', 'INSERT', `household_id=eq.${householdId}`)
    }
  }

  unsubscribe(): void {
    this.generation++
    clearTimeout(this.refreshTimer)
    this.refreshTimer = undefined
    this.pendingRefresh.clear()
    for (const channel of this.channels) {
      this.client.removeChannel(channel)
    }
    this.channels = []
    this.currentHouseholdId = null
    this.planningSubscribed = false
  }

  get householdId(): string | null {
    return this.currentHouseholdId
  }

  get includesPlanning(): boolean {
    return this.planningSubscribed
  }
}

// Re-exported for tests that previously asserted against the channel list.
export type { HouseholdTable }
