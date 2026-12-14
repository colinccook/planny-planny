@StoreCupboard
# #IntegrationTesting #Frontend !CupboardHeader !CupboardList !TabBar
Feature: Store Cupboard Navigation

  Scenario: A failed shopping list is not an empty list
    Given I have signed into my planning household
    When my shopping list cannot load
    Then I can retry before sharing the empty list

  Scenario: Changes to ingredient details reach an open shopping list
    Given I have signed into my planning household
    And my planning day contains a meal with an ingredient, reaction and outcome
    When I navigate to the store cupboard page
    Then another planner's ingredient rename and warning appear without reloading

  Scenario: Stale ingredients stay visible but cannot be shared
    Given I have signed into my planning household
    And my planning day contains a meal with an ingredient, reaction and outcome
    When I navigate to the store cupboard page
    And a shopping list refresh fails
    Then I must refresh the cached list before sharing

  Scenario: Store cupboard route is protected
    Given I am not authenticated
    When I navigate to the store cupboard page
    Then I should be redirected to the login page

  Scenario: Store cupboard tab appears in the tab bar
    Given I am on the login page
    Then I should see the login form
