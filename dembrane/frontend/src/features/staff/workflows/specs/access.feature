Feature: Review staff access

  Scenario: An audit link survives a change of duties
    Given Charlie may read grants and has no audit grant
    When Charlie follows an old link to active visits
    Then the authorisation matrix is selected
    And private visit and audit records are not requested
    And Charlie cannot change a grant

  Scenario: Staff roles and company systems stay separate
    Given Charlie may read grants and has no audit grant
    When Charlie opens the company stack
    Then the company stack is selected
    And no staff grant is written
