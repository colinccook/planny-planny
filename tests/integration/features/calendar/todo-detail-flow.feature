@Todos
# #IntegrationTesting #ContinuousIntegration #Frontend !TodoDetailView !TodoList !EditRecordUnavailable
Feature: Todo Detail Flow
  As a user I want to manage a todo (rename, reschedule, add a
  note, delete it) on a dedicated full-screen view that I open
  by tapping the todo's name on the day list.

  Scenario Outline: Scheduling beyond the fortnight keeps the selected day and its meals
    Given I have signed into my planning household
    When I open the date picker for a <mode> todo <offset> days from today
    Then the selected date shows its planned meal exactly once

    Examples:
      | mode     | offset |
      | new      | -2     |
      | new      | 3      |
      | new      | 40     |
      | existing | 40     |

  Scenario: Add todo page requires authentication
    When I visit "/calendar/2026-04-06/todos/add" without being logged in
    Then I should see the login form

  Scenario: Edit todo page requires authentication
    When I visit "/calendar/2026-04-06/todos/edit/some-id" without being logged in
    Then I should see the login form

  @pr-smoke
  Scenario: A stale todo edit link never offers to add a todo
    Given I have signed into my planning household
    When I open a todo edit link for a missing record
    Then the todo editor reports that the record is unavailable

  Scenario: A temporary error opening a todo can be retried without creating a duplicate
    Given I have signed into my planning household
    When the todo lookup fails while opening a real todo edit link
    Then I can retry and update the original todo
