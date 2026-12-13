Feature: Open a support ticket for the intended person

  Scenario: Internal notes stay out of an initial customer message
    Given Sam has selected Ada and drafted a question
    When Sam switches to an internal ticket and writes a private explanation
    And Sam returns to the customer ticket
    Then Ada and the original question are both visible
    When Sam opens the ticket
    Then the request to Ada contains only her original question

  Scenario: Switching customer starts a separate draft
    Given Sam has selected Ada and drafted a question
    When Sam chooses Bob instead
    Then Bob has an empty draft
    When Sam chooses Ada again
    Then Ada and the original question are both visible

  Scenario: A customer needs help before joining a workspace
    Given Ada has no listed workspace
    When Sam writes a question and opens the ticket
    Then the ticket is for Ada without any workspace change

  Scenario: An earlier attempt reached the server
    Given the first version was saved before the connection failed
    When Sam submits an edited version under the same ticket ID
    Then the existing ticket is offered instead of another submission
