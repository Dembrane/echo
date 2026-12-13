Feature: Follow a renewal to its source

  Scenario: Two billing accounts have the same display name
    Given Kim can read billing and has no account access
    When Kim selects the account that renews within thirty days
    Then its subscription opens with only its own workspaces
    And the invoice shortcut uses the organisation ID
    When Kim goes back
    Then the thirty-day queue is still selected

  Scenario: A training reviewer has no billing or customer access
    Given Kim can only read training records
    When Kim opens Renewals from an old subscriptions link
    Then Kim sees the certificates queue and no billing data
    When Kim opens the expiring certificate
    Then Kim sees that certificate without a revoke button or a customer link
