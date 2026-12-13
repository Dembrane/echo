Feature: Record an introduction in Go-To-Market

  Scenario: Two organisations have the same name
    Given two organisations called North Library have different owners
    When Jules chooses the same organisation at both ends
    Then the relationship cannot be saved
    When Jules changes the target to the other North Library
    Then the direction and both owners are visible
    When Jules records the introduction as reported
    Then the saved relationship uses the two selected records in order

  Scenario: A reviewer cancels a deletion
    Given a relationship connects Eindhoven to Tilburg
    When Jules asks to delete the relationship
    Then the review names both organisations and the relationship
    When Jules cancels
    Then the relationship remains and no deletion is requested

  Scenario: Looking up a partner does not silently file unattributed spend
    Given Jules is logging acquisition spend
    When Jules types a partner name without choosing a result
    Then saving spend is unavailable
    When Jules clears the optional partner
    Then saving unattributed spend is available

  Scenario: A reader only has permission to see daily signals
    Given Jules can only see network activity
    When Jules opens the new organisation on the map
    Then the dashboard requests just the network and that organisation's counts
    And it offers no relationship editor
