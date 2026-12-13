Feature: Hand feedback to Support without exposing the private exchange

  Scenario: Staff deliberately write to the requester
    Given a feedback comment contains private details
    When Jules starts a follow-up ticket
    Then the comment is in an internal draft
    When Jules switches to a customer ticket
    Then the subject and message are blank and the requester is visible
    When Jules writes a new message and checks the internal draft
    Then each audience has kept its own text
    When Jules creates the customer ticket
    Then only the new message is shared with the requester

  Scenario: A ticket exists but the link failed
    Given the first attempt to link a ticket will fail
    When Jules starts a follow-up ticket
    And creates the internal ticket
    Then the form identifies the created ticket and offers a link retry
    When Jules retries the link
    Then one internal ticket exists and the link succeeds on the second attempt

  Scenario: Feedback access alone cannot open a support case
    Given Jules can only read feedback
    When Jules views feedback linked to a support ticket
    Then the status is visible without a support link or write actions

  Scenario: A failed status lookup is not permission to open a second ticket
    Given the ticket status cannot be checked
    When Jules views the feedback
    Then only a lookup retry is offered
