Feature: Review the saved campaign before delivery

  Scenario: A reader opens an approved campaign
    Given Jules can only read announcements
    When Jules opens the approved campaign
    Then the content is readable and the title is locked
    And there are no draft, test or delivery actions
    And no preview or organisation lookup is requested

  Scenario: The author edits another language
    Given Jules can edit and deliver campaigns
    When Jules opens the approved campaign
    And edits the English subject and switches to Dutch
    Then sending and testing are blocked until the edits are saved
    And the editor explains that approval will reset

  Scenario: The server declines a save
    Given the server will reject changes to the draft
    When Jules edits the draft and submits it for approval
    Then the edits remain and the previous version is never submitted

  Scenario: A draft author cannot send mail
    Given Jules may write announcements without delivery permission
    When Jules opens the approved campaign
    Then the title can be edited but no delivery controls appear

  Scenario: The schedule has already passed
    Given Jules can edit and deliver campaigns
    When Jules opens the approved campaign
    And enters a past delivery time
    Then the form asks for a future time without an immediate send option

  Scenario: The sender checks a schedule before confirming
    Given Jules can edit and deliver campaigns
    When Jules opens the approved campaign
    And chooses a future time and reviews the schedule
    Then the confirmation names the campaign and the send has not started
    When Jules confirms the schedule
    Then one delivery request contains the chosen time

  Scenario: An urgent service exception needs an audited reason
    Given Jules wrote a service notice and may approve deliveries
    When Jules gives a short explanation
    Then approval is still unavailable
    When Jules explains the urgency in twenty characters
    Then the service exception is available

  Scenario: A paused campaign is resumed deliberately
    Given a delivery operator opens a paused campaign
    When Jules reviews the remaining delivery
    And goes back without confirming
    Then the campaign remains paused
