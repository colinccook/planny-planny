// Planny Planny — ChatGPT Plugin Edge Function
//
// This function acts as the backend for a ChatGPT Custom Action (REST)
// AND as an MCP (Model Context Protocol) server for ChatGPT's "New Plugin"
// form. It authenticates via a Supabase user JWT so all Supabase RLS
// policies apply — users can only see and mutate data in
// households they belong to.
//
// Current MCP endpoint (ChatGPT plugins and compatible MCP clients):
//   POST /chatgpt-plugin/mcp    MCP Streamable HTTP
//
// Legacy MCP endpoint (temporary compatibility path):
//   POST /chatgpt-plugin/sse    Hand-written JSON-RPC transport
//
// REST routes (full feature parity with the Planny Planny app):
//
//   Todos
//     GET    /chatgpt-plugin/todos              list todos
//     POST   /chatgpt-plugin/todos              create a todo
//     PATCH  /chatgpt-plugin/todos/:id          update title/date/note
//     POST   /chatgpt-plugin/todos/:id/complete mark as done
//     POST   /chatgpt-plugin/todos/:id/reopen   un-tick a todo
//     DELETE /chatgpt-plugin/todos/:id          delete permanently
//
//   Meals
//     GET    /chatgpt-plugin/meals              list meal plans (date range)
//     POST   /chatgpt-plugin/meals              add a meal
//     PATCH  /chatgpt-plugin/meals/:id          update title/date/description
//     DELETE /chatgpt-plugin/meals/:id          delete a meal
//     POST   /chatgpt-plugin/meals/:id/copy     copy (or move) to another date
//
//   Meal outcomes (did it actually happen?)
//     GET    /chatgpt-plugin/outcomes           list outcomes (date range)
//     PUT    /chatgpt-plugin/outcomes/:meal_id  upsert outcome for a meal
//     DELETE /chatgpt-plugin/outcomes/:meal_id  clear an outcome
//
//   Ideas
//     GET    /chatgpt-plugin/ideas              list meal ideas
//     POST   /chatgpt-plugin/ideas              propose an idea
//     DELETE /chatgpt-plugin/ideas/:id          delete an idea
//
//   Events (day contexts)
//     GET    /chatgpt-plugin/events             list events (date range)
//     POST   /chatgpt-plugin/events             create an event
//     PATCH  /chatgpt-plugin/events/:id         update an event
//     DELETE /chatgpt-plugin/events/:id         delete an event
//
//   Shopping list (store cupboard)
//     GET    /chatgpt-plugin/shopping-list      ingredients for upcoming meals
//
// Error shape:   { error: string }
// Success shape: documented in public/openapi.json

import { createClient } from 'npm:@supabase/supabase-js@2.117.2'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { withOAuthProtectedResource, withSupabase } from '@supabase/server'
import type { Database } from '../../../src/types/database.ts'
import type { ContentPatch } from '../../../src/lib/documentContent.ts'
import { canManagePlanning } from '../../../src/lib/permissions.ts'
import { createChatGptMcpServer, isPlanningEdit, LIST_MEALS_DEFAULT_LIMIT, LIST_MEALS_MAX_LIMIT, mealGoalAdd, mealGoalRemove, planningEdits } from '../_shared/chatgptTools.ts'
import {
  groupMealsByDish,
  type HistoryIngredient,
  type HistoryMealRow,
  collectHistoryRows,
  pageMealsByDate,
  parseMealCursor,
  summariseIngredients,
} from '../_shared/mealHistory.ts'
import { listPluginHouseholds, PluginHouseholdError, resolvePluginHousehold, switchPluginHousehold } from '../_shared/pluginHouseholds.ts'

type Client = ReturnType<typeof createClient<Database>>

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
}

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, ...headers, 'Content-Type': 'application/json' },
  })
}

function err(message: string, status = 400, headers: Record<string, string> = {}): Response {
  return json({ error: message }, status, headers)
}

// ─── OAuth discovery helpers ────────────────────────────────────────────
//
// Supabase Edge Functions receive requests with a rewritten, *internal*
// URL (the Kong gateway proxies to the edge runtime container), so
// `req.url`'s origin is never the public URL ChatGPT/OAuth clients used to
// reach us. We derive the public base from the `PLUGIN_PUBLIC_URL` secret
// instead (falls back to the local `supabase start` gateway for dev/CI).
//   supabase secrets set PLUGIN_PUBLIC_URL=https://<ref>.supabase.co/functions/v1

function publicFunctionsBase(): string {
  return Deno.env.get('PLUGIN_PUBLIC_URL') ?? 'http://127.0.0.1:54321/functions/v1'
}

function resourceServerBase(): string {
  return `${publicFunctionsBase()}/chatgpt-plugin`
}

function authorizationServerBase(): string {
  return `${publicFunctionsBase()}/chatgpt-plugin-auth`
}

function nativeAuthorizationServerBase(): string {
  const runtimeSupabaseUrl = Deno.env.get('SUPABASE_URL')
  const configured = Deno.env.get('PLUGIN_AUTH_URL')
    ?? Deno.env.get('SUPABASE_PUBLIC_URL')
    ?? (runtimeSupabaseUrl?.startsWith('http://kong:')
      ? 'http://127.0.0.1:54321'
      : runtimeSupabaseUrl)
    ?? ''
  return `${configured.replace(/\/+$/, '').replace(/\/auth\/v1$/, '')}/auth/v1`
}

function protectedResourceMetadataUrl(): string {
  return `${resourceServerBase()}/.well-known/oauth-protected-resource`
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

function weekFromToday(): string {
  const d = new Date()
  d.setDate(d.getDate() + 6)
  return d.toISOString().slice(0, 10)
}

function yearAgo(): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - 365)
  return d.toISOString().slice(0, 10)
}

const TODO_SELECT = 'id, title:document->>title, note:document->>note, date, completed_on, completed_at, user_id, created_at'
const MEAL_CONTENT = 'title:document->>title, description:document->>description'
const MEAL_SELECT = `id, ${MEAL_CONTENT}, date, household_id, created_at` as const
const IDEA_SELECT = `id, ${MEAL_CONTENT}, date, created_at` as const
const EVENT_SELECT =
  'id, date, end_date, event_name:document->>event_name, extra_adults:document->extra_adults, extra_children:document->extra_children, extra_babies:document->extra_babies, created_at'
const STATUS_SELECT = 'meal_plan_id, status, reason:document->>reason, note:document->>note'
const REST_STATUS_SELECT = `id, ${STATUS_SELECT}, recorded_by, created_at, updated_at` as const
const INGREDIENT_SELECT = 'id, name:document->>name, starred:document->starred, warning:document->warning'
const HISTORY_MEAL_SELECT =
  `id, title:document->>title, date, outcome:meal_outcomes(status), ingredients:meal_plan_ingredients(ingredients(${INGREDIENT_SELECT}))` as const

interface HistoryMealSelectRow {
  id: string
  title: string
  date: string
  outcome: { status: 'as_planned' | 'did_not_happen' }[] | { status: 'as_planned' | 'did_not_happen' } | null
  ingredients: { ingredients: IngredientProjection | null }[] | null
}

type IngredientProjection = Omit<HistoryIngredient, 'starred' | 'warning'> & { starred: unknown; warning: unknown }

function readIngredient({ id, name, starred, warning }: IngredientProjection): HistoryIngredient {
  if (typeof starred !== 'boolean' || typeof warning !== 'boolean') {
    throw new Error('Invalid ingredient flags in meal data.')
  }
  return { id, name, starred, warning }
}

function toHistoryMealRows(rows: unknown): HistoryMealRow[] {
  return ((rows ?? []) as HistoryMealSelectRow[]).map((row) => {
    const outcome = Array.isArray(row.outcome) ? row.outcome[0] : row.outcome
    return {
      id: row.id,
      title: row.title,
      date: row.date,
      outcome_status: outcome?.status ?? null,
      ingredients: (row.ingredients ?? [])
        .map((link) => link.ingredients)
        .filter((ingredient): ingredient is IngredientProjection => ingredient !== null)
        .map(readIngredient),
    }
  })
}

async function fetchHistoryMeals(
  supabase: Client,
  householdId: string,
  from: string,
  to: string,
): Promise<HistoryMealRow[]> {
  return collectHistoryRows(async (after, limit) => {
    let query = supabase
      .from('meal_plans')
      .select(HISTORY_MEAL_SELECT)
      .eq('household_id', householdId)
      .gte('date', from)
      .lte('date', to)
      .order('id')
      .limit(limit)
    if (after) query = query.gt('id', after)
    const { data, error } = await query
    if (error) throw new Error(error.message)
    return toHistoryMealRows(data)
  })
}

async function fetchHouseholdIngredients(supabase: Client, householdId: string) {
  return collectHistoryRows<HistoryIngredient>(async (after, limit) => {
    let query = supabase
      .from('ingredients')
      .select(INGREDIENT_SELECT)
      .eq('household_id', householdId)
      .order('id')
      .limit(limit)
    if (after) query = query.gt('id', after)
    const { data, error } = await query
    if (error) throw new Error(error.message)
    return (data ?? []).map(readIngredient)
  })
}

async function parseBody(req: Request): Promise<Record<string, unknown> | Response> {
  try {
    return await req.json() as Record<string, unknown>
  } catch {
    return err('Invalid JSON body')
  }
}

// ─── MCP tool definitions ──────────────────────────────────────────────────
//
// Exposed as MCP tools via the POST /sse endpoint (MCP Streamable-HTTP
// transport, 2025-03-26 spec). Each tool maps 1-to-1 with a REST route.

const MCP_TOOLS = [
  {
    name: 'list_households',
    description: 'List your households, roles, plugin access, and the active household shared with the app. No active household required.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'switch_household',
    description: 'Switch the active household for subsequent calls and in the app. Use an ID from list_households. Requires plugin access.',
    inputSchema: {
      type: 'object',
      properties: { household_id: { type: 'string', format: 'uuid' } },
      required: ['household_id'],
    },
  },
  // Todos
  {
    name: 'list_todos',
    description: 'List open (or completed) todo items for the household.',
    inputSchema: {
      type: 'object',
      properties: {
        completed: { type: 'boolean', description: 'true = show completed todos; omit or false = show open todos' },
      },
    },
  },
  {
    name: 'create_todo',
    description: 'Create a new todo item.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Todo title (required)' },
        date: { type: 'string', description: 'Due date (YYYY-MM-DD, optional)' },
        note: { type: 'string', description: 'Extra notes (optional)' },
      },
      required: ['title'],
    },
  },
  {
    name: 'update_todo',
    description: 'Update title, date, or note on an existing todo.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Todo ID (UUID)' },
        title: { type: 'string' },
        date: { type: 'string', description: 'YYYY-MM-DD' },
        note: { type: 'string' },
      },
      required: ['id'],
    },
  },
  {
    name: 'complete_todo',
    description: 'Mark a todo as done.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Todo ID' },
        completed_on: { type: 'string', description: 'Completion date YYYY-MM-DD (defaults to today)' },
      },
      required: ['id'],
    },
  },
  {
    name: 'reopen_todo',
    description: 'Un-tick a completed todo.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Todo ID' } },
      required: ['id'],
    },
  },
  {
    name: 'delete_todo',
    description: 'Delete a todo permanently.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Todo ID' } },
      required: ['id'],
    },
  },
  // Meals
  {
    name: 'list_meals',
    description: 'List meal plans for a date range.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Start date YYYY-MM-DD (defaults to today)' },
        to: { type: 'string', description: 'End date YYYY-MM-DD (defaults to today +6 days)' },
        limit: { type: 'integer', description: 'Maximum meals per page (default 100, max 365).' },
        cursor: { type: 'string', description: 'Use next_cursor from the previous page with the same date range.' },
      },
    },
  },
  {
    name: 'create_meal',
    description: 'Add a meal to the plan.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Meal title (required)' },
        date: { type: 'string', description: 'YYYY-MM-DD' },
        description: { type: 'string' },
      },
      required: ['title'],
    },
  },
  {
    name: 'update_meal',
    description: 'Update title, date, or description on an existing meal.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Meal ID' },
        title: { type: 'string' },
        date: { type: 'string', description: 'YYYY-MM-DD' },
        description: { type: 'string' },
      },
      required: ['id'],
    },
  },
  {
    name: 'copy_meal',
    description: 'Copy a meal to another date without changing the original.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Meal ID' },
        target_date: { type: 'string', description: 'Destination date YYYY-MM-DD' },
      },
      required: ['id', 'target_date'],
    },
  },
  {
    name: 'delete_meal',
    description: 'Delete a meal from the plan.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Meal ID' } },
      required: ['id'],
    },
  },
  // Outcomes
  {
    name: 'list_outcomes',
    description: 'List meal outcomes (did meals happen as planned?).',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'YYYY-MM-DD' },
        to: { type: 'string', description: 'YYYY-MM-DD' },
      },
    },
  },
  {
    name: 'upsert_outcome',
    description: 'Record whether a meal happened as planned or not.',
    inputSchema: {
      type: 'object',
      properties: {
        meal_id: { type: 'string', description: 'Meal ID' },
        status: { type: 'string', enum: ['as_planned', 'did_not_happen'] },
        reason: { type: 'string', description: 'Required when status=did_not_happen. One of: no_shopping, ate_out, unexpected_event, didnt_fancy_it, other' },
        note: { type: 'string' },
      },
      required: ['meal_id', 'status'],
    },
  },
  {
    name: 'delete_outcome',
    description: 'Clear the outcome for a meal (mark as unrecorded).',
    inputSchema: {
      type: 'object',
      properties: { meal_id: { type: 'string', description: 'Meal ID' } },
      required: ['meal_id'],
    },
  },
  // Ideas
  {
    name: 'list_ideas',
    description: 'List meal ideas.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'create_idea',
    description: 'Add a new meal idea.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Idea title (required)' },
        description: { type: 'string' },
        date: { type: 'string', description: 'YYYY-MM-DD (optional)' },
      },
      required: ['title'],
    },
  },
  {
    name: 'delete_idea',
    description: 'Delete a meal idea.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Idea ID' } },
      required: ['id'],
    },
  },
  // Events
  {
    name: 'list_events',
    description: 'List day events (visitor counts, etc.).',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'YYYY-MM-DD' },
        to: { type: 'string', description: 'YYYY-MM-DD' },
      },
    },
  },
  {
    name: 'create_event',
    description: 'Create a day event.',
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'YYYY-MM-DD' },
        end_date: { type: 'string', description: 'YYYY-MM-DD (optional)' },
        event_name: { type: 'string' },
        extra_adults: { type: 'integer' },
        extra_children: { type: 'integer' },
        extra_babies: { type: 'integer' },
      },
      required: ['date'],
    },
  },
  {
    name: 'update_event',
    description: 'Update a day event.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Event ID' },
        date: { type: 'string' },
        end_date: { type: 'string' },
        event_name: { type: 'string' },
        extra_adults: { type: 'integer' },
        extra_children: { type: 'integer' },
        extra_babies: { type: 'integer' },
      },
      required: ['id'],
    },
  },
  {
    name: 'delete_event',
    description: 'Delete a day event.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Event ID' } },
      required: ['id'],
    },
  },
  // Shopping list
  {
    name: 'get_shopping_list',
    description: 'Get the shopping list for upcoming meals.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'YYYY-MM-DD' },
        to: { type: 'string', description: 'YYYY-MM-DD' },
      },
    },
  },
  {
    name: 'get_meal_history',
    description: 'Summarise meal history as one entry per dish: how often it was planned, when it was last planned, outcomes and ingredients. Defaults to the past year.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'YYYY-MM-DD (defaults to a year ago)' },
        to: { type: 'string', description: 'YYYY-MM-DD (defaults to today)' },
      },
    },
  },
  {
    name: 'get_ingredient_stats',
    description: 'Rank household ingredients by how many planned meals used them. Defaults to the past year.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'YYYY-MM-DD (defaults to a year ago)' },
        to: { type: 'string', description: 'YYYY-MM-DD (defaults to today)' },
      },
    },
  },
] as const

// ─── MCP JSON-RPC helpers ─────────────────────────────────────────────────

interface McpRequest {
  jsonrpc: '2.0'
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

function mcpResult(id: string | number | null | undefined, result: unknown): Response {
  return new Response(
    JSON.stringify({ jsonrpc: '2.0', id: id ?? null, result }),
    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
  )
}

function mcpError(
  id: string | number | null | undefined,
  code: number,
  message: string,
  opts: { status?: number; headers?: Record<string, string> } = {},
): Response {
  // JSON-RPC errors are normally carried over HTTP 200 (the error lives in
  // the JSON body), but the MCP Authorization spec requires a real HTTP 401
  // with a `WWW-Authenticate` challenge for auth failures so OAuth-aware
  // clients (ChatGPT) know to kick off the discovery + login flow.
  return new Response(
    JSON.stringify({ jsonrpc: '2.0', id: id ?? null, error: { code, message } }),
    {
      status: opts.status ?? 200,
      headers: { ...corsHeaders, ...opts.headers, 'Content-Type': 'application/json' },
    },
  )
}

// ─── MCP tool executor ────────────────────────────────────────────────────
//
// Translates an MCP tools/call into a Supabase operation and returns an
// MCP-shaped content array.

async function executeMcpTool(
  toolName: string,
  args: Record<string, unknown>,
  supabase: Client,
  userId: string,
  householdId: string,
): Promise<unknown> {
  const hid = householdId

  // ── Todos ──────────────────────────────────────────────────────────────

  if (toolName === 'list_todos') {
    const completed = args.completed === true
    let q = supabase
      .from('todo_items')
      .select(TODO_SELECT)
      .eq('household_id', hid)
      .order('date', { ascending: true })
      .order('created_at', { ascending: true })
    if (completed) {
      q = q.not('completed_on', 'is', null)
    } else {
      q = q.is('completed_on', null)
    }
    const { data, error } = await q
    if (error) throw new Error(error.message)
    return { todos: data }
  }

  if (toolName === 'create_todo') {
    const title = args.title
    if (typeof title !== 'string' || !title) throw new Error('title is required')
    const { data, error } = await supabase
      .from('todo_items')
      .insert({
        household_id: hid,
        user_id: userId,
        date: typeof args.date === 'string' ? args.date : today(),
        document: { title, note: typeof args.note === 'string' ? args.note : null },
      })
      .select(TODO_SELECT)
      .single()
    if (error) throw new Error(error.message)
    return { todo: data }
  }

  if (toolName === 'update_todo') {
    const id = args.id
    if (typeof id !== 'string') throw new Error('id is required')
    const document: ContentPatch<'todo_items'> = {}
    if (typeof args.title === 'string') document.title = args.title
    if (typeof args.note === 'string' || args.note === null) document.note = args.note
    const date = typeof args.date === 'string' ? args.date : undefined
    if (date === undefined && Object.keys(document).length === 0) throw new Error('No fields to update')
    const { data, error } = await supabase
      .from('todo_items')
      .update({ date, document })
      .eq('id', id)
      .eq('household_id', hid)
      .select(TODO_SELECT)
      .single()
    if (error) throw new Error(error.message)
    if (!data) throw new Error('Todo not found')
    return { todo: data }
  }

  if (toolName === 'complete_todo') {
    const id = args.id
    if (typeof id !== 'string') throw new Error('id is required')
    const completedOn = typeof args.completed_on === 'string'
      ? args.completed_on
      : new Date().toISOString().slice(0, 10)
    const { data, error } = await supabase
      .from('todo_items')
      .update({ completed_on: completedOn, completed_at: new Date().toISOString() })
      .eq('id', id)
      .eq('household_id', hid)
      .select(TODO_SELECT)
      .single()
    if (error) throw new Error(error.message)
    if (!data) throw new Error('Todo not found')
    return { todo: data }
  }

  if (toolName === 'reopen_todo') {
    const id = args.id
    if (typeof id !== 'string') throw new Error('id is required')
    const { data, error } = await supabase
      .from('todo_items')
      .update({ completed_on: null, completed_at: null })
      .eq('id', id)
      .eq('household_id', hid)
      .select(TODO_SELECT)
      .single()
    if (error) throw new Error(error.message)
    if (!data) throw new Error('Todo not found')
    return { todo: data }
  }

  if (toolName === 'delete_todo') {
    const id = args.id
    if (typeof id !== 'string') throw new Error('id is required')
    const { data, error } = await supabase
      .from('todo_items')
      .delete()
      .eq('id', id)
      .eq('household_id', hid)
      .select('id')
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) throw new Error('Todo not found')
    return { deleted: true }
  }

  // ── Meals ──────────────────────────────────────────────────────────────

  if (toolName === 'list_meals') {
    const from = typeof args.from === 'string' ? args.from : today()
    const to = typeof args.to === 'string' ? args.to : weekFromToday()
    const limit = typeof args.limit === 'number'
      ? Math.min(Math.max(Math.trunc(args.limit), 1), LIST_MEALS_MAX_LIMIT)
      : LIST_MEALS_DEFAULT_LIMIT
    const cursor = typeof args.cursor === 'string' ? parseMealCursor(args.cursor) : undefined
    let query = supabase
      .from('meal_plans')
      .select(`id, ${MEAL_CONTENT}, date, created_at, ingredients:meal_plan_ingredients(ingredients(name:document->>name))`)
      .eq('household_id', hid)
      .gte('date', from)
      .lte('date', to)
      .order('date', { ascending: true })
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(limit + 1)
    if (cursor) {
      const { date, created_at: created, id } = cursor
      query = query.or(
        `date.gt.${date},and(date.eq.${date},created_at.gt.${created}),and(date.eq.${date},created_at.eq.${created},id.gt.${id})`,
      )
    }
    const { data, error } = await query
    if (error) throw new Error(error.message)
    interface ListedMealRow {
      id: string
      title: string
      description: string | null
      date: string
      created_at: string
      ingredients: { ingredients: { name: string } | null }[] | null
    }
    const rows = (data ?? []) as unknown as ListedMealRow[]
    const { page, has_more, next_from, next_cursor } = pageMealsByDate(rows, limit)
    const meals = page.map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description,
      date: row.date,
      ingredients: (row.ingredients ?? [])
        .map((link) => link.ingredients?.name)
        .filter((name): name is string => typeof name === 'string')
        .sort((a, b) => a.localeCompare(b)),
    }))
    return { meals, has_more, next_from, next_cursor }
  }

  if (toolName === 'get_meal_history') {
    const from = typeof args.from === 'string' ? args.from : yearAgo()
    const to = typeof args.to === 'string' ? args.to : today()
    const rows = await fetchHistoryMeals(supabase, hid, from, to)
    return { from, to, total_meals: rows.length, dishes: groupMealsByDish(rows, today()) }
  }

  if (toolName === 'get_ingredient_stats') {
    const from = typeof args.from === 'string' ? args.from : yearAgo()
    const to = typeof args.to === 'string' ? args.to : today()
    const [rows, householdIngredients] = await Promise.all([
      fetchHistoryMeals(supabase, hid, from, to),
      fetchHouseholdIngredients(supabase, hid),
    ])
    return {
      from,
      to,
      ingredients: summariseIngredients(rows, householdIngredients),
    }
  }

  if (toolName === 'create_meal') {
    const title = args.title
    if (typeof title !== 'string' || !title) throw new Error('title is required')
    const { data, error } = await supabase
      .from('meal_plans')
      .insert({
        household_id: hid,
        date: typeof args.date === 'string' ? args.date : new Date().toISOString().slice(0, 10),
        document: { title, description: typeof args.description === 'string' ? args.description : null },
      })
      .select(MEAL_SELECT)
      .single()
    if (error) throw new Error(error.message)
    return { meal: data }
  }

  if (toolName === 'update_meal') {
    const id = args.id
    if (typeof id !== 'string') throw new Error('id is required')
    const document: ContentPatch<'meal_plans'> = {}
    if (typeof args.title === 'string') document.title = args.title
    if (typeof args.description === 'string' || args.description === null) document.description = args.description
    const date = typeof args.date === 'string' ? args.date : undefined
    if (date === undefined && Object.keys(document).length === 0) throw new Error('No fields to update')
    const { data, error } = await supabase
      .from('meal_plans')
      .update({ date, document })
      .eq('id', id)
      .eq('household_id', hid)
      .select(MEAL_SELECT)
      .single()
    if (error) throw new Error(error.message)
    if (!data) throw new Error('Meal not found')
    return { meal: data }
  }

  if (toolName === 'copy_meal' || toolName === 'move_meal') {
    const id = args.id
    const targetDate = args.target_date
    if (typeof id !== 'string') throw new Error('id is required')
    if (typeof targetDate !== 'string') throw new Error('target_date is required')
    const { data, error } = await supabase
      .rpc('reschedule_meal_plan', {
        p_household_id: hid, p_meal_id: id, p_date: targetDate, p_copy: toolName === 'copy_meal',
      })
      .select(MEAL_SELECT)
      .single()
    if (error) throw new Error(error.message)
    if (!data) throw new Error('Meal not found')
    return { meal: data }
  }

  if (toolName === 'delete_meal') {
    const id = args.id
    if (typeof id !== 'string') throw new Error('id is required')
    const { data, error } = await supabase
      .from('meal_plans')
      .delete()
      .eq('id', id)
      .eq('household_id', hid)
      .select('id')
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) throw new Error('Meal not found')
    return { deleted: true }
  }

  // ── Outcomes ────────────────────────────────────────────────────────────

  if (toolName === 'list_outcomes') {
    const from = typeof args.from === 'string' ? args.from : new Date().toISOString().slice(0, 10)
    const to = typeof args.to === 'string' ? args.to : (() => {
      const d = new Date(); d.setDate(d.getDate() + 6); return d.toISOString().slice(0, 10)
    })()
    const { data, error } = await supabase
      .from('meal_outcomes')
      .select(`${STATUS_SELECT}, meal_plans!inner(date, title:document->>title)`)
      .eq('household_id', hid)
      .gte('meal_plans.date', from)
      .lte('meal_plans.date', to)
    if (error) throw new Error(error.message)
    return {
      outcomes: (data ?? []).map(({ meal_plan_id, ...outcome }) => ({
        meal_id: meal_plan_id,
        ...outcome,
      })),
    }
  }

  if (toolName === 'upsert_outcome') {
    const mealId = args.meal_id
    const status = args.status
    if (typeof mealId !== 'string') throw new Error('meal_id is required')
    if (status !== 'as_planned' && status !== 'did_not_happen') throw new Error('Invalid meal status')
    const { data: meal, error: mealError } = await supabase
      .from('meal_plans')
      .select('id')
      .eq('id', mealId)
      .eq('household_id', hid)
      .maybeSingle()
    if (mealError) throw new Error(mealError.message)
    if (!meal) throw new Error('Meal not found')

    const reason = status === 'as_planned' ? null : args.reason
    const note = status === 'as_planned' ? null : args.note
    const { data, error } = await supabase
      .from('meal_outcomes')
      .upsert(
        {
          meal_plan_id: mealId,
          household_id: hid,
          status,
          document: {
            reason: typeof reason === 'string' ? reason : null,
            note: typeof note === 'string' ? note : null,
          },
          recorded_by: userId,
        },
        { onConflict: 'meal_plan_id' },
      )
      .select(STATUS_SELECT)
      .single()
    if (error) throw new Error(error.message)
    return {
      outcome: {
        meal_id: data.meal_plan_id,
        status: data.status,
        reason: data.reason,
        note: data.note,
      },
    }
  }

  if (toolName === 'delete_outcome') {
    const mealId = args.meal_id
    if (typeof mealId !== 'string') throw new Error('meal_id is required')
    const { data, error } = await supabase
      .from('meal_outcomes')
      .delete()
      .eq('meal_plan_id', mealId)
      .eq('household_id', hid)
      .select('meal_plan_id')
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) throw new Error('Meal outcome not found')
    return { deleted: true }
  }

  // ── Ideas ──────────────────────────────────────────────────────────────

  if (toolName === 'list_ideas') {
    const { data, error } = await supabase
      .from('meal_ideas')
      .select(IDEA_SELECT)
      .eq('household_id', hid)
      .order('created_at', { ascending: false })
      .limit(50)
    if (error) throw new Error(error.message)
    return { ideas: data }
  }

  if (toolName === 'create_idea') {
    const title = args.title
    if (typeof title !== 'string' || !title) throw new Error('title is required')
    const { data, error } = await supabase
      .from('meal_ideas')
      .insert({
        household_id: hid,
        document: { title, description: typeof args.description === 'string' ? args.description : null },
        date: typeof args.date === 'string' ? args.date : today(),
      })
      .select(IDEA_SELECT)
      .single()
    if (error) throw new Error(error.message)
    return { idea: data }
  }

  if (toolName === 'delete_idea') {
    const id = args.id
    if (typeof id !== 'string') throw new Error('id is required')
    const { data, error } = await supabase
      .from('meal_ideas')
      .delete()
      .eq('id', id)
      .eq('household_id', hid)
      .select('id')
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) throw new Error('Meal idea not found')
    return { deleted: true }
  }

  // ── Events ─────────────────────────────────────────────────────────────

  if (toolName === 'list_events') {
    const from = typeof args.from === 'string' ? args.from : new Date().toISOString().slice(0, 10)
    const to = typeof args.to === 'string' ? args.to : (() => {
      const d = new Date(); d.setDate(d.getDate() + 6); return d.toISOString().slice(0, 10)
    })()
    const { data, error } = await supabase
      .from('day_contexts')
      .select(EVENT_SELECT)
      .eq('household_id', hid)
      .lte('date', to)
      .or(`end_date.gte.${from},and(end_date.is.null,date.gte.${from})`)
      .order('date', { ascending: true })
    if (error) throw new Error(error.message)
    return { events: data }
  }

  if (toolName === 'create_event') {
    if (typeof args.date !== 'string' || !args.date) throw new Error('date is required')
    const { data, error } = await supabase
      .from('day_contexts')
      .insert({
        household_id: hid,
        date: args.date,
        end_date: typeof args.end_date === 'string' ? args.end_date : null,
        document: {
          event_name: typeof args.event_name === 'string' ? args.event_name : null,
          extra_adults: typeof args.extra_adults === 'number' ? args.extra_adults : 0,
          extra_children: typeof args.extra_children === 'number' ? args.extra_children : 0,
          extra_babies: typeof args.extra_babies === 'number' ? args.extra_babies : 0,
        },
      })
      .select(EVENT_SELECT)
      .single()
    if (error) throw new Error(error.message)
    return { event: data }
  }

  if (toolName === 'update_event') {
    const id = args.id
    if (typeof id !== 'string') throw new Error('id is required')
    const document: ContentPatch<'day_contexts'> = {}
    const date = typeof args.date === 'string' ? args.date : undefined
    const end_date = typeof args.end_date === 'string' || args.end_date === null ? args.end_date : undefined
    if (typeof args.event_name === 'string' || args.event_name === null) document.event_name = args.event_name
    if (typeof args.extra_adults === 'number') document.extra_adults = args.extra_adults
    if (typeof args.extra_children === 'number') document.extra_children = args.extra_children
    if (typeof args.extra_babies === 'number') document.extra_babies = args.extra_babies
    if (date === undefined && end_date === undefined && Object.keys(document).length === 0) throw new Error('No fields to update')
    const { data, error } = await supabase
      .from('day_contexts')
      .update({ date, end_date, document })
      .eq('id', id)
      .eq('household_id', hid)
      .select(EVENT_SELECT)
      .single()
    if (error) throw new Error(error.message)
    if (!data) throw new Error('Event not found')
    return { event: data }
  }

  if (toolName === 'delete_event') {
    const id = args.id
    if (typeof id !== 'string') throw new Error('id is required')
    const { data, error } = await supabase
      .from('day_contexts')
      .delete()
      .eq('id', id)
      .eq('household_id', hid)
      .select('id')
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) throw new Error('Event not found')
    return { deleted: true }
  }

  // ── Shopping list ──────────────────────────────────────────────────────

  if (toolName === 'get_shopping_list') {
    const from = typeof args.from === 'string' ? args.from : new Date().toISOString().slice(0, 10)
    const to = typeof args.to === 'string' ? args.to : (() => {
      const d = new Date(); d.setDate(d.getDate() + 6); return d.toISOString().slice(0, 10)
    })()
    const { data: meals, error } = await supabase
      .from('meal_plans')
      .select(`id, title:document->>title, date, ingredients:meal_plan_ingredients(ingredient_id, ingredients(${INGREDIENT_SELECT}))`)
      .eq('household_id', hid)
      .gte('date', from)
      .lte('date', to)
      .order('date', { ascending: true })
    if (error) throw new Error(error.message)
    interface IngRow {
      ingredient_id: string
      ingredients: { id: string; name: string; starred: boolean; warning: boolean } | null
    }
    interface MealRow { id: string; title: string; date: string; ingredients: IngRow[] }
    const mealList = (meals ?? []) as unknown as MealRow[]
    const map = new Map<string, {
      name: string
      starred: boolean
      warning: boolean
      meal_count: number
      meals: { title: string; date: string }[]
    }>()
    for (const meal of mealList) {
      for (const ing of (meal.ingredients ?? [])) {
        if (!ing.ingredients) continue
        const key = ing.ingredients.id
        if (!map.has(key)) {
          map.set(key, {
            name: ing.ingredients.name,
            starred: ing.ingredients.starred,
            warning: ing.ingredients.warning,
            meal_count: 0,
            meals: [],
          })
        }
        const entry = map.get(key)
        if (entry) {
          entry.meal_count++
          entry.meals.push({ title: meal.title, date: meal.date })
        }
      }
    }
    const shopping_list = [...map.values()].sort((a, b) => {
      if (a.starred && !b.starred) return -1
      if (!a.starred && b.starred) return 1
      return a.name.localeCompare(b.name)
    })
    return { shopping_list }
  }

  throw new Error(`Unknown tool: ${toolName}`)
}

async function executePluginTool(
  toolName: string,
  args: Record<string, unknown>,
  req: Request,
  supabase: Client,
  userId: string,
) {
  if (toolName === 'list_households') return await listPluginHouseholds(supabase, userId)
  if (toolName === 'switch_household') {
    if (typeof args.household_id !== 'string' || !args.household_id) {
      throw new Error('household_id is required. Use an ID from list_households.')
    }
    return await switchPluginHousehold(supabase, userId, args.household_id)
  }
  const household = await resolvePluginHousehold(
    supabase, userId, new URL(req.url).searchParams.get('household_id'),
  )
  if (isPlanningEdit(toolName)) {
    if (!canManagePlanning(household.role)) {
      throw new PluginHouseholdError('Only household Owners and Members can edit planning details.', -32003)
    }
    const { household_id, revision, confirmed, ...patch } = planningEdits[toolName].parse(args)
    if (household_id !== household.id) {
      throw new PluginHouseholdError('The selected household changed. Read planning context and confirm again.', -32003)
    }
    if ('detail' in patch && patch.detail === '') patch.detail = null
    const { data, error } = await supabase.rpc('edit_connector_planning', {
      p_household_id: household.id, p_revision: revision, p_action: toolName, p_patch: patch, p_confirmed: confirmed,
    })
    if (error) {
      if (error.code === '40001') throw new Error('Planning details changed. Read the latest context and confirm again.')
      throw new Error(error.message)
    }
    return data
  }
  if (toolName === 'get_meal_planning_context' || toolName === 'add_meal_goal_ticks' || toolName === 'remove_meal_goal_ticks') {
    if (!canManagePlanning(household.role)) {
      throw new PluginHouseholdError('Only household Owners and Members can access planning details.', -32003)
    }
    if (toolName === 'get_meal_planning_context') {
      const { data, error } = await supabase.rpc('get_meal_planning_context', { p_household_id: household.id })
      if (error) throw new Error(error.message)
      return data
    }
    const isAdd = toolName === 'add_meal_goal_ticks'
    const update = isAdd ? mealGoalAdd.parse(args) : mealGoalRemove.parse(args)
    const ids = 'outcomes' in update ? update.outcomes.map(({ outcome_id }) => outcome_id) : update.outcome_ids
    const { data, error } = await supabase.rpc('change_meal_goal_review', {
      p_household_id: household.id, p_meal_id: update.meal_id, p_outcome_ids: ids,
      p_action: isAdd ? 'mcp_add' : 'mcp_remove',
    })
    if (error) throw new Error(error.message)
    return data
  }
  return await executeMcpTool(toolName, args, supabase, userId, household.id)
}

const currentMcpHandler = withOAuthProtectedResource(
  {
    resourceServer: `${resourceServerBase()}/mcp`,
    authorizationServer: nativeAuthorizationServerBase(),
  },
  withSupabase<Database>(
    { auth: 'user' },
    async (req, { supabase }) => {
      const handler = createMcpHandler(() => {
        return createChatGptMcpServer(async (toolName, args) => {
          const { data: { user }, error } = await supabase.auth.getUser()
          if (error || !user) {
            throw new Error('The authenticated Planny Planny user could not be resolved.')
          }
          return await executePluginTool(toolName, args, req, supabase, user.id)
        })
      }, {
        legacy: 'stateless',
        onerror: (error) => console.error('MCP request failed:', error.message),
      })

      return handler.fetch(req)
    },
  ),
)

// ─── MCP Streamable-HTTP handler ─────────────────────────────────────────
//
// Called for POST /sse.  Parses a JSON-RPC 2.0 message, handles MCP
// lifecycle methods without auth, and delegates tools/call to
// executeMcpTool (which requires auth + a resolved household).

async function handleMcp(
  req: Request,
  supabaseUrl: string,
  supabaseAnonKey: string,
): Promise<Response> {
  let body: McpRequest
  try {
    body = await req.json() as McpRequest
  } catch {
    return mcpError(null, -32700, 'Parse error — invalid JSON')
  }

  const { id, method, params = {} } = body

  // ── initialize ────────────────────────────────────────────────────────
  if (method === 'initialize') {
    return mcpResult(id, {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'Planny Planny', version: '1.0.0' },
    })
  }

  // ── notifications/initialized ─────────────────────────────────────────
  if (method === 'notifications/initialized') {
    // Notification — no response body needed.
    return new Response(null, { status: 204, headers: corsHeaders })
  }

  // ── tools/list ────────────────────────────────────────────────────────
  if (method === 'tools/list') {
    return mcpResult(id, { tools: MCP_TOOLS })
  }

  // ── tools/call ────────────────────────────────────────────────────────
  if (method === 'tools/call') {
    // Auth is required for data access.
    const authHeader = req.headers.get('Authorization') ?? ''
    const supabase = createClient<Database>(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    })
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return mcpError(id, -32001, 'Unauthorised — provide a valid Supabase JWT', {
        status: 401,
        headers: { 'WWW-Authenticate': `Bearer resource_metadata="${protectedResourceMetadataUrl()}"` },
      })
    }

    const toolName = typeof params.name === 'string' ? params.name : ''
    const toolArgs = (params.arguments ?? {}) as Record<string, unknown>

    try {
      const result = await executePluginTool(toolName, toolArgs, req, supabase, user.id)
      return mcpResult(id, {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      })
    } catch (e) {
      // Log the full error server-side; only the message (never a stack trace)
      // is returned to the client.
      console.error('MCP tools/call error:', e)
      const msg = e instanceof Error ? e.message : 'Internal error'
      return mcpError(id, e instanceof PluginHouseholdError ? e.code : -32603, msg)
    }
  }

  return mcpError(id, -32601, `Method not found: ${method}`)
}

Deno.serve(async (req: Request) => {
  // CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''

  // Parse path early — needed to route the MCP endpoint before auth.
  const url = new URL(req.url)
  // Strip the function mount path (/chatgpt-plugin) so path parsing works
  // both locally (where Deno serves the function at /) and on the hosted
  // Supabase edge (where it is mounted at /functions/v1/chatgpt-plugin).
  const stripped = url.pathname
    .replace(/^\/functions\/v1\/chatgpt-plugin/, '')
    .replace(/^\/chatgpt-plugin/, '')
    .replace(/^\//, '')
  const pathParts = stripped.split('/').filter(Boolean)

  // resource = "todos" | "meals" | "ideas" | "events" | "outcomes" |
  // "shopping-list" | "mcp" | "sse" | ".well-known"
  const resource = pathParts[0] ?? ''

  // ── Current MCP Streamable HTTP endpoint ──────────────────────────────
  // The supported server and Supabase Auth middleware handle protocol
  // negotiation, OAuth protected-resource discovery and JWT verification.
  if (resource === 'mcp' || resource === 'oauth-protected-resource') {
    return await currentMcpHandler(req)
  }

  // ── OAuth Protected Resource Metadata (RFC 9728) ─────────────────────
  // GET /.well-known/oauth-protected-resource — no auth. Tells MCP clients
  // (like ChatGPT) which authorization server issues tokens for this
  // resource, so they can discover the OAuth flow instead of failing with
  // "does not implement OAuth".
  if (resource === '.well-known' && pathParts[1] === 'oauth-protected-resource' && req.method === 'GET') {
    return json({
      resource: `${resourceServerBase()}/sse`,
      authorization_servers: [authorizationServerBase()],
      bearer_methods_supported: ['header'],
    })
  }

  // ── MCP Streamable-HTTP endpoint ─────────────────────────────────────
  // POST /sse — used by chatgpt.com "New Plugin" form.
  if (resource === 'sse' && req.method === 'POST') {
    return await handleMcp(req, supabaseUrl, supabaseAnonKey)
  }

  // Build a client that carries the caller's JWT so RLS applies.
  const authHeader = req.headers.get('Authorization') ?? ''
  const supabase = createClient<Database>(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  })

  // Verify the caller is authenticated.
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    // Per the MCP Authorization spec, any 401 on this resource must carry a
    // WWW-Authenticate challenge pointing at our protected-resource metadata
    // so OAuth-aware clients (ChatGPT) can discover the auth flow instead of
    // concluding the server "does not implement OAuth". This covers plain
    // GET probes on /sse and any other unauthenticated request, not just the
    // MCP tools/call path (see mcpError below for the JSON-RPC equivalent).
    return err('Unauthorised — provide a valid Supabase JWT in the Authorization header', 401, {
      'WWW-Authenticate': `Bearer resource_metadata="${protectedResourceMetadataUrl()}"`,
    })
  }

  // Resolve the household the user wants to interact with.
  // Priority: ?household_id query param → last_household_id on their profile.

  // resourceId is present for /todos/:id, /meals/:id, etc.
  const resourceId = pathParts[1] ?? null
  // subAction is present for /todos/:id/complete, /meals/:id/copy, etc.
  const subAction = pathParts[2] ?? null

  let householdId = url.searchParams.get('household_id') ?? null

  if (!householdId) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('last_household_id')
      .eq('id', user.id)
      .single()
    householdId = profile?.last_household_id ?? null
  }

  if (!householdId && resource !== '') {
    return err(
      'No household resolved. Pass ?household_id=<uuid> or set your last active household in the app first.',
      400,
    )
  }

  const hid = householdId ?? ''

  // ═══════════════════════════════════════════════════════════
  // TODOS
  // ═══════════════════════════════════════════════════════════

  // GET /todos
  if (resource === 'todos' && !resourceId && req.method === 'GET') {
    const completed = url.searchParams.get('completed')
    let q = supabase
      .from('todo_items')
      .select(TODO_SELECT)
      .eq('household_id', hid)
      .order('date', { ascending: true })
      .order('created_at', { ascending: true })

    if (completed === 'true') {
      q = q.not('completed_on', 'is', null)
    } else {
      // Default: incomplete only
      q = q.is('completed_on', null)
    }

    const { data, error } = await q
    if (error) return err(error.message, 500)
    return json({ todos: data })
  }

  // POST /todos  — create
  if (resource === 'todos' && !resourceId && req.method === 'POST') {
    const body = await parseBody(req)
    if (body instanceof Response) return body

    const title = typeof body.title === 'string' ? body.title.trim() : ''
    if (!title) return err('title is required')

    const date = typeof body.date === 'string' ? body.date : today()
    const note = typeof body.note === 'string' ? body.note : null

    const { data, error } = await supabase
      .from('todo_items')
      .insert({ household_id: hid, document: { title, note }, date, created_by: user.id })
      .select(TODO_SELECT)
      .single()

    if (error) return err(error.message, 500)
    return json({ todo: data }, 201)
  }

  // PATCH /todos/:id  — update title / date / note
  if (resource === 'todos' && resourceId && !subAction && req.method === 'PATCH') {
    const body = await parseBody(req)
    if (body instanceof Response) return body

    const document: ContentPatch<'todo_items'> = {}
    if (typeof body.title === 'string') document.title = body.title.trim()
    const date = typeof body.date === 'string' ? body.date : undefined
    if ('note' in body) document.note = typeof body.note === 'string' ? body.note : null

    if (date === undefined && Object.keys(document).length === 0) return err('No fields to update')

    const { data, error } = await supabase
      .from('todo_items')
      .update({ date, document })
      .eq('id', resourceId)
      .eq('household_id', hid)
      .select(TODO_SELECT)
      .single()

    if (error) return err(error.message, 500)
    if (!data) return err('Todo not found', 404)
    return json({ todo: data })
  }

  // POST /todos/:id/complete  — mark done
  if (resource === 'todos' && resourceId && subAction === 'complete' && req.method === 'POST') {
    const body = await parseBody(req)
    if (body instanceof Response) return body

    const completedOn = typeof body.completed_on === 'string' ? body.completed_on : today()

    const { data, error } = await supabase
      .from('todo_items')
      .update({ completed_on: completedOn, completed_at: new Date().toISOString() })
      .eq('id', resourceId)
      .eq('household_id', hid)
      .select(TODO_SELECT)
      .single()

    if (error) return err(error.message, 500)
    if (!data) return err('Todo not found', 404)
    return json({ todo: data })
  }

  // POST /todos/:id/reopen  — un-tick
  if (resource === 'todos' && resourceId && subAction === 'reopen' && req.method === 'POST') {
    const { data, error } = await supabase
      .from('todo_items')
      .update({ completed_on: null, completed_at: null })
      .eq('id', resourceId)
      .eq('household_id', hid)
      .select(TODO_SELECT)
      .single()

    if (error) return err(error.message, 500)
    if (!data) return err('Todo not found', 404)
    return json({ todo: data })
  }

  // DELETE /todos/:id
  if (resource === 'todos' && resourceId && !subAction && req.method === 'DELETE') {
    const { error } = await supabase
      .from('todo_items')
      .delete()
      .eq('id', resourceId)
      .eq('household_id', hid)

    if (error) return err(error.message, 500)
    return json({ deleted: true })
  }

  // ═══════════════════════════════════════════════════════════
  // MEALS
  // ═══════════════════════════════════════════════════════════

  // GET /meals
  if (resource === 'meals' && !resourceId && req.method === 'GET') {
    const from = url.searchParams.get('from') ?? today()
    const to = url.searchParams.get('to') ?? weekFromToday()

    const { data, error } = await supabase
      .from('meal_plans')
      .select(IDEA_SELECT)
      .eq('household_id', hid)
      .gte('date', from)
      .lte('date', to)
      .order('date', { ascending: true })

    if (error) return err(error.message, 500)
    return json({ meals: data })
  }

  // POST /meals  — create
  if (resource === 'meals' && !resourceId && req.method === 'POST') {
    const body = await parseBody(req)
    if (body instanceof Response) return body

    const title = typeof body.title === 'string' ? body.title.trim() : ''
    if (!title) return err('title is required')

    const date = typeof body.date === 'string' ? body.date : today()
    const description = typeof body.description === 'string' ? body.description : null

    const { data, error } = await supabase
      .from('meal_plans')
      .insert({ household_id: hid, document: { title, description }, date, created_by: user.id })
      .select(IDEA_SELECT)
      .single()

    if (error) return err(error.message, 500)
    return json({ meal: data }, 201)
  }

  // PATCH /meals/:id  — update title / date / description
  if (resource === 'meals' && resourceId && !subAction && req.method === 'PATCH') {
    const body = await parseBody(req)
    if (body instanceof Response) return body

    const document: ContentPatch<'meal_plans'> = {}
    if (typeof body.title === 'string') document.title = body.title.trim()
    const date = typeof body.date === 'string' ? body.date : undefined
    if ('description' in body) document.description = typeof body.description === 'string' ? body.description : null

    if (date === undefined && Object.keys(document).length === 0) return err('No fields to update')

    const { data, error } = await supabase
      .from('meal_plans')
      .update({ date, document })
      .eq('id', resourceId)
      .eq('household_id', hid)
      .select(IDEA_SELECT)
      .single()

    if (error) return err(error.message, 500)
    if (!data) return err('Meal not found', 404)
    return json({ meal: data })
  }

  // POST /meals/:id/copy  — copy (or move) to another date
  if (resource === 'meals' && resourceId && subAction === 'copy' && req.method === 'POST') {
    const body = await parseBody(req)
    if (body instanceof Response) return body

    const targetDate = typeof body.target_date === 'string' ? body.target_date : null
    if (!targetDate) return err('target_date is required (YYYY-MM-DD)')

    const move = body.move === true

    const { data: meal, error } = await supabase
      .rpc('reschedule_meal_plan', {
        p_household_id: hid, p_meal_id: resourceId, p_date: targetDate, p_copy: !move,
      })
      .select(IDEA_SELECT)
      .single()

    if (error?.code === 'P0002') return err('Meal not found', 404)
    if (error || !meal) return err(error?.message ?? 'Could not reschedule meal', 500)
    return json({ meal, moved: move }, 201)
  }

  // DELETE /meals/:id
  if (resource === 'meals' && resourceId && !subAction && req.method === 'DELETE') {
    const { error } = await supabase
      .from('meal_plans')
      .delete()
      .eq('id', resourceId)
      .eq('household_id', hid)

    if (error) return err(error.message, 500)
    return json({ deleted: true })
  }

  // ═══════════════════════════════════════════════════════════
  // MEAL OUTCOMES
  // ═══════════════════════════════════════════════════════════

  const VALID_REASONS = new Set([
    'no_shopping', 'ate_out', 'unexpected_event', 'didnt_fancy_it', 'other',
  ])

  // GET /outcomes
  if (resource === 'outcomes' && !resourceId && req.method === 'GET') {
    const from = url.searchParams.get('from') ?? today()
    const to = url.searchParams.get('to') ?? weekFromToday()

    const { data, error } = await supabase
      .from('meal_outcomes')
      .select(`${REST_STATUS_SELECT}, meal_plans!inner(date, title:document->>title)`)
      .eq('household_id', hid)
      .gte('meal_plans.date', from)
      .lte('meal_plans.date', to)

    if (error) return err(error.message, 500)
    return json({ outcomes: data })
  }

  // PUT /outcomes/:meal_id  — upsert outcome for a meal plan row
  if (resource === 'outcomes' && resourceId && !subAction && req.method === 'PUT') {
    const body = await parseBody(req)
    if (body instanceof Response) return body

    const status = body.status === 'as_planned' ? 'as_planned'
      : body.status === 'did_not_happen' ? 'did_not_happen'
      : null
    if (!status) return err('status must be "as_planned" or "did_not_happen"')

    const rawReason = typeof body.reason === 'string' ? body.reason : null
    if (rawReason !== null && !VALID_REASONS.has(rawReason)) {
      return err(`reason must be one of: ${[...VALID_REASONS].join(', ')}`)
    }
    const reason = status === 'as_planned' ? null : rawReason
    const note = status === 'as_planned' ? null : (typeof body.note === 'string' ? body.note : null)

    const { data, error } = await supabase
      .from('meal_outcomes')
      .upsert(
        { meal_plan_id: resourceId, household_id: hid, status, document: { reason, note }, recorded_by: user.id },
        { onConflict: 'meal_plan_id' },
      )
      .select(REST_STATUS_SELECT)
      .single()

    if (error) return err(error.message, 500)
    return json({ outcome: data })
  }

  // DELETE /outcomes/:meal_id  — clear an outcome
  if (resource === 'outcomes' && resourceId && !subAction && req.method === 'DELETE') {
    const { error } = await supabase
      .from('meal_outcomes')
      .delete()
      .eq('meal_plan_id', resourceId)
      .eq('household_id', hid)

    if (error) return err(error.message, 500)
    return json({ deleted: true })
  }

  // ═══════════════════════════════════════════════════════════
  // IDEAS
  // ═══════════════════════════════════════════════════════════

  // GET /ideas
  if (resource === 'ideas' && !resourceId && req.method === 'GET') {
    const { data, error } = await supabase
      .from('meal_ideas')
      .select(IDEA_SELECT)
      .eq('household_id', hid)
      .order('created_at', { ascending: false })
      .limit(50)

    if (error) return err(error.message, 500)
    return json({ ideas: data })
  }

  // POST /ideas  — propose
  if (resource === 'ideas' && !resourceId && req.method === 'POST') {
    const body = await parseBody(req)
    if (body instanceof Response) return body

    const title = typeof body.title === 'string' ? body.title.trim() : ''
    if (!title) return err('title is required')

    const description = typeof body.description === 'string' ? body.description : null
    const date = typeof body.date === 'string' ? body.date : today()

    const { data, error } = await supabase
      .from('meal_ideas')
      .insert({ household_id: hid, document: { title, description }, date, created_by: user.id })
      .select(IDEA_SELECT)
      .single()

    if (error) return err(error.message, 500)
    return json({ idea: data }, 201)
  }

  // DELETE /ideas/:id
  if (resource === 'ideas' && resourceId && !subAction && req.method === 'DELETE') {
    const { error } = await supabase
      .from('meal_ideas')
      .delete()
      .eq('id', resourceId)
      .eq('household_id', hid)

    if (error) return err(error.message, 500)
    return json({ deleted: true })
  }

  // ═══════════════════════════════════════════════════════════
  // EVENTS (day contexts)
  // ═══════════════════════════════════════════════════════════

  // GET /events
  if (resource === 'events' && !resourceId && req.method === 'GET') {
    const from = url.searchParams.get('from') ?? today()
    const to = url.searchParams.get('to') ?? weekFromToday()

    const { data, error } = await supabase
      .from('day_contexts')
      .select(EVENT_SELECT)
      .eq('household_id', hid)
      .lte('date', to)
      .or(`end_date.gte.${from},and(end_date.is.null,date.gte.${from})`)
      .order('date', { ascending: true })

    if (error) return err(error.message, 500)
    return json({ events: data })
  }

  // POST /events  — create
  if (resource === 'events' && !resourceId && req.method === 'POST') {
    const body = await parseBody(req)
    if (body instanceof Response) return body

    const date = typeof body.date === 'string' ? body.date : today()
    const event_name = typeof body.event_name === 'string' ? body.event_name : null
    const end_date = typeof body.end_date === 'string' ? body.end_date : null
    const extra_adults = typeof body.extra_adults === 'number' ? Math.max(0, body.extra_adults) : 0
    const extra_children = typeof body.extra_children === 'number' ? Math.max(0, body.extra_children) : 0
    const extra_babies = typeof body.extra_babies === 'number' ? Math.max(0, body.extra_babies) : 0

    const { data, error } = await supabase
      .from('day_contexts')
      .insert({ household_id: hid, date, end_date, document: { event_name, extra_adults, extra_children, extra_babies } })
      .select(EVENT_SELECT)
      .single()

    if (error) return err(error.message, 500)
    return json({ event: data }, 201)
  }

  // PATCH /events/:id  — update an event
  if (resource === 'events' && resourceId && !subAction && req.method === 'PATCH') {
    const body = await parseBody(req)
    if (body instanceof Response) return body

    const document: ContentPatch<'day_contexts'> = {}
    const date = typeof body.date === 'string' ? body.date : undefined
    const end_date = 'end_date' in body ? (typeof body.end_date === 'string' ? body.end_date : null) : undefined
    if ('event_name' in body) document.event_name = typeof body.event_name === 'string' ? body.event_name : null
    if (typeof body.extra_adults === 'number') document.extra_adults = Math.max(0, body.extra_adults)
    if (typeof body.extra_children === 'number') document.extra_children = Math.max(0, body.extra_children)
    if (typeof body.extra_babies === 'number') document.extra_babies = Math.max(0, body.extra_babies)

    if (date === undefined && end_date === undefined && Object.keys(document).length === 0) return err('No fields to update')

    const { data, error } = await supabase
      .from('day_contexts')
      .update({ date, end_date, document })
      .eq('id', resourceId)
      .eq('household_id', hid)
      .select(EVENT_SELECT)
      .single()

    if (error) return err(error.message, 500)
    if (!data) return err('Event not found', 404)
    return json({ event: data })
  }

  // DELETE /events/:id
  if (resource === 'events' && resourceId && !subAction && req.method === 'DELETE') {
    const { error } = await supabase
      .from('day_contexts')
      .delete()
      .eq('id', resourceId)
      .eq('household_id', hid)

    if (error) return err(error.message, 500)
    return json({ deleted: true })
  }

  // ═══════════════════════════════════════════════════════════
  // SHOPPING LIST (store cupboard)
  // ═══════════════════════════════════════════════════════════
  //
  // Returns ingredients linked to upcoming meal plans, aggregated
  // so ChatGPT can say "you need milk (for pasta Monday, soup Wed)".
  // Mirrors useCupboardIngredients.ts logic server-side.

  if (resource === 'shopping-list' && !resourceId && req.method === 'GET') {
    const from = url.searchParams.get('from') ?? today()
    const to = url.searchParams.get('to') ?? '2099-12-31'

    const { data: plans, error } = await supabase
      .from('meal_plans')
      .select(`id, title:document->>title, date, meal_plan_ingredients(ingredients(${INGREDIENT_SELECT}))`)
      .eq('household_id', hid)
      .gte('date', from)
      .lte('date', to)
      .order('date', { ascending: true })

    if (error) return err(error.message, 500)

    interface IngEntry {
      id: string; name: string; starred: boolean; warning: boolean
      meal_count: number; meals: { title: string; date: string }[]
    }
    const map = new Map<string, IngEntry>()

    for (const plan of (plans ?? [])) {
      for (const mpi of (plan.meal_plan_ingredients ?? [])) {
        const ing = (mpi as unknown as { ingredients: IngEntry | null }).ingredients
        if (!ing) continue
        const existing = map.get(ing.id)
        if (existing) {
          existing.meal_count++
          existing.meals.push({ title: plan.title, date: plan.date })
        } else {
          map.set(ing.id, {
            id: ing.id, name: ing.name, starred: ing.starred, warning: ing.warning,
            meal_count: 1, meals: [{ title: plan.title, date: plan.date }],
          })
        }
      }
    }

    const shopping_list = Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name))
    return json({ shopping_list })
  }

  return err('Not found', 404)
})
