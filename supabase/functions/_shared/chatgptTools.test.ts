// @ChatGPTPlugin #UnitTesting #Backend #ChatGptPlugin
import { describe, expect, it, vi } from 'vitest'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { CHATGPT_TOOL_DEFINITIONS, createChatGptMcpServer, planningEdits, SERVER_INSTRUCTIONS } from './chatgptTools'

async function readMcpResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  const dataLine = text.split('\n').find((line) => line.startsWith('data: '))
  return JSON.parse(dataLine ? dataLine.slice(6) : text)
}

describe('ChatGPT MCP tool definitions', () => {
  it('gives every tool complete publication metadata', () => {
    for (const tool of CHATGPT_TOOL_DEFINITIONS) {
      expect(tool.title).toBeTruthy()
      expect(tool.description).toBeTruthy()
      expect(tool.inputSchema).toBeTruthy()
      expect(tool.outputSchema).toBeTruthy()
      expect(tool.annotations).toMatchObject({
        readOnlyHint: expect.any(Boolean),
        openWorldHint: false,
        destructiveHint: expect.any(Boolean),
      })
      expect(tool._meta.securitySchemes).toEqual([{ type: 'oauth2', scopes: [] }])
    }
  })

  it('marks every delete, move, clear, or overwrite tool as destructive', () => {
    const destructiveTools = CHATGPT_TOOL_DEFINITIONS
      .filter((tool) => tool.annotations.destructiveHint)
      .map((tool) => tool.name)

    expect(destructiveTools).toEqual(expect.arrayContaining([
      'update_todo',
      'delete_todo',
      'update_meal',
      'move_meal',
      'delete_meal',
      'record_meal_outcome',
      'clear_meal_outcome',
      'remove_meal_goal_ticks',
      'delete_meal_idea',
      'update_event',
      'delete_event',
    ]))
  })

  it('uses separate tools for copying and moving a meal', () => {
    const names = CHATGPT_TOOL_DEFINITIONS.map((tool) => tool.name)

    expect(names).toContain('copy_meal')
    expect(names).toContain('move_meal')
  })

  it('offers household discovery without a selection and validates switches', () => {
    const list = CHATGPT_TOOL_DEFINITIONS.find((tool) => tool.name === 'list_households')
    const change = CHATGPT_TOOL_DEFINITIONS.find((tool) => tool.name === 'switch_household')
    expect(list?.inputSchema.safeParse({}).success).toBe(true)
    expect(list?.annotations.readOnlyHint).toBe(true)
    expect(change?.inputSchema.safeParse({}).success).toBe(false)
    expect(change?.inputSchema.safeParse({ household_id: 'not-a-uuid' }).success).toBe(false)
    expect(change?.inputSchema.safeParse({
      household_id: 'eaed8f18-c9e8-4f01-a9fa-fab14486fd10',
    }).success).toBe(true)
    expect(change?.annotations.readOnlyHint).toBe(false)
  })

  it('rejects database-invalid todo and outcome inputs before execution', () => {
    const updateTodo = CHATGPT_TOOL_DEFINITIONS.find((tool) => tool.name === 'update_todo')
    const recordOutcome = CHATGPT_TOOL_DEFINITIONS.find(
      (tool) => tool.name === 'record_meal_outcome',
    )

    expect(updateTodo?.inputSchema.safeParse({
      id: 'eaed8f18-c9e8-4f01-a9fa-fab14486fd10',
      date: null,
    }).success).toBe(false)
    expect(recordOutcome?.inputSchema.safeParse({
      meal_id: 'eaed8f18-c9e8-4f01-a9fa-fab14486fd10',
      status: 'did_not_happen',
    }).success).toBe(false)
    expect(recordOutcome?.inputSchema.safeParse({
      meal_id: 'eaed8f18-c9e8-4f01-a9fa-fab14486fd10',
      status: 'did_not_happen',
      reason: 'other',
    }).success).toBe(false)
    expect(recordOutcome?.inputSchema.safeParse({
      meal_id: 'eaed8f18-c9e8-4f01-a9fa-fab14486fd10',
      status: 'as_planned',
      reason: 'ate_out',
    }).success).toBe(false)
  })

  it('allows signed household-size adjustments for events', () => {
    const createEvent = CHATGPT_TOOL_DEFINITIONS.find((tool) => tool.name === 'create_event')
    expect(createEvent?.inputSchema.safeParse({
      date: '2099-03-01',
      extra_adults: -1,
      extra_children: -2,
      extra_babies: 0,
    }).success).toBe(true)
  })

  it('advertises the complete metadata through the MCP transport', async () => {
    const handler = createMcpHandler(
      () => createChatGptMcpServer(async () => ({ todos: [] })),
    )
    const response = await handler.fetch(new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {},
      }),
    }))
    const body = await readMcpResponse(response) as {
      result: {
        tools: {
          name: string
          title?: string
          inputSchema?: unknown
          outputSchema?: unknown
          annotations?: Record<string, boolean>
          _meta?: { securitySchemes?: unknown[] }
        }[]
      }
    }
    const listTodos = body.result.tools.find((tool) => tool.name === 'list_todos')

    expect(listTodos?.title).toBe('List household todos')
    expect(listTodos?.outputSchema).toBeDefined()
    expect(listTodos?.annotations).toEqual({
      readOnlyHint: true,
      openWorldHint: false,
      destructiveHint: false,
    })
    expect(listTodos?._meta?.securitySchemes).toEqual([{ type: 'oauth2', scopes: [] }])

    for (const [name, first, second] of [
      ['update_diner', 'category', 'age_band'],
      ['edit_goal', 'title', 'detail'],
    ]) {
      expect(body.result.tools.find((tool) => tool.name === name)?.inputSchema).toMatchObject({
        type: 'object',
        anyOf: [{ required: [first] }, { required: [second] }],
        properties: { [second]: { anyOf: expect.arrayContaining([{ type: 'null' }]) } },
      })
    }
  })

  it('rejects empty planning edits but accepts explicitly clearing an age estimate or goal detail', () => {
    const household_id = 'eaed8f18-c9e8-4f01-a9fa-fab14486fd10'
    const confirmedEdit = { household_id, revision: 1, confirmed: true }
    const dinerEdit = { ...confirmedEdit, diner_id: household_id }
    const goalEdit = { ...confirmedEdit, goal_id: household_id }

    expect(planningEdits.update_diner.safeParse(dinerEdit).success).toBe(false)
    expect(planningEdits.edit_goal.safeParse(goalEdit).success).toBe(false)
    expect(planningEdits.update_diner.parse({ ...dinerEdit, age_band: null }).age_band).toBeNull()
    expect(planningEdits.edit_goal.parse({ ...goalEdit, detail: null }).detail).toBeNull()
  })

  it('returns schema-matching structured content from tool calls', async () => {
    const handler = createMcpHandler(
      () => createChatGptMcpServer(async () => ({ todos: [] })),
    )
    const response = await handler.fetch(new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'list_todos', arguments: {} },
      }),
    }))
    const body = await readMcpResponse(response) as {
      result: { structuredContent?: { todos?: unknown[] }; content?: { text?: string }[] }
    }

    expect(body.result.structuredContent).toEqual({ todos: [] })
    expect(body.result.content?.[0]?.text).toContain('list_todos returned 0 items.')
  })

  it('puts the full result data in the text content so clients that ignore structured content can read it', async () => {
    const meals = [{
      id: 'eaed8f18-c9e8-4f01-a9fa-fab14486fd10',
      title: 'Fish pie',
      description: null,
      date: '2026-03-01',
      ingredients: ['Fish', 'Potato'],
    }]
    const handler = createMcpHandler(
      () => createChatGptMcpServer(async () => ({ meals, has_more: false, next_from: null, next_cursor: null })),
    )
    const response = await handler.fetch(new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'list_meals', arguments: {} },
      }),
    }))
    const body = await readMcpResponse(response) as {
      result: { content?: { text?: string }[] }
    }
    const text = body.result.content?.[0]?.text ?? ''

    expect(text).toContain('Fish pie')
    expect(JSON.parse(text.slice(text.indexOf('\n') + 1))).toEqual({
      meals,
      has_more: false,
      next_from: null,
      next_cursor: null,
    })
  })

  it('offers read-only history and ingredient summaries with bounded meal paging', () => {
    const history = CHATGPT_TOOL_DEFINITIONS.find((tool) => tool.name === 'get_meal_history')
    const stats = CHATGPT_TOOL_DEFINITIONS.find((tool) => tool.name === 'get_ingredient_stats')
    const listMeals = CHATGPT_TOOL_DEFINITIONS.find((tool) => tool.name === 'list_meals')

    expect(history?.annotations.readOnlyHint).toBe(true)
    expect(stats?.annotations.readOnlyHint).toBe(true)
    expect(history?.inputSchema.safeParse({ from: '2025-11-09' }).success).toBe(true)
    expect(listMeals?.inputSchema.safeParse({ limit: 365 }).success).toBe(true)
    expect(listMeals?.inputSchema.safeParse({ limit: 366 }).success).toBe(false)
    expect(listMeals?.inputSchema.safeParse({ limit: 0 }).success).toBe(false)
  })

  it('tells the model which tool answers history and ingredient questions', () => {
    expect(SERVER_INSTRUCTIONS).toContain('get_meal_history')
    expect(SERVER_INSTRUCTIONS).toContain('get_ingredient_stats')
  })

  it('dispatches moving a meal as its own operation', async () => {
    const execute = vi.fn(async () => ({
      meal: {
        id: 'eaed8f18-c9e8-4f01-a9fa-fab14486fd10',
        title: 'Curry',
        description: null,
        date: '2026-09-18',
      },
    }))
    const handler = createMcpHandler(() => createChatGptMcpServer(execute))
    const response = await handler.fetch(new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'move_meal',
          arguments: {
            id: 'eaed8f18-c9e8-4f01-a9fa-fab14486fd10',
            target_date: '2026-09-18',
          },
        },
      }),
    }))

    expect(response.status).toBe(200)
    expect(execute).toHaveBeenCalledWith('move_meal', {
      id: 'eaed8f18-c9e8-4f01-a9fa-fab14486fd10',
      target_date: '2026-09-18',
    })
  })
})
