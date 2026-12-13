Feature: Answer a customer without sharing a private investigation

  Scenario: Sam switches between a private investigation and a customer reply
    Given Sam is answering a customer ticket
    When Sam drafts a reply
    And Sam adds a screenshot and a finding to an internal note
    And Sam switches back to Reply
    Then only the customer's reply is in the editor
    When Sam sends the reply
    Then only the reply reaches the customer
    And the internal note and its screenshot are still available to Sam

  Scenario: A public canned reply never quotes a private draft
    Given Sam is answering a customer ticket
    When Sam adds a screenshot and a finding to an internal note
    And Sam chooses a public canned reply
    Then the editor contains only the canned reply
    When Sam sends the reply
    Then the request contains only the canned reply
    And the internal note and its screenshot are still available to Sam

  Scenario: A reviewer reads the thread without preparing a response
    Given Sam has read-only support access
    When Sam opens a customer ticket
    Then Sam can read the thread
    And there are no controls for sending, assigning or changing the ticket
