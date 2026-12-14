@Ingredients
# #IntegrationTesting #Frontend !IngredientsList !AddIngredientForm !IngredientTag
Feature: Manage Ingredients

  Scenario: Ingredient history includes uses beyond the first thousand links
    Given I have signed into my planning household
    And an ingredient has been planned 1001 times
    When I navigate to the ingredients page
    Then the ingredient shows 1001 uses

  Scenario: Ingredients page requires authentication
    Given I navigate to the ingredients page
    Then I should be redirected to the login page

  Scenario: Ingredients page is a protected route
    When I visit "/ingredients" without being logged in
    Then I should see the login form
