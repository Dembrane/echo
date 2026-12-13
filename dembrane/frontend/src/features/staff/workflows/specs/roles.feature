Feature: Choose who receives a staff role

  Scenario: Staff start from the whole matrix
    Given Jules can grant two staff roles
    When Jules opens Apply staff type
    Then neither the person nor the role is preselected
    When Jules selects the second person and the billing role
    Then the preview names the recipient and shows permanent write access
    When Jules enters the reason and changes the person
    Then the role and reason are cleared and no change is sent

  Scenario: A single grant is time limited
    Given Jules can grant two staff roles
    When Jules opens an empty grant and sets a past end date
    Then the form refuses that date without sending the change
    When Jules chooses a future date
    Then the proposed access is read only and the end time is clear

  Scenario: The server has supplied no role definitions
    Given the role catalogue is unavailable
    When Jules opens the matrix
    Then applying a locally guessed role is unavailable

  Scenario: A policy name alone cannot tell a reviewer what someone may do
    Given one person can only read billing and another can write until a set date
    When Jules opens the matrix
    Then the matrix shows the limits on both grants instead of the Finance role
    When Jules selects Finance for the reader
    Then Jules sees that the level stays the same and cannot submit a change
