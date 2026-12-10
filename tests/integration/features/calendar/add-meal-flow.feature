@MealCalendar
# #IntegrationTesting #ContinuousIntegration #Frontend #DatabaseSchemas !AddMealView !MealPlanForm !MealCard !CopyMealTray !EditRecordUnavailable
Feature: Add Meal Flow
  As a user I want to add a meal through a full-screen form
  with tray components for each field

  Scenario: Add meal page requires authentication
    When I visit "/calendar/2026-04-06/add" without being logged in
    Then I should see the login form

  Scenario: Edit meal page requires authentication
    When I visit "/calendar/2026-04-06/edit/some-id" without being logged in
    Then I should see the login form

  @pr-smoke
  Scenario: A stale meal edit link never offers to add a meal
    Given I have signed into my planning household
    When I open a meal edit link for a missing record
    Then the meal editor reports that the record is unavailable

  @pr-smoke
  Scenario: A temporary error opening a meal edit link can be retried
    Given I have signed into my planning household
    And my planning day contains a meal with an ingredient, reaction and outcome
    When the meal lookup fails while opening its edit link
    Then I can retry and update the original meal

  @pr-smoke
  Scenario: Moving a meal keeps its ingredients, reaction and outcome
    Given I have signed into my planning household
    And my planning day contains a meal with an ingredient, reaction and outcome
    When I move the meal to tomorrow from its day view
    Then the same meal, ingredient, reaction and outcome are present on the new day

  @pr-smoke
  Scenario: A rejected save does not partially change a meal
    Given I have signed into my planning household
    And my planning day contains a meal with an ingredient, reaction and outcome
    When I save the meal with an ingredient from a different household
    Then the original meal title and ingredient are still present

  Scenario Outline: Existing household roles govern transactional meal writes
    Given I have signed into my planning household
    Then a "<role>" trying to save a meal in that household is "<result>"

    Examples:
      | role           | result  |
      | owner          | allowed |
      | member         | allowed |
      | honoured_guest | allowed |
      | voting_guest   | denied  |
      | public         | denied  |

  Scenario: A copy with an invalid ingredient leaves no destination meal
    Given I have signed into my planning household
    And my planning day contains a meal with an ingredient, reaction and outcome
    When the source has a stale ingredient from another household and I try to copy it
    Then no meal is saved on the destination day

  Scenario: A device catches up after losing its Realtime connection
    Given I have signed into my planning household
    And my planning day contains a meal with an ingredient, reaction and outcome
    Then a meal change from another device appears after my connection returns
