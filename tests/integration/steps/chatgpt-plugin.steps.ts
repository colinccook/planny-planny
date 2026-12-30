// @ChatGPTPlugin #IntegrationTesting #Backend #ChatGptPlugin #HouseholdPlanning !LoginForm !OAuthConsentPage !SettingsPage !HouseholdSwitcher !DinerPlanningPage !PlanningOutcomesEditor
// Integration steps for the ChatGPT plugin Edge Function.
//
// These tests call the Supabase Edge Function directly via fetch,
// using the JWT of a seeded test user. This exercises the full
// RLS stack without going through the React UI.
//
// The Edge Function must be running locally. When `supabase start`
// is running the functions are served at:
//   http://127.0.0.1:54321/functions/v1/chatgpt-plugin
//
// Step state is stored in a plain object that lives for the
// duration of each scenario (Playwright BDD re-imports the module
// per worker but each scenario gets a fresh world via Given/When/Then
// closures over the scenario-scoped variables below).

import { expect, type Page } from '@playwright/test'
import { createBdd } from 'playwright-bdd'
import { test, type SessionHandle } from '../../support/fixtures'
import { createClient } from '@supabase/supabase-js'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { getAdminClient } from '../../support/supabaseAdmin'
import type { Role } from '../../../src/lib/permissions'
import type { Database } from '../../../src/types/database'

const { Given, When, Then } = createBdd(test)

// ── Constants ────────────────────────────────────────────────────────

const SUPABASE_URL =
  process.env.SUPABASE_URL ??
  process.env.VITE_SUPABASE_URL ??
  'http://127.0.0.1:54321'

const SUPABASE_ANON_KEY =
  process.env.SUPABASE_ANON_KEY ??
  process.env.VITE_SUPABASE_ANON_KEY ??
  // Well-known local-dev anon key shipped with the Supabase CLI.
  '******' +
  'eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.' +
  'CRFA0NiK7kyqHDan_WiMe9UYAl1lhTbcECmMEaFzOFo'

const FUNCTION_URL = `${SUPABASE_URL}/functions/v1/chatgpt-plugin`
const AUTH_FUNCTION_URL = `${SUPABASE_URL}/functions/v1/chatgpt-plugin-auth`

// ── Per-scenario state ───────────────────────────────────────────────
//
// Playwright BDD re-runs each scenario in isolation. We use a module-
// level object so all step functions in this file share state within
// one scenario without threading it through parameters.

interface DishHistoryResult {
  title: string
  times_planned: number
  first_planned: string
  last_planned: string
  days_since_last_planned: number
  times_as_planned: number
  times_did_not_happen: number
  ingredients: string[]
}

interface IngredientStatResult {
  name: string
  starred: boolean
  warning: boolean
  meal_count: number
  last_used: string | null
  example_meals: string[]
}

interface ListedMealResult {
  id: string
  title: string
  date: string
  ingredients: string[]
}

interface HistoryResults {
  history: { from: string; to: string; total_meals: number; dishes: DishHistoryResult[] }
  historyText: string | null
  stats: { ingredients: IngredientStatResult[] }
  pages: {
    meals: ListedMealResult[]
    has_more: boolean
    next_from: string | null
    next_cursor: string | null
  }[]
}

interface PluginWorld {
  jwt: string | null
  householdId: string | null
  lastResponse: Response | null
  lastBody: Record<string, unknown> | null
  /** IDs of resources created mid-scenario so later steps can reference :id. */
  lastTodoId: string | null
  lastMealId: string | null
  lastIdeaId: string | null
  lastEventId: string | null
  /** MCP-specific state. */
  lastMcpResponse: Response | null
  lastMcpBody: Record<string, unknown> | null
  lastMcpTodoId: string | null
  currentContractResults: Record<string, unknown> | null
  historyResults: HistoryResults | null
  /** OAuth-specific state (chatgpt-plugin-auth + discovery endpoints). */
  oauthEmail: string | null
  oauthPassword: string | null
  lastDiscoveryResponse: Response | null
  lastDiscoveryBody: Record<string, unknown> | null
  pkceVerifier: string | null
  pkceChallenge: string | null
  lastRegisterResponse: Response | null
  lastRegisterBody: Record<string, unknown> | null
  lastAuthRedirectUrl: URL | null
  lastAuthCode: string | null
  lastAuthState: string | null
  lastTokenResponse: Response | null
  lastTokenBody: Record<string, unknown> | null
  lastRefreshToken: string | null
}

// One world per worker (Playwright runs scenarios sequentially within a
// worker, so this is safe). Reset at the start of each Background step.
const world: PluginWorld = {
  jwt: null,
  householdId: null,
  lastResponse: null,
  lastBody: null,
  lastTodoId: null,
  lastMealId: null,
  lastIdeaId: null,
  lastEventId: null,
  lastMcpResponse: null,
  lastMcpBody: null,
  lastMcpTodoId: null,
  currentContractResults: null,
  historyResults: null,
  oauthEmail: null,
  oauthPassword: null,
  lastDiscoveryResponse: null,
  lastDiscoveryBody: null,
  pkceVerifier: null,
  pkceChallenge: null,
  lastRegisterResponse: null,
  lastRegisterBody: null,
  lastAuthRedirectUrl: null,
  lastAuthCode: null,
  lastAuthState: null,
  lastTokenResponse: null,
  lastTokenBody: null,
  lastRefreshToken: null,
}

// ── Helpers ──────────────────────────────────────────────────────────

async function pluginFetch(
  path: string,
  options: RequestInit = {},
  jwt?: string | null,
  householdId?: string | null,
): Promise<Response> {
  const hid = householdId ?? world.householdId
  const token = jwt !== undefined ? jwt : world.jwt

  const qs = hid ? `?household_id=${hid}` : ''
  const url = `${FUNCTION_URL}${path}${qs}`

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> ?? {}),
  }
  if (token) headers['Authorization'] = 'Bearer ' + token

  return fetch(url, { ...options, headers })
}

async function readBody(res: Response): Promise<Record<string, unknown>> {
  try {
    return await res.json() as Record<string, unknown>
  } catch {
    return {}
  }
}

// ── Background ───────────────────────────────────────────────────────

Given('I am signed in as an owner of a household for the plugin', async ({ session }) => {
  // Reset world for each scenario.
  world.jwt = null
  world.householdId = null
  world.lastResponse = null
  world.lastBody = null
  world.lastTodoId = null
  world.lastMealId = null
  world.lastIdeaId = null
  world.lastEventId = null
  world.lastMcpResponse = null
  world.lastMcpBody = null
  world.lastMcpTodoId = null
  world.currentContractResults = null

  const user = await session.signInAs([{ name: 'Plugin Test Household', role: 'owner' }])
  world.householdId = user.households[0].id
  const admin = getAdminClient()
  const { error: profileError } = await admin
    .from('profiles')
    .update({ last_household_id: world.householdId })
    .eq('id', user.userId)
  if (profileError) {
    throw new Error(`Plugin background: could not select household: ${profileError.message}`)
  }

  // Sign in via the Supabase Auth REST API to obtain a JWT that the
  // Edge Function can verify with supabase.auth.getUser().
  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await client.auth.signInWithPassword({
    email: user.email,
    password: user.password,
  })
  if (error || !data.session) {
    throw new Error(`Plugin background: could not sign in: ${error?.message}`)
  }
  world.jwt = data.session.access_token
})

async function signInForPluginRole(
  session: SessionHandle,
  role: Exclude<Role, 'owner'>,
): Promise<void> {
  const user = await session.signInAs([
    { name: 'Personal Test Household', role: 'owner' },
    { name: 'Plugin Role Test Household', role },
  ])
  const household = user.households.find((candidate) => candidate.role === role)
  if (!household) throw new Error(`Plugin background: could not seed ${role} household`)

  world.householdId = household.id
  const admin = getAdminClient()
  const { error: profileError } = await admin
    .from('profiles')
    .update({ last_household_id: household.id })
    .eq('id', user.userId)
  if (profileError) {
    throw new Error(`Plugin background: could not select household: ${profileError.message}`)
  }

  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await client.auth.signInWithPassword({
    email: user.email,
    password: user.password,
  })
  if (error || !data.session) {
    throw new Error(`Plugin background: could not sign in: ${error?.message}`)
  }
  world.jwt = data.session.access_token
}

Given(
  'I am signed in as an honoured guest of a household for the plugin',
  async ({ session }) => {
    await signInForPluginRole(session, 'honoured_guest')
  },
)

Given(
  'I am signed in as a voting guest of a household for the plugin',
  async ({ session }) => {
    await signInForPluginRole(session, 'voting_guest')
  },
)

Given('a seeded ChatGPT plugin test user', async ({ session }) => {
  // Reset OAuth-specific world state for each scenario.
  world.oauthEmail = null
  world.oauthPassword = null
  world.lastDiscoveryResponse = null
  world.lastDiscoveryBody = null
  world.pkceVerifier = null
  world.pkceChallenge = null
  world.lastRegisterResponse = null
  world.lastRegisterBody = null
  world.lastAuthRedirectUrl = null
  world.lastAuthCode = null
  world.lastAuthState = null
  world.lastTokenResponse = null
  world.lastTokenBody = null
  world.lastRefreshToken = null

  const user = await session.signInAs([{ name: 'OAuth Test Household', role: 'owner' }])
  world.oauthEmail = user.email
  world.oauthPassword = user.password
})

// ── Auth guard ───────────────────────────────────────────────────────

When(/I call the plugin endpoint GET \/todos without authentication/, async () => {
  world.lastResponse = await pluginFetch('/todos', {}, null)
  world.lastBody = await readBody(world.lastResponse)
})

// ── Generic request steps ─────────────────────────────────────────────

When(
  'I call the plugin endpoint GET {word}',
  async ({ page: _page }, resource: string) => {
    world.lastResponse = await pluginFetch(`/${resource}`)
    world.lastBody = await readBody(world.lastResponse)
  },
)

When(
  'I call the plugin endpoint GET {word} with params {word}',
  async ({ page: _page }, resource: string, params: string) => {
    const hid = world.householdId
    const qs = hid ? `?household_id=${hid}&${params}` : `?${params}`
    const url = `${FUNCTION_URL}/${resource}${qs}`
    world.lastResponse = await fetch(url, {
      headers: {
        'Authorization': 'Bearer ' + world.jwt,
        'Content-Type': 'application/json',
      },
    })
    world.lastBody = await readBody(world.lastResponse)
  },
)

When(
  'I call the plugin endpoint POST {word} with body:',
  async ({ page: _page }, resource: string, body: string) => {
    // Replace :id / :meal_id tokens with the last created resource id.
    const resolved = resolveIdTokens(resource)
    world.lastResponse = await pluginFetch(`/${resolved}`, {
      method: 'POST',
      body,
    })
    world.lastBody = await readBody(world.lastResponse)
    captureIds(resolved, world.lastBody)
  },
)

When(
  'I call the plugin endpoint PATCH {word} with body:',
  async ({ page: _page }, resource: string, body: string) => {
    const resolved = resolveIdTokens(resource)
    world.lastResponse = await pluginFetch(`/${resolved}`, {
      method: 'PATCH',
      body,
    })
    world.lastBody = await readBody(world.lastResponse)
  },
)

When(
  'I call the plugin endpoint PUT {word} with body:',
  async ({ page: _page }, resource: string, body: string) => {
    const resolved = resolveIdTokens(resource)
    world.lastResponse = await pluginFetch(`/${resolved}`, {
      method: 'PUT',
      body,
    })
    world.lastBody = await readBody(world.lastResponse)
  },
)

When(
  'I call the plugin endpoint DELETE {word}',
  async ({ page: _page }, resource: string) => {
    const resolved = resolveIdTokens(resource)
    world.lastResponse = await pluginFetch(`/${resolved}`, { method: 'DELETE' })
    world.lastBody = await readBody(world.lastResponse)
  },
)

// ── Resource-creation Given steps ─────────────────────────────────────

Given(
  'I have created a plugin todo titled {string} for date {string}',
  async ({ page: _page }, title: string, date: string) => {
    const res = await pluginFetch('/todos', {
      method: 'POST',
      body: JSON.stringify({ title, date }),
    })
    const body = await readBody(res) as { todo?: { id: string } }
    world.lastTodoId = body.todo?.id ?? null
    expect(res.status).toBe(201)
  },
)

Given(
  'I have created a plugin meal titled {string} for date {string}',
  async ({ page: _page }, title: string, date: string) => {
    const res = await pluginFetch('/meals', {
      method: 'POST',
      body: JSON.stringify({ title, date }),
    })
    const body = await readBody(res) as { meal?: { id: string } }
    world.lastMealId = body.meal?.id ?? null
    expect(res.status).toBe(201)
  },
)

Given(
  'I have proposed a plugin idea titled {string}',
  async ({ page: _page }, title: string) => {
    const res = await pluginFetch('/ideas', {
      method: 'POST',
      body: JSON.stringify({ title }),
    })
    const body = await readBody(res) as { idea?: { id: string } }
    world.lastIdeaId = body.idea?.id ?? null
    expect(res.status).toBe(201)
  },
)

Given(
  'I have created a plugin event named {string} on date {string}',
  async ({ page: _page }, event_name: string, date: string) => {
    const res = await pluginFetch('/events', {
      method: 'POST',
      body: JSON.stringify({ event_name, date }),
    })
    const body = await readBody(res) as { event?: { id: string } }
    world.lastEventId = body.event?.id ?? null
    expect(res.status).toBe(201)
  },
)

// ── Action steps for complete / reopen / delete shortcuts ─────────────

When('I complete the plugin todo', async () => {
  expect(world.lastTodoId).not.toBeNull()
  world.lastResponse = await pluginFetch(`/todos/${world.lastTodoId}/complete`, {
    method: 'POST',
    body: '{}',
  })
  world.lastBody = await readBody(world.lastResponse)
})

When('I reopen the plugin todo', async () => {
  expect(world.lastTodoId).not.toBeNull()
  world.lastResponse = await pluginFetch(`/todos/${world.lastTodoId}/reopen`, {
    method: 'POST',
    body: '{}',
  })
  world.lastBody = await readBody(world.lastResponse)
})

When('I delete the plugin todo', async () => {
  expect(world.lastTodoId).not.toBeNull()
  world.lastResponse = await pluginFetch(`/todos/${world.lastTodoId}`, { method: 'DELETE' })
  world.lastBody = await readBody(world.lastResponse)
})

When('I delete the plugin meal', async () => {
  expect(world.lastMealId).not.toBeNull()
  world.lastResponse = await pluginFetch(`/meals/${world.lastMealId}`, { method: 'DELETE' })
  world.lastBody = await readBody(world.lastResponse)
})

When('I delete the plugin idea', async () => {
  expect(world.lastIdeaId).not.toBeNull()
  world.lastResponse = await pluginFetch(`/ideas/${world.lastIdeaId}`, { method: 'DELETE' })
  world.lastBody = await readBody(world.lastResponse)
})

When('I delete the plugin event', async () => {
  expect(world.lastEventId).not.toBeNull()
  world.lastResponse = await pluginFetch(`/events/${world.lastEventId}`, { method: 'DELETE' })
  world.lastBody = await readBody(world.lastResponse)
})

// ── Assertion steps ───────────────────────────────────────────────────

Then('the plugin response status is {int}', async ({ page: _page }, status: number) => {
  expect(world.lastResponse?.status).toBe(status)
})

Then('the plugin response contains an error', async () => {
  expect(world.lastBody).toHaveProperty('error')
  expect(typeof (world.lastBody as { error?: unknown }).error).toBe('string')
})

Then('the plugin response contains a {string} array', async ({ page: _page }, key: string) => {
  expect(world.lastBody).toHaveProperty(key)
  expect(Array.isArray((world.lastBody as Record<string, unknown>)[key])).toBe(true)
})

Then('the plugin response contains an {string} array', async ({ page: _page }, key: string) => {
  expect(world.lastBody).toHaveProperty(key)
  expect(Array.isArray((world.lastBody as Record<string, unknown>)[key])).toBe(true)
})

Then('the plugin response contains deleted true', async () => {
  expect((world.lastBody as { deleted?: boolean })?.deleted).toBe(true)
})

Then('the plugin response contains moved {word}', async ({ page: _page }, value: string) => {
  expect((world.lastBody as { moved?: boolean })?.moved).toBe(value === 'true')
})

Then('the plugin response contains a todo with title {string}', async ({ page: _page }, title: string) => {
  const todo = (world.lastBody as { todo?: { title: string; id: string } })?.todo
  expect(todo?.title).toBe(title)
  if (todo?.id) world.lastTodoId = todo.id
})

Then('the plugin response contains a meal with title {string}', async ({ page: _page }, title: string) => {
  const meal = (world.lastBody as { meal?: { title: string; id: string } })?.meal
  expect(meal?.title).toBe(title)
  if (meal?.id) world.lastMealId = meal.id
})

Then('the plugin response contains an idea with title {string}', async ({ page: _page }, title: string) => {
  const idea = (world.lastBody as { idea?: { title: string; id: string } })?.idea
  expect(idea?.title).toBe(title)
  if (idea?.id) world.lastIdeaId = idea.id
})

Then('the plugin response contains an event named {string}', async ({ page: _page }, name: string) => {
  const event = (world.lastBody as { event?: { event_name: string; id: string } })?.event
  expect(event?.event_name).toBe(name)
  if (event?.id) world.lastEventId = event.id
})

Then('the outcome status is {string}', async ({ page: _page }, status: string) => {
  const outcome = (world.lastBody as { outcome?: { status: string } })?.outcome
  expect(outcome?.status).toBe(status)
})

Then('the todo has a completed_on date', async () => {
  const todo = (world.lastBody as { todo?: { completed_on: string | null } })?.todo
  expect(todo?.completed_on).not.toBeNull()
})

Then('the todo has no completed_on date', async () => {
  const todo = (world.lastBody as { todo?: { completed_on: string | null } })?.todo
  expect(todo?.completed_on).toBeNull()
})

Then(
  'the {string} array includes an item titled {string}',
  async ({ page: _page }, arrayKey: string, title: string) => {
    const arr = world.lastBody?.[arrayKey]
    expect(Array.isArray(arr)).toBe(true)
    const items = arr as { title: string }[]
    expect(items.some((item) => item.title === title)).toBe(true)
  },
)

// ── Private helpers ───────────────────────────────────────────────────

/** Replace :id / :meal_id tokens in a path with last-created resource ids. */
function resolveIdTokens(path: string): string {
  // The {word} cucumber parameter captures the leading "/" from steps like
  // "PATCH /todos/:id", so prefix checks below must ignore it.
  const bare = path.replace(/^\//, '')
  return path
    .replace(':meal_id', world.lastMealId ?? ':meal_id')
    .replace(':id', (() => {
      // Pick the most recently created resource id based on the path prefix.
      if (bare.startsWith('todos')) return world.lastTodoId ?? ':id'
      if (bare.startsWith('meals')) return world.lastMealId ?? ':id'
      if (bare.startsWith('ideas')) return world.lastIdeaId ?? ':id'
      if (bare.startsWith('events')) return world.lastEventId ?? ':id'
      if (bare.startsWith('outcomes')) return world.lastMealId ?? ':id'
      return ':id'
    })())
}

/** Capture created resource ids from response bodies so later steps can
 *  reference them via :id tokens without explicit Given steps. */
function captureIds(path: string, body: Record<string, unknown> | null) {
  if (!body) return
  if (path.startsWith('todos') && (body as { todo?: { id: string } }).todo?.id) {
    world.lastTodoId = (body as { todo: { id: string } }).todo.id
  }
  if (path.startsWith('meals') && (body as { meal?: { id: string } }).meal?.id) {
    world.lastMealId = (body as { meal: { id: string } }).meal.id
  }
  if (path.startsWith('ideas') && (body as { idea?: { id: string } }).idea?.id) {
    world.lastIdeaId = (body as { idea: { id: string } }).idea.id
  }
  if (path.startsWith('events') && (body as { event?: { id: string } }).event?.id) {
    world.lastEventId = (body as { event: { id: string } }).event.id
  }
}

// ══════════════════════════════════════════════════════════════════════════
// MCP endpoint steps  (POST /sse — Model Context Protocol)
// ══════════════════════════════════════════════════════════════════════════

const MCP_URL = `${FUNCTION_URL}/sse`
const CURRENT_MCP_URL = `${FUNCTION_URL}/mcp`

/** POST a JSON-RPC 2.0 message to the MCP /sse endpoint. */
async function mcpFetch(
  body: unknown,
  jwt?: string | null,
  householdId?: string | null,
): Promise<Response> {
  const hid = householdId ?? world.householdId
  const token = jwt !== undefined ? jwt : world.jwt
  const qs = hid ? `?household_id=${hid}` : ''
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers['Authorization'] = 'Bearer ' + token
  return fetch(`${MCP_URL}${qs}`, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

async function readMcpBody(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text()
  try {
    const dataLine = text.split('\n').find((line) => line.startsWith('data: '))
    return JSON.parse(dataLine ? dataLine.slice(6) : text) as Record<string, unknown>
  } catch {
    return {}
  }
}

When('I initialize the current MCP endpoint without authentication', async () => {
  world.lastMcpResponse = await fetch(CURRENT_MCP_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2026-07-28',
        capabilities: {},
        clientInfo: { name: 'integration-test', version: '1' },
      },
    }),
  })
  world.lastMcpBody = await readMcpBody(world.lastMcpResponse)
})

When('I request the current MCP protected resource metadata', async () => {
  world.lastDiscoveryResponse = await fetch(`${CURRENT_MCP_URL}/oauth-protected-resource`)
  world.lastDiscoveryBody = await readBody(world.lastDiscoveryResponse)
})

async function authorizeCurrentMcp(
  page: Page,
  session: SessionHandle,
  useAccessToken?: (accessToken: string) => Promise<void>,
): Promise<void> {
  const admin = getAdminClient()
  const redirectUri = 'https://chatgpt.com/aip/oauth/callback'
  const user = session.authedUser
  if (!user) throw new Error('The OAuth scenario requires a signed-in test user')
  const { data: client, error: clientError } = await admin.auth.admin.oauth.createClient({
    client_name: 'ChatGPT integration test',
    redirect_uris: [redirectUri],
    scope: 'openid email profile',
    token_endpoint_auth_method: 'none',
  })
  if (clientError || !client) {
    throw new Error(`Could not create OAuth client: ${clientError?.message ?? 'unknown error'}`)
  }

  try {
    await page.route('https://chatgpt.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/plain', body: 'OAuth callback complete' }),
    )

    // Supabase Auth redirects to the configured 127.0.0.1 site URL. Sign in
    // on that exact origin so its local-storage session is available there.
    await page.goto('http://127.0.0.1:5173/login')
    await page.getByPlaceholder('Email').fill(user.email)
    await page.getByPlaceholder('Password').fill(user.password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.waitForURL(/\/calendar(\/|$)/)

    const verifier = randomBytes(32).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const authorizeUrl = new URL(`${SUPABASE_URL}/auth/v1/oauth/authorize`)
    authorizeUrl.searchParams.set('client_id', client.client_id)
    authorizeUrl.searchParams.set('redirect_uri', redirectUri)
    authorizeUrl.searchParams.set('response_type', 'code')
    authorizeUrl.searchParams.set('code_challenge', challenge)
    authorizeUrl.searchParams.set('code_challenge_method', 'S256')
    authorizeUrl.searchParams.set('scope', 'openid email profile')
    authorizeUrl.searchParams.set('state', 'integration-test')
    authorizeUrl.searchParams.set('resource', CURRENT_MCP_URL)

    await page.goto(authorizeUrl.toString())
    await page.waitForURL(/\/oauth\/consent\?authorization_id=/)
    await page.getByRole('button', { name: 'Allow' }).click()
    await page.waitForURL('https://chatgpt.com/**')

    const code = new URL(page.url()).searchParams.get('code')
    if (!code) throw new Error('OAuth callback did not contain an authorization code')

    const tokenResponse = await fetch(`${SUPABASE_URL}/auth/v1/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: client.client_id,
        redirect_uri: redirectUri,
        code_verifier: verifier,
        resource: CURRENT_MCP_URL,
      }),
    })
    world.lastTokenResponse = tokenResponse
    const tokenBody = await readBody(tokenResponse)
    world.lastTokenBody = tokenBody
    const accessToken = tokenBody.access_token
    if (!tokenResponse.ok || typeof accessToken !== 'string') {
      return
    }

    if (useAccessToken) {
      await useAccessToken(accessToken)
      return
    }

    world.lastMcpResponse = await fetch(CURRENT_MCP_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {},
      }),
    })
    world.lastMcpBody = await readMcpBody(world.lastMcpResponse)
  } finally {
    await admin.auth.admin.oauth.deleteClient(client.client_id)
  }
}

async function callCurrentMcpTool(
  accessToken: string,
  toolName: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await fetch(CURRENT_MCP_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: toolName, arguments: args },
    }),
  })
  world.lastMcpResponse = response
  world.lastMcpBody = await readMcpBody(response)
  return world.lastMcpBody
}

function currentStructuredContent(body: Record<string, unknown>): Record<string, unknown> {
  return (
    body as {
      result?: { structuredContent?: Record<string, unknown> }
    }
  ).result?.structuredContent ?? {}
}

When('I authorize the current MCP endpoint through Supabase OAuth', async ({ page, session }) => {
  await authorizeCurrentMcp(page, session)
})

When(
  'I call current MCP tool {string} through Supabase OAuth with arguments:',
  async ({ page, session }, toolName: string, argsJson: string) => {
    const args = JSON.parse(argsJson) as Record<string, unknown>
    await authorizeCurrentMcp(page, session, async (accessToken) => {
      await callCurrentMcpTool(accessToken, toolName, args)
    })
  },
)

function planningRest(accessToken: string) {
  return createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, { accessToken: async () => accessToken })
}

Then('a connected planner can use outcome history and correct only its selected ticks', async ({ page, session }) => {
  const { householdId, jwt } = world
  if (!householdId || !jwt) throw new Error('No signed-in connector household')
  const client = planningRest(jwt)
  const diner = randomUUID()
  const planAhead = randomUUID()
  const variety = randomUUID()
  const planning = await client.rpc('save_household_planning', {
    p_household_id: householdId, p_revision: 0,
    p_document: {
      version: 1, encourage: true, roster_counts: true,
      diners: [{ id: diner, name: 'Private diner name', category: 'child', birth_year: new Date().getUTCFullYear() - 6, birth_month: 3, archived: false }],
      outcomes: [
        { id: planAhead, title: 'Plan ahead', detail: 'Use a single shop', diner_id: null, archived: false },
        { id: variety, title: 'Try more vegetables', detail: null, diner_id: diner, archived: false },
      ],
    },
  })
  expect(planning.error).toBeNull()
  const today = new Date()
  const dateAt = (offset: number) => new Date(today.getTime() + offset * 86_400_000).toISOString().slice(0, 10)
  const baseMeals = [-30, -29, -1, 0, 1, 30, 31].map((offset) => ({
    id: randomUUID(), household_id: householdId, date: dateAt(offset), document: { title: `Batch soup ${offset}` },
  }))
  const editedMeal = { id: randomUUID(), household_id: householdId, date: dateAt(0), document: { title: 'Roast carrots' } }
  const admin = getAdminClient()
  expect((await admin.from('meal_plans').insert([...baseMeals, editedMeal])).error).toBeNull()
  expect((await admin.from('meal_outcomes').insert({
    household_id: householdId, meal_plan_id: baseMeals[3].id, status: 'did_not_happen', reason: 'ate_out',
  })).error).toBeNull()
  for (const [i, meal] of baseMeals.entries()) {
    expect((await client.rpc('change_meal_goal_review', {
      p_household_id: householdId, p_meal_id: meal.id, p_action: 'app', p_revision: 0,
      p_outcome_ids: i === 2 ? [] : [planAhead], p_none_applied: i === 2,
    })).error).toBeNull()
  }
  const loadReview = () => client.rpc('get_meal_goal_reviews', {
    p_household_id: householdId, p_meal_ids: [editedMeal.id],
  })
  expect((await client.rpc('change_meal_goal_review', {
    p_household_id: householdId, p_meal_id: editedMeal.id, p_action: 'app', p_revision: 0, p_outcome_ids: [variety],
  })).error).toBeNull()

  await authorizeCurrentMcp(page, session, async (token) => {
    const delegated = planningRest(token)
    const restrictedReads = await Promise.all([
      delegated.rpc('get_household_planning', { p_household_id: householdId }),
      delegated.rpc('get_meal_goal_reviews', { p_household_id: householdId, p_meal_ids: [editedMeal.id] }),
    ])
    for (const { error } of restrictedReads) expect(error).toMatchObject({ code: '42501' })
    expect((await delegated.from('planning_signals').select('id').eq('household_id', householdId)).data).toEqual([])

    const response = await callCurrentMcpTool(token, 'get_meal_planning_context', {})
    expect(response, JSON.stringify(response)).toHaveProperty('result.structuredContent')
    const context = currentStructuredContent(response)
    expect(context).toMatchObject({
      from: dateAt(-29), through: dateAt(0), future_through: dateAt(30), reviewed_meals: 4, future_reviewed_meals: 2,
      headcounts: { adults: 0, children: 1, babies: 0 },
    })
    expect(context.diners).toEqual([{ id: diner, category: 'child', age: 'about 5-11 years', age_band: null }])
    expect(context.outcomes).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: planAhead, tick_count: 2, last_tick_date: dateAt(0), future_tick_count: 2, next_tick_date: dateAt(1) }),
    ]))
    expect(JSON.stringify(response)).toContain('Use a single shop')
    expect(JSON.stringify(response)).not.toMatch(/Private diner name|birth_year|birth_month/)
    expect((await loadReview()).data).toEqual([{ meal_id: editedMeal.id, revision: 1, ticks: { [variety]: 'app' }, none_applied: false }])

    const args = { meal_id: editedMeal.id, outcomes: [{ outcome_id: planAhead, evidence: 'Ingredients bought in advance' }] }
    const add = async (meal_id = editedMeal.id) =>
      currentStructuredContent(await callCurrentMcpTool(token, 'add_meal_goal_ticks', { ...args, meal_id }))
    const result = await add()
    expect(result).toMatchObject({ meal_id: editedMeal.id, added: [{ id: planAhead, title: 'Plan ahead', diner_id: null }], removed: [] })
    expect((await loadReview()).data).toEqual([
      { meal_id: editedMeal.id, revision: 2, ticks: { [variety]: 'app', [planAhead]: 'mcp' }, none_applied: false },
    ])
    expect(await add()).toMatchObject({ added: [], removed: [] })
    expect(await add(baseMeals[2].id)).toMatchObject({ added: [], none_applied: true })

    const removal = await callCurrentMcpTool(token, 'remove_meal_goal_ticks', { meal_id: editedMeal.id, outcome_ids: [planAhead] })
    expect(currentStructuredContent(removal)).toMatchObject({
      added: [], removed: [{ id: planAhead, title: 'Plan ahead', diner_id: null }], none_applied: false,
    })
    expect(JSON.stringify(removal)).toContain('Plan ahead')
    expect(await add()).toMatchObject({ added: [], removed: [] })
    expect((await loadReview()).data).toEqual([{ meal_id: editedMeal.id, revision: 3, ticks: { [variety]: 'app' }, none_applied: false }])
  })
  expect(world.lastTokenResponse?.ok).toBe(true)
})

Then('a connected owner can correct a diner and manage goals without exposing private diner details', async ({ page, session }) => {
  const { householdId, jwt } = world
  if (!householdId || !jwt) throw new Error('No signed-in connector household')
  const client = planningRest(jwt)
  const diner = { id: randomUUID(), name: 'Private diner name', category: 'adult', birth_year: 2020, birth_month: 3, archived: false }
  const document = { version: 1, encourage: false, roster_counts: true, diners: [diner], outcomes: [] }
  expect(await client.rpc('save_household_planning', {
    p_household_id: householdId, p_revision: 0, p_document: document,
  })).toMatchObject({ data: 1, error: null })
  const meal = randomUUID()
  expect((await getAdminClient().from('meal_plans').insert({
    id: meal, household_id: householdId, date: new Date().toISOString().slice(0, 10), document: { title: 'Roast carrots' },
  })).error).toBeNull()
  const args = { household_id: householdId, revision: 1, confirmed: true }
  const rpcEdit = { p_household_id: householdId, p_revision: 1, p_action: 'update_diner', p_patch: { diner_id: diner.id, category: 'child' } }
  const publicClient = createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY)
  expect((await publicClient.rpc('edit_connector_planning', { ...rpcEdit, p_confirmed: true })).error).not.toBeNull()

  await authorizeCurrentMcp(page, session, async (token) => {
    const delegated = planningRest(token)
    expect((await delegated.rpc('save_household_planning', {
      p_household_id: householdId, p_revision: 1, p_document: document,
    })).error).toMatchObject({ code: '42501' })
    expect((await delegated.rpc('edit_connector_planning', { ...rpcEdit, p_confirmed: false })).error).toMatchObject({ code: '22023' })

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/settings/people/${diner.id}`)
    await expect(page.getByLabel('Portion category')).toHaveValue('adult')
    const call = (name: string, input: Record<string, unknown> = {}) => callCurrentMcpTool(token, name, input)
    const context = async () => {
      const response = await call('get_meal_planning_context')
      expect(response, JSON.stringify(response)).toHaveProperty('result.structuredContent')
      return currentStructuredContent(response)
    }
    expect(await context()).toMatchObject({ household_id: householdId, revision: 1, headcounts: { adults: 1, children: 0 } })
    const correction = { ...args, diner_id: diner.id, category: 'child', age_band: 'about 2-4 years' }
    for (const invalid of [
      { ...correction, confirmed: undefined },
      { ...correction, household_id: randomUUID() },
      { ...correction, diner_id: randomUUID() },
    ]) {
      expect(await call('update_diner', invalid)).toHaveProperty('result.isError', true)
    }
    const corrected = await call('update_diner', correction)
    expect(currentStructuredContent(corrected), JSON.stringify(corrected)).toMatchObject({
      revision: 2, record: { id: diner.id, category: 'child', age_band: 'about 2-4 years' },
    })
    expect(await call('update_diner', correction)).toHaveProperty('result.isError', true)
    await expect(page.getByLabel('Portion category')).toHaveValue('child')
    await expect(page.getByText('Age estimate: about 2-4 years', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Birth year (optional)')).toHaveValue('2020')
    await expect(page.getByLabel('Month (optional)')).toHaveValue('3')

    const created = await call('create_goal', { ...args, revision: 2, diner_id: diner.id, title: 'Try more vegetables' })
    expect(currentStructuredContent(created), JSON.stringify(created)).toMatchObject({
      revision: 3, record: { diner_id: diner.id, title: 'Try more vegetables', archived: false },
    })
    await expect(page.getByText('Try more vegetables', { exact: true })).toBeVisible()
    if (process.env.CAPTURE_PLANNING_SCREENSHOTS === 'true') {
      await page.screenshot({ path: 'docs/screenshots/planning/connector-diner-edit.png', animations: 'disabled' })
    }
    const refreshed = await context()
    expect(refreshed).toMatchObject({
      revision: 3, diners: [{ id: diner.id, category: 'child', age: 'about 2-4 years' }],
      outcomes: [{ diner_id: diner.id, title: 'Try more vegetables' }], headcounts: { adults: 0, children: 1 },
    })
    expect(JSON.stringify({ corrected, refreshed })).not.toMatch(/Private diner name|birth_year|birth_month/)

    const householdGoal = currentStructuredContent(await call('create_goal', {
      ...args, revision: 3, diner_id: null, title: 'Plan ahead', detail: 'Keep a short list',
    }))
    const goal = householdGoal.record
    if (typeof goal !== 'object' || goal === null || !('id' in goal) || typeof goal.id !== 'string') {
      throw new Error(`Missing household goal: ${JSON.stringify(householdGoal)}`)
    }
    expect(currentStructuredContent(await call('edit_goal', {
      ...args, revision: 4, goal_id: goal.id, title: 'Plan meals ahead', detail: null,
    }))).toMatchObject({ revision: 5, record: { id: goal.id, diner_id: null, title: 'Plan meals ahead', detail: null } })
    expect((await client.rpc('change_meal_goal_review', {
      p_household_id: householdId, p_meal_id: meal, p_action: 'app', p_revision: 0, p_outcome_ids: [goal.id],
    })).error).toBeNull()
    expect(currentStructuredContent(await call('archive_goal', {
      ...args, revision: 5, goal_id: goal.id,
    }))).toMatchObject({ revision: 6, record: { id: goal.id, archived: true } })
    expect((await context()).outcomes).toEqual([expect.objectContaining({ title: 'Try more vegetables' })])
    expect(await client.rpc('get_meal_goal_reviews', { p_household_id: householdId, p_meal_ids: [meal] })).toMatchObject({
      error: null, data: [{ meal_id: meal, ticks: { [goal.id]: 'app' } }],
    })

    await page.reload()
    await page.getByLabel('Clear age estimate and use birth details if provided').check()
    await page.getByRole('button', { name: 'Save person' }).click()
    await expect(page).toHaveURL(/\/settings$/)
    const cleared = await context()
    expect(cleared).toMatchObject({ revision: 7, diners: [{ id: diner.id, category: 'child', age_band: null }] })
    expect(cleared.diners).not.toEqual([expect.objectContaining({ age: 'about 2-4 years' })])
  })
  expect(world.lastTokenResponse?.ok).toBe(true)
})

Then('a connected {string} can create a household goal: {word}', async ({ page, session }, role: Exclude<Role, 'owner'>, allowed: string) => {
  await signInForPluginRole(session, role)
  const { householdId } = world
  if (!householdId) throw new Error('No signed-in connector household')
  await authorizeCurrentMcp(page, session, async (token) => {
    const response = await callCurrentMcpTool(token, 'create_goal', {
      household_id: householdId, revision: 0, confirmed: true, diner_id: null, title: 'Plan ahead',
    })
    if (allowed === 'true') {
      expect(currentStructuredContent(response), JSON.stringify(response)).toMatchObject({
        revision: 1, record: { title: 'Plan ahead', diner_id: null },
      })
    } else {
      expect(response).toHaveProperty('result.isError', true)
      expect((await planningRest(token).rpc('edit_connector_planning', {
        p_household_id: householdId, p_revision: 0, p_action: 'create_goal', p_confirmed: true,
        p_patch: { diner_id: null, title: 'Plan ahead' },
      })).error).toMatchObject({ code: '42501' })
    }
  })
  expect(world.lastTokenResponse?.ok).toBe(true)
})

Then('legacy grants retain ordinary access without access to the private roster', async ({ session }) => {
  const { householdId, jwt } = world
  const user = session.authedUser
  if (!householdId || !jwt || !user) throw new Error('No signed-in connector household')
  const grant = async (body: Record<string, string>) => {
    const response = await fetch(`${AUTH_FUNCTION_URL}/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const { access_token, refresh_token, error } = await readBody(response)
    expect(response.ok, `Legacy grant ${body.grant_type}: HTTP ${response.status} ${typeof error === 'string' ? error : ''}`).toBe(true)
    if (typeof access_token !== 'string' || typeof refresh_token !== 'string') throw new Error('Missing legacy tokens')
    return { access_token, refresh_token }
  }
  const login = { grant_type: 'password', email: user.email, password: user.password }
  const first = await grant(login)
  const second = await grant(login)
  const refreshed = await grant({ grant_type: 'refresh_token', refresh_token: second.refresh_token })
  for (const credentials of [first, refreshed]) {
    const client = planningRest(credentials.access_token)
    expect((await client.from('households').select('id').eq('id', householdId).single()).data).toEqual({ id: householdId })
    expect((await client.rpc('get_household_planning', { p_household_id: householdId })).error).toMatchObject({ code: '42501' })
  }
  expect((await planningRest(jwt).rpc('get_household_planning', { p_household_id: householdId })).error).toBeNull()
})

Then('the MCP result reports that People and Outcomes are restricted to Owners and Members', async () => {
  expect(world.lastMcpBody).toMatchObject({ result: { isError: true } })
  expect(JSON.stringify(world.lastMcpBody)).toContain('Only household Owners and Members')
})

Given('I have a second connector household as a {string}', async ({ session }, role: Role) => {
  await session.signInAs([
    { name: 'Connector Home', role: 'owner' },
    { name: 'Connector Beach', role },
  ])
})

async function setConnectorSelection(session: SessionHandle, householdId: string | null) {
  const user = connectorUser(session)
  const { error } = await getAdminClient().from('profiles')
    .update({ last_household_id: householdId })
    .eq('id', user.userId)
  if (error) throw error
}

function connectorUser(session: SessionHandle) {
  if (!session.authedUser) throw new Error('The connector scenario requires a signed-in user')
  return session.authedUser
}

When('I plan a meal through the connector without a saved household selection', async ({ page, session }) => {
  await authorizeCurrentMcp(page, session, async (token) => {
    await page.goto('about:blank')
    await setConnectorSelection(session, null)
    const listed = currentStructuredContent(await callCurrentMcpTool(token, 'list_households', {}))
    const created = currentStructuredContent(await callCurrentMcpTool(token, 'create_meal', {
      title: 'Connector supper', date: '2099-02-01',
    }))
    world.currentContractResults = { listed, created }
  })
})

Then('the connector discovers my sole household and saves the meal there', async ({ session }) => {
  const results = world.currentContractResults as {
    listed: { households: { id: string }[]; active_household_id: string }
    created: { meal: { id: string } }
  }
  const householdId = connectorUser(session).households[0].id
  expect(results.listed.households).toHaveLength(1)
  expect(results.listed.active_household_id).toBe(householdId)
  const { data, error } = await getAdminClient().from('meal_plans')
    .select('household_id').eq('id', results.created.meal.id).single()
  expect(error).toBeNull()
  expect(data?.household_id).toBe(householdId)
})

When('I change households in the app and then through the connector', async ({ page, session }) => {
  await authorizeCurrentMcp(page, session, async (token) => {
    const user = connectorUser(session)
    const [home, beach] = user.households
    await page.goto('/settings')
    const selector = page.locator('#household-select')
    await expect(selector).toHaveValue(home.id)
    await selector.selectOption(beach.id)
    await expect.poll(async () => {
      const { data } = await getAdminClient().from('profiles')
        .select('last_household_id').eq('id', user.userId).single()
      return data?.last_household_id
    }).toBe(beach.id)

    const listed = currentStructuredContent(await callCurrentMcpTool(token, 'list_households', {}))
    expect(listed.active_household_id).toBe(beach.id)
    const switched = currentStructuredContent(await callCurrentMcpTool(token, 'switch_household', {
      household_id: home.id,
    }))
    expect(switched).toMatchObject({ household: { id: home.id } })
    await expect(selector).toHaveValue(home.id)
    // Exercise the target role too, rather than only switching back to the owner.
    await callCurrentMcpTool(token, 'switch_household', { household_id: beach.id })
    await expect(selector).toHaveValue(beach.id)
    const created = currentStructuredContent(await callCurrentMcpTool(token, 'create_meal', {
      title: 'Beach supper', date: '2099-02-01',
    }))
    world.currentContractResults = { created }
  })
})

Then('both selections are shared and the next meal belongs to the chosen household', async ({ session }) => {
  const results = world.currentContractResults as { created: { meal: { id: string } } }
  const { data, error } = await getAdminClient().from('meal_plans')
    .select('household_id').eq('id', results.created.meal.id).single()
  expect(error).toBeNull()
  expect(data?.household_id).toBe(connectorUser(session).households[1].id)
})

When('I ask the connector for households without a saved selection', async ({ page, session }) => {
  await authorizeCurrentMcp(page, session, async (token) => {
    await page.goto('about:blank')
    await setConnectorSelection(session, null)
    const listed = currentStructuredContent(await callCurrentMcpTool(token, 'list_households', {}))
    const denied = await callCurrentMcpTool(token, 'create_meal', { title: 'Ambiguous supper' })
    world.currentContractResults = { listed, denied }
  })
})

Then('it lists my memberships and asks me to choose before planning a meal', async () => {
  const results = world.currentContractResults as {
    listed: { households: unknown[]; active_household_id: string | null }
    denied: unknown
  }
  expect(results.listed.households).toHaveLength(2)
  expect(results.listed.active_household_id).toBeNull()
  expect(JSON.stringify(results.denied)).toContain('switch_household')
})

When('I try to select a restricted or unavailable household through the connector', async ({ page, session }) => {
  await authorizeCurrentMcp(page, session, async (token) => {
    const [home, beach] = connectorUser(session).households
    await setConnectorSelection(session, home.id)
    const listed = currentStructuredContent(await callCurrentMcpTool(token, 'list_households', {}))
    expect(listed.households).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: beach.id, role: 'voting_guest', can_use_plugin: false }),
    ]))
    const restricted = await callCurrentMcpTool(token, 'switch_household', { household_id: beach.id })
    expect(JSON.stringify(restricted)).toContain('access level')
    const unavailable = await callCurrentMcpTool(token, 'switch_household', {
      household_id: '00000000-0000-4000-8000-000000000000',
    })
    expect(JSON.stringify(unavailable)).toContain('unavailable')
    world.currentContractResults = currentStructuredContent(
      await callCurrentMcpTool(token, 'list_households', {}),
    )
  })
})

Then('the connector refuses both switches and keeps my original selection', async ({ session }) => {
  expect(world.currentContractResults?.active_household_id).toBe(connectorUser(session).households[0].id)
})

When('I exercise the schema-sensitive current MCP tools', async ({ page, session }) => {
  await authorizeCurrentMcp(page, session, async (accessToken) => {
    const todayDate = new Date().toISOString().slice(0, 10)
    const todo = currentStructuredContent(
      await callCurrentMcpTool(accessToken, 'create_todo', {
        title: 'Default-date todo',
      }),
    ).todo
    const idea = currentStructuredContent(
      await callCurrentMcpTool(accessToken, 'create_meal_idea', {
        title: 'Default-date idea',
      }),
    ).idea
    const meal = currentStructuredContent(
      await callCurrentMcpTool(accessToken, 'create_meal', {
        title: 'Schema contract meal',
        date: '2099-03-01',
      }),
    ).meal as { id: string }

    const firstOutcome = currentStructuredContent(
      await callCurrentMcpTool(accessToken, 'record_meal_outcome', {
        meal_id: meal.id,
        status: 'did_not_happen',
        reason: 'other',
        note: 'Plans changed',
      }),
    ).outcome
    const outcome = currentStructuredContent(
      await callCurrentMcpTool(accessToken, 'record_meal_outcome', {
        meal_id: meal.id,
        status: 'as_planned',
      }),
    ).outcome
    const outcomes = currentStructuredContent(
      await callCurrentMcpTool(accessToken, 'list_meal_outcomes', {
        from: '2099-03-01',
        to: '2099-03-01',
      }),
    ).outcomes

    const event = currentStructuredContent(
      await callCurrentMcpTool(accessToken, 'create_event', {
        date: '2099-03-01',
        end_date: '2099-03-03',
        event_name: 'Visitors',
        extra_adults: 2,
      }),
    ).event as { id: string }
    const events = currentStructuredContent(
      await callCurrentMcpTool(accessToken, 'list_events', {
        from: '2099-03-02',
        to: '2099-03-02',
      }),
    ).events

    const householdId = world.householdId
    if (!householdId) throw new Error('Plugin contract scenario requires a household')
    const admin = getAdminClient()
    const { data: ingredient, error: ingredientError } = await admin
      .from('ingredients')
      .insert({
        household_id: householdId,
        name: 'Review allergen',
        starred: false,
        warning: true,
      })
      .select('id')
      .single()
    if (ingredientError || !ingredient) {
      throw new Error(ingredientError?.message ?? 'Could not seed ingredient')
    }
    const { error: linkError } = await admin
      .from('meal_plan_ingredients')
      .insert({ meal_plan_id: meal.id, ingredient_id: ingredient.id })
    if (linkError) throw new Error(linkError.message)

    const currentUser = session.authedUser
    if (!currentUser) throw new Error('Plugin contract scenario requires a signed-in user')
    const { data: foreignHousehold, error: foreignHouseholdError } = await admin
      .from('households')
      .insert({ name: 'Foreign outcome household', created_by: currentUser.userId })
      .select('id')
      .single()
    if (foreignHouseholdError || !foreignHousehold) {
      throw new Error(foreignHouseholdError?.message ?? 'Could not seed foreign household')
    }
    const { data: foreignMeal, error: foreignMealError } = await admin
      .from('meal_plans')
      .insert({
        household_id: foreignHousehold.id,
        title: 'Foreign meal',
        date: '2099-03-01',
        created_by: currentUser.userId,
      })
      .select('id')
      .single()
    if (foreignMealError || !foreignMeal) {
      throw new Error(foreignMealError?.message ?? 'Could not seed foreign meal')
    }
    const foreignOutcomeBody = await callCurrentMcpTool(accessToken, 'record_meal_outcome', {
      meal_id: foreignMeal.id,
      status: 'as_planned',
    })

    const copiedMeal = currentStructuredContent(
      await callCurrentMcpTool(accessToken, 'copy_meal', {
        id: meal.id,
        target_date: '2099-03-02',
      }),
    ).meal as { id: string }
    const { count: copiedIngredientCount, error: copiedIngredientError } = await admin
      .from('meal_plan_ingredients')
      .select('*', { count: 'exact', head: true })
      .eq('meal_plan_id', copiedMeal.id)
    if (copiedIngredientError) throw new Error(copiedIngredientError.message)

    const shoppingList = currentStructuredContent(
      await callCurrentMcpTool(accessToken, 'get_shopping_list', {
        from: '2099-03-01',
        to: '2099-03-02',
      }),
    ).shopping_list

    await callCurrentMcpTool(accessToken, 'clear_meal_outcome', { meal_id: meal.id })
    const clearedOutcomes = currentStructuredContent(
      await callCurrentMcpTool(accessToken, 'list_meal_outcomes', {
        from: '2099-03-01',
        to: '2099-03-01',
      }),
    ).outcomes
    await callCurrentMcpTool(accessToken, 'delete_event', { id: event.id })
    const deletedEvents = currentStructuredContent(
      await callCurrentMcpTool(accessToken, 'list_events', {
        from: '2099-03-02',
        to: '2099-03-02',
      }),
    ).events

    world.currentContractResults = {
      todayDate,
      todo,
      idea,
      mealId: meal.id,
      firstOutcome,
      outcome,
      outcomes,
      events,
      foreignOutcomeRejected: JSON.stringify(foreignOutcomeBody).includes('Meal not found'),
      copiedIngredientCount,
      shoppingList,
      clearedOutcomes,
      deletedEvents,
    }
  })
})

// ── Request steps ─────────────────────────────────────────────────────────

When('I send an MCP initialize request', async () => {
  world.lastMcpResponse = await mcpFetch({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    },
  }, null)  // no auth — initialize is public
  world.lastMcpBody = await readMcpBody(world.lastMcpResponse)
})

When('I send an MCP tools\\/list request', async () => {
  world.lastMcpResponse = await mcpFetch(
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    null,
  )
  world.lastMcpBody = await readMcpBody(world.lastMcpResponse)
})

When('I send an MCP notifications\\/initialized message', async () => {
  world.lastMcpResponse = await mcpFetch(
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    null,
  )
})

When('I send an MCP request for method {string}', async ({ page: _page }, method: string) => {
  world.lastMcpResponse = await mcpFetch(
    { jsonrpc: '2.0', id: 3, method, params: {} },
    null,
  )
  world.lastMcpBody = await readMcpBody(world.lastMcpResponse)
})

When('I send a malformed MCP request body', async () => {
  world.lastMcpResponse = await mcpFetch('{ invalid json !!!', null)
  world.lastMcpBody = await readMcpBody(world.lastMcpResponse)
})

When('I send a plain GET request to the MCP endpoint without authentication', async () => {
  world.lastMcpResponse = await fetch(MCP_URL)
  world.lastMcpBody = await readMcpBody(world.lastMcpResponse)
})

When(
  'I call MCP tool {string} without authentication',
  async ({ page: _page }, toolName: string) => {
    world.lastMcpResponse = await mcpFetch(
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: toolName, arguments: {} } },
      null,   // explicitly no auth
      null,
    )
    world.lastMcpBody = await readMcpBody(world.lastMcpResponse)
  },
)

When(
  'I call MCP tool {string} with arguments:',
  async ({ page: _page }, toolName: string, argsJson: string) => {
    const args = JSON.parse(argsJson) as Record<string, unknown>
    world.lastMcpResponse = await mcpFetch({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: toolName, arguments: args },
    })
    world.lastMcpBody = await readMcpBody(world.lastMcpResponse)

    // Capture todo id from create_todo results for later steps.
    if (toolName === 'create_todo') {
      const text = extractMcpText(world.lastMcpBody)
      if (text) {
        const parsed = JSON.parse(text) as { todo?: { id: string } }
        if (parsed.todo?.id) world.lastMcpTodoId = parsed.todo.id
      }
    }
  },
)

When('I call MCP tool {string} with the last created todo id', async ({ page: _page }, toolName: string) => {
  expect(world.lastMcpTodoId).not.toBeNull()
  world.lastMcpResponse = await mcpFetch({
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: { name: toolName, arguments: { id: world.lastMcpTodoId } },
  })
  world.lastMcpBody = await readMcpBody(world.lastMcpResponse)
})

// ── Assertion steps ───────────────────────────────────────────────────────

Then('the MCP response status is {int}', async ({ page: _page }, status: number) => {
  expect(world.lastMcpResponse?.status).toBe(status)
})

Then(
  'the MCP response has a WWW-Authenticate header pointing at the protected resource metadata',
  async () => {
    const header = world.lastMcpResponse?.headers.get('WWW-Authenticate')
    expect(header).toMatch(/^Bearer resource_metadata="/)
    expect(header).toContain('/.well-known/oauth-protected-resource')
  },
)

Then('the current MCP response advertises its protected resource metadata', async () => {
  const header = world.lastMcpResponse?.headers.get('WWW-Authenticate')
  expect(header).toContain(`${CURRENT_MCP_URL}/oauth-protected-resource`)
})

When('I request the MCP protected resource metadata', async () => {
  world.lastDiscoveryResponse = await fetch(
    `${FUNCTION_URL}/.well-known/oauth-protected-resource`,
  )
  world.lastDiscoveryBody = await readBody(world.lastDiscoveryResponse)
})

Then('the MCP response is a valid JSON-RPC 2.0 result', async () => {
  const body = world.lastMcpBody
  expect(body?.jsonrpc).toBe('2.0')
  expect(body).toHaveProperty('result')
  expect(body).not.toHaveProperty('error')
})

Then('the MCP response is a valid JSON-RPC 2.0 error', async () => {
  const body = world.lastMcpBody
  expect(body?.jsonrpc).toBe('2.0')
  expect(body).toHaveProperty('error')
})

Then('the MCP tool response reports an access level denial', async () => {
  expect(JSON.stringify(world.lastMcpBody)).toContain(
    'Your household access level cannot use the ChatGPT plugin.',
  )
})

Then(
  'the current MCP structured result contains a {string} array',
  async ({ page: _page }, key: string) => {
    const structuredContent = (
      world.lastMcpBody as {
        result?: { structuredContent?: Record<string, unknown> }
      }
    ).result?.structuredContent
    expect(Array.isArray(structuredContent?.[key])).toBe(true)
  },
)

Then('the current MCP tools honour their persisted schema contracts', async () => {
  const results = world.currentContractResults as {
    todayDate: string
    todo: { date: string }
    idea: { date: string }
    mealId: string
    firstOutcome: { meal_id: string; status: string; reason: string; note: string }
    outcome: { status: string; reason: string | null; note: string | null }
    outcomes: { meal_id: string }[]
    events: { event_name: string }[]
    foreignOutcomeRejected: boolean
    copiedIngredientCount: number | null
    shoppingList: { warning: boolean; meal_count: number }[]
    clearedOutcomes: unknown[]
    deletedEvents: unknown[]
  } | null
  expect(results).not.toBeNull()
  expect(results?.todo.date).toBe(results?.todayDate)
  expect(results?.idea.date).toBe(results?.todayDate)
  expect(results?.firstOutcome).toEqual({
    meal_id: results?.mealId,
    status: 'did_not_happen',
    reason: 'other',
    note: 'Plans changed',
  })
  expect(results?.outcome).toMatchObject({
    status: 'as_planned',
    reason: null,
    note: null,
  })
  expect(results?.outcomes).toHaveLength(1)
  expect(results?.outcomes[0]?.meal_id).toBe(results?.mealId)
  expect(results?.events).toEqual(
    expect.arrayContaining([expect.objectContaining({ event_name: 'Visitors' })]),
  )
  expect(results?.foreignOutcomeRejected).toBe(true)
  expect(results?.copiedIngredientCount).toBe(1)
  expect(results?.shoppingList).toEqual(
    expect.arrayContaining([expect.objectContaining({ warning: true, meal_count: 2 })]),
  )
  expect(results?.clearedOutcomes).toHaveLength(0)
  expect(results?.deletedEvents).toHaveLength(0)
})

// ── Meal inspiration from history ──────────────────────────────────────────

function daysAgo(days: number): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - days)
  return d.toISOString().slice(0, 10)
}

const HISTORY_SEED = {
  fishPie: daysAgo(300),
  firstCurry: daysAgo(200),
  secondCurry: daysAgo(100),
  firstPizza: daysAgo(10),
  recent: daysAgo(5),
}

Given('the household has a year of past meals with ingredients and outcomes', async ({ session }) => {
  const householdId = world.householdId
  const currentUser = session.authedUser
  if (!householdId || !currentUser) throw new Error('History seeding requires a signed-in household')
  const admin = getAdminClient()

  const ingredientNames = ['Fish', 'Potato', 'Chicken', 'Rice', 'Cheese', 'Tomato', 'Lentils']
  const { data: ingredients, error: ingredientError } = await admin
    .from('ingredients')
    .insert(ingredientNames.map((name) => ({
      household_id: householdId,
      name,
      starred: name === 'Lentils',
      warning: false,
    })))
    .select('id, name')
  if (ingredientError || !ingredients) throw new Error(ingredientError?.message ?? 'Could not seed ingredients')
  const ingredientId = (name: string): string => {
    const match = ingredients.find((ingredient) => ingredient.name === name)
    if (!match) throw new Error(`Missing seeded ingredient ${name}`)
    return match.id
  }

  const meals: { title: string; date: string; ingredients: string[]; outcome?: 'as_planned' | 'did_not_happen' }[] = [
    { title: 'Fish pie', date: HISTORY_SEED.fishPie, ingredients: ['Fish', 'Potato'], outcome: 'as_planned' },
    { title: 'Curry', date: HISTORY_SEED.firstCurry, ingredients: ['Chicken', 'Rice'], outcome: 'did_not_happen' },
    { title: 'curry', date: HISTORY_SEED.secondCurry, ingredients: ['Chicken', 'Rice'], outcome: 'as_planned' },
    { title: 'Pizza', date: HISTORY_SEED.firstPizza, ingredients: ['Cheese'] },
    { title: 'Pizza', date: HISTORY_SEED.recent, ingredients: ['Cheese', 'Tomato'] },
    { title: 'Salad', date: HISTORY_SEED.recent, ingredients: ['Chicken'] },
  ]

  for (const meal of meals) {
    const { data: inserted, error: mealError } = await admin
      .from('meal_plans')
      .insert({ household_id: householdId, title: meal.title, date: meal.date, created_by: currentUser.userId })
      .select('id')
      .single()
    if (mealError || !inserted) throw new Error(mealError?.message ?? `Could not seed ${meal.title}`)
    if (meal.ingredients.length > 0) {
      const { error: linkError } = await admin
        .from('meal_plan_ingredients')
        .insert(meal.ingredients.map((name) => ({ meal_plan_id: inserted.id, ingredient_id: ingredientId(name) })))
      if (linkError) throw new Error(linkError.message)
    }
    if (meal.outcome) {
      const { error: outcomeError } = await admin
        .from('meal_outcomes')
        .insert({
          household_id: householdId,
          meal_plan_id: inserted.id,
          status: meal.outcome,
          reason: meal.outcome === 'did_not_happen' ? 'ate_out' : null,
          recorded_by: currentUser.userId,
        })
      if (outcomeError) throw new Error(outcomeError.message)
    }
  }
})

When('I ask the current MCP endpoint about the household meal history', async ({ page, session }) => {
  await authorizeCurrentMcp(page, session, async (accessToken) => {
    const historyBody = await callCurrentMcpTool(accessToken, 'get_meal_history', {})
    const history = currentStructuredContent(historyBody) as HistoryResults['history']
    const historyText = extractMcpText(historyBody)
    const stats = currentStructuredContent(
      await callCurrentMcpTool(accessToken, 'get_ingredient_stats', {}),
    ) as HistoryResults['stats']

    const pages: HistoryResults['pages'] = []
    let from: string | null = HISTORY_SEED.fishPie
    while (from && pages.length < 10) {
      const pageResult = currentStructuredContent(
        await callCurrentMcpTool(accessToken, 'list_meals', { from, to: daysAgo(0), limit: 2 }),
      ) as HistoryResults['pages'][number]
      pages.push(pageResult)
      from = pageResult.has_more ? pageResult.next_from : null
    }

    world.historyResults = { history, historyText, stats, pages }
  })
})

function historyResults(): HistoryResults {
  if (!world.historyResults) throw new Error('Meal history has not been requested yet')
  return world.historyResults
}

Then('the meal history lists one entry per dish with the longest-unplanned dish first', async () => {
  const { history } = historyResults()
  expect(history.total_meals).toBe(6)
  expect(history.dishes.map((dish) => dish.title)).toEqual(['Fish pie', 'curry', 'Pizza', 'Salad'])
  expect(history.dishes[0].days_since_last_planned).toBe(300)
  expect(history.dishes[0].last_planned).toBe(HISTORY_SEED.fishPie)
})

Then('the meal history reports how often each dish was planned and whether it happened', async () => {
  const curry = historyResults().history.dishes.find((dish) => dish.title.toLowerCase() === 'curry')
  expect(curry).toMatchObject({
    times_planned: 2,
    first_planned: HISTORY_SEED.firstCurry,
    last_planned: HISTORY_SEED.secondCurry,
    times_as_planned: 1,
    times_did_not_happen: 1,
  })
})

Then('the meal history includes the ingredients used by each dish', async () => {
  const pizza = historyResults().history.dishes.find((dish) => dish.title === 'Pizza')
  expect(pizza?.ingredients).toEqual(['Cheese', 'Tomato'])
})

Then('the ingredient statistics rank the most-used ingredient first with example meals', async () => {
  const [top] = historyResults().stats.ingredients
  expect(top).toMatchObject({ name: 'Chicken', meal_count: 3, last_used: HISTORY_SEED.recent })
  expect(top.example_meals).toEqual(expect.arrayContaining(['Salad', 'curry']))
})

Then('the ingredient statistics include never-used household ingredients with a zero count', async () => {
  const lentils = historyResults().stats.ingredients.find((stat) => stat.name === 'Lentils')
  expect(lentils).toEqual({
    name: 'Lentils',
    starred: true,
    warning: false,
    meal_count: 0,
    last_used: null,
    example_meals: [],
  })
})

Then('the current MCP text content names the past dishes', async () => {
  const text = historyResults().historyText ?? ''
  expect(text).toContain('Fish pie')
  expect(text).toContain('Pizza')
  expect(text).toContain(HISTORY_SEED.fishPie)
})

Then('listing the past meals two at a time pages through every meal exactly once', async () => {
  const { pages } = historyResults()
  expect(pages.length).toBeGreaterThan(1)
  expect(pages.slice(0, -1).every((pageResult) => pageResult.has_more)).toBe(true)
  expect(pages[pages.length - 1].has_more).toBe(false)
  const ids = pages.flatMap((pageResult) => pageResult.meals.map((meal) => meal.id))
  expect(new Set(ids).size).toBe(6)
  expect(ids).toHaveLength(6)
  const salad = pages.flatMap((pageResult) => pageResult.meals).find((meal) => meal.title === 'Salad')
  expect(salad?.ingredients).toEqual(['Chicken'])
})

Given('the household has three meals on one day and a meal on the next day', async () => {
  const householdId = world.householdId
  if (!householdId) throw new Error('No current MCP household')
  const { error } = await getAdminClient().from('meal_plans').insert([
    ...['Breakfast', 'Lunch', 'Dinner'].map((title) => ({
      title, date: daysAgo(2), household_id: householdId, created_at: '2026-01-01T10:00:00.123456Z',
    })),
    { title: 'Soup', date: daysAgo(1), household_id: householdId, created_at: '2026-01-01T10:00:00.123456Z' },
  ])
  if (error) throw error
})

Then('a cursor lists those four meals exactly once at two meals per page', async ({ page, session }) => {
  await authorizeCurrentMcp(page, session, async (token) => {
    const args = { from: daysAgo(2), to: daysAgo(1), limit: 2 }
    const first = currentStructuredContent(
      await callCurrentMcpTool(token, 'list_meals', args),
    ) as HistoryResults['pages'][number]
    expect(first.meals).toHaveLength(2)
    expect(first.has_more).toBe(true)
    expect(first.next_from).toBeNull()
    expect(first.next_cursor).toEqual(expect.any(String))
    const second = currentStructuredContent(
      await callCurrentMcpTool(token, 'list_meals', { ...args, cursor: first.next_cursor }),
    ) as HistoryResults['pages'][number]
    expect(second.meals).toHaveLength(2)
    expect(second.has_more).toBe(false)
    const listed = [...first.meals, ...second.meals].map((meal) => meal.title).sort()
    expect(listed).toEqual(['Breakfast', 'Dinner', 'Lunch', 'Soup'])
  })
})

Given('the household has over a thousand meals and ingredients in the requested history', async () => {
  const householdId = world.householdId
  if (!householdId) throw new Error('No current MCP household')
  const admin = getAdminClient()
  for (let start = 0; start < 1_003; start += 250) {
    const indexes = Array.from({ length: Math.min(250, 1_003 - start) }, (_, index) => start + index)
    const inserts = await Promise.all([
      admin.from('meal_plans').insert(indexes.map(() => ({
        household_id: householdId, title: 'Curry', date: daysAgo(2),
      }))),
      admin.from('ingredients').insert(indexes.map((index) => ({
        household_id: householdId, name: `History ingredient ${index}`,
      }))),
    ])
    for (const { error } of inserts) if (error) throw error
  }
})

Then('the current MCP summaries cover the complete household history', async ({ page, session }) => {
  await authorizeCurrentMcp(page, session, async (token) => {
    const args = { from: daysAgo(3), to: daysAgo(1) }
    const history = currentStructuredContent(await callCurrentMcpTool(token, 'get_meal_history', args))
    const stats = currentStructuredContent(
      await callCurrentMcpTool(token, 'get_ingredient_stats', args),
    ) as HistoryResults['stats']
    expect(history.total_meals).toBe(1_003)
    expect(history.dishes).toMatchObject([{ title: 'Curry', times_planned: 1_003 }])
    expect(stats.ingredients).toHaveLength(1_003)
    expect(stats.ingredients.every((ingredient) => ingredient.meal_count === 0)).toBe(true)
  })
})

Then('the MCP error code is {int}', async ({ page: _page }, code: number) => {
  const error = (world.lastMcpBody as { error?: { code: number } })?.error
  expect(error?.code).toBe(code)
})

Then('the MCP result contains protocolVersion {string}', async ({ page: _page }, version: string) => {
  const result = (world.lastMcpBody as { result?: { protocolVersion: string } })?.result
  expect(result?.protocolVersion).toBe(version)
})

Then('the MCP result contains serverInfo name {string}', async ({ page: _page }, name: string) => {
  const result = (world.lastMcpBody as { result?: { serverInfo?: { name: string } } })?.result
  expect(result?.serverInfo?.name).toBe(name)
})

Then('the MCP result has a tools capability', async () => {
  const result = (world.lastMcpBody as { result?: { capabilities?: { tools?: unknown } } })?.result
  expect(result?.capabilities?.tools).toBeDefined()
})

Then('the MCP result contains a tools array', async () => {
  const result = (world.lastMcpBody as { result?: { tools?: unknown[] } })?.result
  expect(Array.isArray(result?.tools)).toBe(true)
})

Then('the discovery response identifies the current MCP resource', async () => {
  expect(world.lastDiscoveryBody?.resource).toBe(CURRENT_MCP_URL)
})

Then('the discovery response identifies Supabase Auth as its authorization server', async () => {
  expect(world.lastDiscoveryBody?.authorization_servers).toEqual([
    `${SUPABASE_URL}/auth/v1`,
  ])
})

Then('the tools array includes a tool named {string}', async ({ page: _page }, toolName: string) => {
  const tools = ((world.lastMcpBody as { result?: { tools?: { name: string }[] } })?.result?.tools) ?? []
  expect(tools.some((t) => t.name === toolName)).toBe(true)
})

Then('the MCP tool result content contains a {string} array', async ({ page: _page }, key: string) => {
  const text = extractMcpText(world.lastMcpBody)
  expect(text).not.toBeNull()
  const parsed = JSON.parse(text ?? '') as Record<string, unknown>
  expect(Array.isArray(parsed[key])).toBe(true)
})

Then('the MCP tool result content contains an {string} array', async ({ page: _page }, key: string) => {
  const text = extractMcpText(world.lastMcpBody)
  expect(text).not.toBeNull()
  const parsed = JSON.parse(text ?? '') as Record<string, unknown>
  expect(Array.isArray(parsed[key])).toBe(true)
})

Then('the MCP tool result content contains a todo titled {string}', async ({ page: _page }, title: string) => {
  const text = extractMcpText(world.lastMcpBody)
  expect(text).not.toBeNull()
  const parsed = JSON.parse(text ?? '') as { todo?: { title: string } }
  expect(parsed.todo?.title).toBe(title)
})

Then('the MCP tool result content contains a meal titled {string}', async ({ page: _page }, title: string) => {
  const text = extractMcpText(world.lastMcpBody)
  expect(text).not.toBeNull()
  const parsed = JSON.parse(text ?? '') as { meal?: { title: string } }
  expect(parsed.meal?.title).toBe(title)
})

Then('the MCP tool result todo has a completed_on date', async () => {
  const text = extractMcpText(world.lastMcpBody)
  expect(text).not.toBeNull()
  const parsed = JSON.parse(text ?? '') as { todo?: { completed_on: string | null } }
  expect(parsed.todo?.completed_on).not.toBeNull()
})

Then('the MCP tool result todo has no completed_on date', async () => {
  const text = extractMcpText(world.lastMcpBody)
  expect(text).not.toBeNull()
  const parsed = JSON.parse(text ?? '') as { todo?: { completed_on: string | null } }
  expect(parsed.todo?.completed_on).toBeNull()
})

// ══════════════════════════════════════════════════════════════════════════
// OAuth discovery & flow steps (chatgpt-plugin-auth Edge Function)
// ══════════════════════════════════════════════════════════════════════════

function base64UrlEncode(bytes: Buffer): string {
  return bytes
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

// ── Discovery assertion helpers (shared by MCP + OAuth discovery scenarios) ─

Then('the discovery response status is {int}', async ({ page: _page }, status: number) => {
  expect(world.lastDiscoveryResponse?.status).toBe(status)
})

Then('the discovery response contains a {string} field', async ({ page: _page }, key: string) => {
  expect(world.lastDiscoveryBody).toHaveProperty(key)
})

Then('the discovery response contains an {string} field', async ({ page: _page }, key: string) => {
  expect(world.lastDiscoveryBody).toHaveProperty(key)
})

Then('the discovery response contains an {string} array', async ({ page: _page }, key: string) => {
  const value = world.lastDiscoveryBody?.[key]
  expect(Array.isArray(value)).toBe(true)
})

Then(
  'the discovery response lists {string} in {string}',
  async ({ page: _page }, item: string, key: string) => {
    const value = world.lastDiscoveryBody?.[key] as unknown[] | undefined
    expect(value).toContain(item)
  },
)

// ── OAuth authorization server metadata (RFC 8414) ──────────────────────────

When('I request the OAuth authorization server metadata', async () => {
  world.lastDiscoveryResponse = await fetch(
    `${AUTH_FUNCTION_URL}/.well-known/oauth-authorization-server`,
  )
  world.lastDiscoveryBody = await readBody(world.lastDiscoveryResponse)
})

// ── Dynamic Client Registration (RFC 7591) ──────────────────────────────────

When(
  'I register a new OAuth client with redirect_uris:',
  async ({ page: _page }, redirectUrisJson: string) => {
    const redirectUris = JSON.parse(redirectUrisJson) as string[]
    world.lastRegisterResponse = await fetch(`${AUTH_FUNCTION_URL}/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ redirect_uris: redirectUris }),
    })
    world.lastRegisterBody = await readBody(world.lastRegisterResponse)
  },
)

Then('the registration response status is {int}', async ({ page: _page }, status: number) => {
  expect(world.lastRegisterResponse?.status).toBe(status)
})

Then('the registration response contains a {string} field', async ({ page: _page }, key: string) => {
  expect(world.lastRegisterBody).toHaveProperty(key)
})

Then(
  'the registration response contains token_endpoint_auth_method {string}',
  async ({ page: _page }, method: string) => {
    expect(world.lastRegisterBody?.token_endpoint_auth_method).toBe(method)
  },
)

// ── PKCE authorization code flow ─────────────────────────────────────────────

const OAUTH_REDIRECT_URI = 'https://chatgpt.com/aip/oauth/callback'

Given('a PKCE code verifier and matching code_challenge', async () => {
  const crypto = await import('node:crypto')
  const verifierBytes = crypto.randomBytes(32)
  const verifier = base64UrlEncode(verifierBytes)
  const challenge = base64UrlEncode(crypto.createHash('sha256').update(verifier).digest())
  world.pkceVerifier = verifier
  world.pkceChallenge = challenge
})

When(
  'I request an authorization code with email and password and the code_challenge',
  async () => {
    const email = world.oauthEmail
    const password = world.oauthPassword
    const codeChallenge = world.pkceChallenge
    if (!email || !password || !codeChallenge) {
      throw new Error('Missing seeded user credentials or PKCE code_challenge')
    }

    const authorizeUrl = new URL(`${AUTH_FUNCTION_URL}/authorize`)
    authorizeUrl.searchParams.set('client_id', 'planny-test-client')
    authorizeUrl.searchParams.set('redirect_uri', OAUTH_REDIRECT_URI)
    authorizeUrl.searchParams.set('state', 'test-state-123')
    authorizeUrl.searchParams.set('email', email)
    authorizeUrl.searchParams.set('password', password)
    authorizeUrl.searchParams.set('code_challenge', codeChallenge)
    authorizeUrl.searchParams.set('code_challenge_method', 'S256')

    const res = await fetch(authorizeUrl.toString(), { redirect: 'manual' })
    expect(res.status).toBe(302)
    const location = res.headers.get('Location')
    if (!location) throw new Error('Expected a Location header on the /authorize redirect')
    world.lastAuthRedirectUrl = new URL(location)
  },
)

Then('I am redirected with an authorization code and the original state', async () => {
  const redirectUrl = world.lastAuthRedirectUrl
  expect(redirectUrl).not.toBeNull()
  world.lastAuthCode = redirectUrl?.searchParams.get('code') ?? null
  world.lastAuthState = redirectUrl?.searchParams.get('state') ?? null
  expect(world.lastAuthCode).not.toBeNull()
  expect(world.lastAuthState).toBe('test-state-123')
})

async function exchangeAuthCode(codeVerifier?: string): Promise<void> {
  const code = world.lastAuthCode
  if (!code) throw new Error('No authorization code captured yet')
  const body: Record<string, string> = {
    grant_type: 'authorization_code',
    code,
    redirect_uri: OAUTH_REDIRECT_URI,
  }
  if (codeVerifier !== undefined) body.code_verifier = codeVerifier

  world.lastTokenResponse = await fetch(`${AUTH_FUNCTION_URL}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  world.lastTokenBody = await readBody(world.lastTokenResponse)
  const refreshToken = (world.lastTokenBody as { refresh_token?: string })?.refresh_token
  if (refreshToken) world.lastRefreshToken = refreshToken
}

When('I exchange the authorization code for tokens using the code_verifier', async () => {
  const verifier = world.pkceVerifier
  if (!verifier) throw new Error('No PKCE code_verifier generated yet')
  await exchangeAuthCode(verifier)
})

When('I exchange the authorization code for tokens without a code_verifier', async () => {
  await exchangeAuthCode(undefined)
})

When('I exchange the authorization code for tokens using a wrong code_verifier', async () => {
  await exchangeAuthCode('this-is-definitely-the-wrong-verifier')
})

Then('the OAuth token response contains an access_token and refresh_token', async () => {
  expect(world.lastTokenResponse?.status).toBe(200)
  expect(world.lastTokenBody).toHaveProperty('access_token')
  expect(world.lastTokenBody).toHaveProperty('refresh_token')
})

Then('the OAuth token exchange fails with status {int}', async ({ page: _page }, status: number) => {
  expect(world.lastTokenResponse?.status).toBe(status)
})

// ── Password & refresh grants ────────────────────────────────────────────────

When(
  "I request tokens with the password grant using the seeded user's credentials",
  async () => {
    world.lastTokenResponse = await fetch(`${AUTH_FUNCTION_URL}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'password',
        email: world.oauthEmail,
        password: world.oauthPassword,
      }),
    })
    world.lastTokenBody = await readBody(world.lastTokenResponse)
    const refreshToken = (world.lastTokenBody as { refresh_token?: string })?.refresh_token
    if (refreshToken) world.lastRefreshToken = refreshToken
  },
)

When("I request tokens with the refresh_token grant using the last refresh token", async () => {
  expect(world.lastRefreshToken).not.toBeNull()
  world.lastTokenResponse = await fetch(`${AUTH_FUNCTION_URL}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      refresh_token: world.lastRefreshToken,
    }),
  })
  world.lastTokenBody = await readBody(world.lastTokenResponse)
  const refreshToken = (world.lastTokenBody as { refresh_token?: string })?.refresh_token
  if (refreshToken) world.lastRefreshToken = refreshToken
})

// ── Private helpers ───────────────────────────────────────────────────────

/** Extract the text content from an MCP tools/call result body. */
function extractMcpText(body: Record<string, unknown> | null): string | null {
  if (!body) return null
  const result = (body as { result?: { content?: { type: string; text: string }[] } })?.result
  const content = result?.content ?? []
  const textItem = content.find((c) => c.type === 'text')
  return textItem?.text ?? null
}
