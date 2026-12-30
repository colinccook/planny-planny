@ChatGPTPlugin
# #IntegrationTesting #Backend #ChatGptPlugin #McpDataVolume #HouseholdPlanning !DinerPlanningPage !PlanningOutcomesEditor
Feature: ChatGPT MCP Endpoint
  The current MCP Streamable HTTP endpoint at /mcp lets ChatGPT
  connect through Supabase Auth OAuth 2.1. The legacy /sse endpoint
  remains temporarily available while existing connections migrate.

  Background:
    Given I am signed in as an owner of a household for the plugin

  # ── Current MCP endpoint and OAuth discovery ──────────────────────────

  Scenario: The current MCP endpoint challenges an unauthenticated client
    When I initialize the current MCP endpoint without authentication
    Then the MCP response status is 401
    And the current MCP response advertises its protected resource metadata

  Scenario: The current MCP protected resource metadata uses Supabase Auth
    When I request the current MCP protected resource metadata
    Then the discovery response status is 200
    And the discovery response identifies the current MCP resource
    And the discovery response identifies Supabase Auth as its authorization server

  Scenario: An approved Supabase OAuth grant can list current MCP tools
    When I authorize the current MCP endpoint through Supabase OAuth
    Then the MCP response is a valid JSON-RPC 2.0 result
    And the MCP result contains a tools array
    And the tools array includes a tool named "list_meals"
    And the tools array includes a tool named "get_meal_planning_context"
    And the tools array includes a tool named "add_meal_goal_ticks"
    And the tools array includes a tool named "remove_meal_goal_ticks"
    And the tools array includes a tool named "update_diner"
    And the tools array includes a tool named "create_goal"
    And the tools array includes a tool named "edit_goal"
    And the tools array includes a tool named "archive_goal"

  Scenario: An honoured guest can call a current MCP tool
    Given I am signed in as an honoured guest of a household for the plugin
    When I call current MCP tool "list_todos" through Supabase OAuth with arguments:
      """
      {}
      """
    Then the MCP response is a valid JSON-RPC 2.0 result
    And the current MCP structured result contains a "todos" array

  Scenario: A voting guest cannot call a current MCP tool
    Given I am signed in as a voting guest of a household for the plugin
    When I call current MCP tool "list_todos" through Supabase OAuth with arguments:
      """
      {}
      """
    Then the MCP tool response reports an access level denial

  @pr-smoke
  Scenario: An authorised planner gets bounded goal history and can correct automatic ticks
    Then a connected planner can use outcome history and correct only its selected ticks

  @pr-smoke
  Scenario: Confirmed diner and goal edits update the open app and the connector
    Then a connected owner can correct a diner and manage goals without exposing private diner details

  Scenario Outline: The connector only lets household planners write goals
    Then a connected "<role>" can create a household goal: <allowed>

    Examples:
      | role           | allowed |
      | member         | true    |
      | honoured_guest | false   |
      | voting_guest   | false   |

  Scenario: A legacy OAuth connection cannot read the private roster even after another grant
    Then legacy grants retain ordinary access without access to the private roster

  Scenario: Honoured guests can still use the connector without private planning details
    Given I am signed in as an honoured guest of a household for the plugin
    When I call current MCP tool "get_meal_planning_context" through Supabase OAuth with arguments:
      """
      {}
      """
    Then the MCP result reports that People and Outcomes are restricted to Owners and Members

  Scenario: Current MCP tools honour their persisted schema contracts
    When I exercise the schema-sensitive current MCP tools
    Then the current MCP tools honour their persisted schema contracts

  # ── Meal inspiration from history ─────────────────────────────────────

  Scenario: An assistant can see which dishes the household has not eaten for a while
    Given the household has a year of past meals with ingredients and outcomes
    When I ask the current MCP endpoint about the household meal history
    Then the meal history lists one entry per dish with the longest-unplanned dish first
    And the meal history reports how often each dish was planned and whether it happened
    And the meal history includes the ingredients used by each dish

  Scenario: An assistant can see which ingredients the household uses most
    Given the household has a year of past meals with ingredients and outcomes
    When I ask the current MCP endpoint about the household meal history
    Then the ingredient statistics rank the most-used ingredient first with example meals
    And the ingredient statistics include never-used household ingredients with a zero count

  Scenario: Tool results carry the meal details in their text content, not just a count
    Given the household has a year of past meals with ingredients and outcomes
    When I ask the current MCP endpoint about the household meal history
    Then the current MCP text content names the past dishes

  Scenario: Listing a long range of meals pages on date boundaries
    Given the household has a year of past meals with ingredients and outcomes
    When I ask the current MCP endpoint about the household meal history
    Then listing the past meals two at a time pages through every meal exactly once

  @pr-smoke
  Scenario: A busy day can be listed in bounded pages without repeats
    Given the household has three meals on one day and a meal on the next day
    Then a cursor lists those four meals exactly once at two meals per page

  Scenario: History summaries include meals and ingredients beyond the API row cap
    Given the household has over a thousand meals and ingredients in the requested history
    Then the current MCP summaries cover the complete household history

  Scenario: An honoured guest can summarise meal history
    Given I am signed in as an honoured guest of a household for the plugin
    When I call current MCP tool "get_meal_history" through Supabase OAuth with arguments:
      """
      {}
      """
    Then the MCP response is a valid JSON-RPC 2.0 result
    And the current MCP structured result contains a "dishes" array

  Scenario: A voting guest cannot summarise meal history
    Given I am signed in as a voting guest of a household for the plugin
    When I call current MCP tool "get_meal_history" through Supabase OAuth with arguments:
      """
      {}
      """
    Then the MCP tool response reports an access level denial

  # ── MCP lifecycle — no auth required ─────────────────────────────────

  Scenario: initialize returns server capabilities without authentication
    When I send an MCP initialize request
    Then the MCP response is a valid JSON-RPC 2.0 result
    And the MCP result contains protocolVersion "2024-11-05"
    And the MCP result contains serverInfo name "Planny Planny"
    And the MCP result has a tools capability

  Scenario: tools/list returns all available tools without authentication
    When I send an MCP tools/list request
    Then the MCP response is a valid JSON-RPC 2.0 result
    And the MCP result contains a tools array
    And the tools array includes a tool named "list_todos"
    And the tools array includes a tool named "create_todo"
    And the tools array includes a tool named "list_meals"
    And the tools array includes a tool named "create_meal"
    And the tools array includes a tool named "get_shopping_list"
    And the tools array includes a tool named "get_meal_history"
    And the tools array includes a tool named "get_ingredient_stats"

  Scenario: notifications/initialized returns 204 without authentication
    When I send an MCP notifications/initialized message
    Then the MCP response status is 204

  Scenario: Unknown MCP method returns method-not-found error
    When I send an MCP request for method "unknown/method"
    Then the MCP response is a valid JSON-RPC 2.0 error
    And the MCP error code is -32601

  Scenario: Invalid JSON body returns parse error
    When I send a malformed MCP request body
    Then the MCP response is a valid JSON-RPC 2.0 error
    And the MCP error code is -32700

  # ── tools/call — auth required ────────────────────────────────────────

  Scenario: tools/call without authentication returns unauthorised error
    When I call MCP tool "list_todos" without authentication
    Then the MCP response is a valid JSON-RPC 2.0 error
    And the MCP error code is -32001

  Scenario: A voting guest cannot call a legacy MCP tool
    Given I am signed in as a voting guest of a household for the plugin
    When I call MCP tool "list_todos" with arguments:
      """
      {}
      """
    Then the MCP response is a valid JSON-RPC 2.0 error
    And the MCP error code is -32003

  Scenario: tools/call without authentication returns a 401 with a WWW-Authenticate challenge
    When I call MCP tool "list_todos" without authentication
    Then the MCP response status is 401
    And the MCP response has a WWW-Authenticate header pointing at the protected resource metadata

  Scenario: A plain unauthenticated GET on the MCP endpoint also returns a WWW-Authenticate challenge
    When I send a plain GET request to the MCP endpoint without authentication
    Then the MCP response status is 401
    And the MCP response has a WWW-Authenticate header pointing at the protected resource metadata

  # ── OAuth discovery — RFC 9728 (protected resource metadata) ───────────

  Scenario: The protected resource metadata endpoint is discoverable without authentication
    When I request the MCP protected resource metadata
    Then the discovery response status is 200
    And the discovery response contains a "resource" field
    And the discovery response contains an "authorization_servers" array

  Scenario: list_todos tool returns todos array
    When I call MCP tool "list_todos" with arguments:
      """
      {}
      """
    Then the MCP response is a valid JSON-RPC 2.0 result
    And the MCP tool result content contains a "todos" array

  Scenario: create_todo tool creates a todo
    When I call MCP tool "create_todo" with arguments:
      """
      { "title": "MCP test todo", "date": "2099-02-01" }
      """
    Then the MCP response is a valid JSON-RPC 2.0 result
    And the MCP tool result content contains a todo titled "MCP test todo"

  Scenario: create_todo tool without title returns error
    When I call MCP tool "create_todo" with arguments:
      """
      { "note": "No title" }
      """
    Then the MCP response is a valid JSON-RPC 2.0 error
    And the MCP error code is -32603

  Scenario: list_meals tool returns meals array
    When I call MCP tool "list_meals" with arguments:
      """
      {}
      """
    Then the MCP response is a valid JSON-RPC 2.0 result
    And the MCP tool result content contains a "meals" array

  Scenario: create_meal tool creates a meal
    When I call MCP tool "create_meal" with arguments:
      """
      { "title": "MCP pasta", "date": "2099-02-02" }
      """
    Then the MCP response is a valid JSON-RPC 2.0 result
    And the MCP tool result content contains a meal titled "MCP pasta"

  Scenario: list_ideas tool returns ideas array
    When I call MCP tool "list_ideas" with arguments:
      """
      {}
      """
    Then the MCP response is a valid JSON-RPC 2.0 result
    And the MCP tool result content contains an "ideas" array

  Scenario: get_shopping_list tool returns shopping_list array
    When I call MCP tool "get_shopping_list" with arguments:
      """
      {}
      """
    Then the MCP response is a valid JSON-RPC 2.0 result
    And the MCP tool result content contains a "shopping_list" array

  Scenario: complete and reopen a todo via MCP tools
    When I call MCP tool "create_todo" with arguments:
      """
      { "title": "MCP lifecycle todo", "date": "2099-02-03" }
      """
    Then the MCP response is a valid JSON-RPC 2.0 result
    When I call MCP tool "complete_todo" with the last created todo id
    Then the MCP response is a valid JSON-RPC 2.0 result
    And the MCP tool result todo has a completed_on date
    When I call MCP tool "reopen_todo" with the last created todo id
    Then the MCP response is a valid JSON-RPC 2.0 result
    And the MCP tool result todo has no completed_on date
