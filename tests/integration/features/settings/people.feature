@People
# #IntegrationTesting #HouseholdPlanning !SettingsPage !HouseholdPlanningSettings !DinerPlanningPage !PlanningOutcomesEditor !DayHeaderStrip !DayContextBadge !DayMealsSection !MealCard !MealGoalTray !OutcomeButton
Feature: Planning meals for people and the household
  @pr-smoke
  Scenario: A household can plan portions and review a missed meal against its goals
    Given I own a household with a missed meal and a visitor
    When I add a child called "Sam" without a birth date
    And I add the personal outcome "Try more vegetables" for "Sam"
    And I add the household outcome "Use whole ingredients"
    Then I can switch from manual to People-based portions without losing the visitor
    And I can tick the personal and household outcomes without changing Meal status
    And only encouragement offers an explicit "None applied" review

  Scenario Outline: Planning details have a narrower audience than a shared meal
    Given I own a household with a missed meal and a visitor
    Then a "<role>" can see the meal but planning access is "<access>"

    Examples:
      | role           | access |
      | owner          | allowed |
      | member         | allowed |
      | honoured_guest | denied  |
      | voting_guest   | denied  |
      | public         | denied  |
      | nonmember      | denied  |

  Scenario: Reviews cannot overwrite concurrent changes and follow only the original meal
    Given I own a household with a missed meal and a visitor
    Then stale and foreign changes are refused and review history follows the meal

  Scenario: A saved review appears on another device without reloading
    Given I own a household with a missed meal and a visitor
    Then an open meal card reflects a review saved on another device
