Feature: Investigate an invoice in Accounting

  Scenario: A reviewer opens the second of two invoices for the same organisation
    Given Sam can read billing and has no account access
    When Sam opens the overdue invoice from Accounting
    Then the ledger shows that exact invoice and its reference
    And there is no payment, reminder or account change
    When Sam goes back
    Then the original ageing band is still selected

  Scenario: A stale invoice link cannot silently open a neighbour
    Given Sam can change billing
    When Sam opens an old link to a missing invoice
    Then Sam sees an unavailable record and no invoice drawer
    And no payment is recorded

  Scenario: Recording a payment received offline creates a new invoice
    Given Sam can change billing
    When Sam reviews a new paid invoice for North Library
    Then the review names North Library and says existing invoices will stay unchanged
    And no payment is recorded
    When Sam cancels the review
    Then no payment is recorded

  Scenario: A reminder is recorded against only one invoice
    Given Sam can change billing
    When Sam opens the overdue invoice from Accounting
    And Sam logs a reminder
    Then one reminder is logged against that invoice
    And no payment is recorded

  Scenario: A failed invoice lookup must not look like a zero balance
    Given the invoice service is temporarily unavailable
    When Sam opens Accounting
    Then the invoice queue shows an error without a zero count
    When Sam retries the invoice lookup
    Then the two overdue invoices appear without any payment request
