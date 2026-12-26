# Spec Delta

## ADDED Requirements

### Requirement: Arrow keys move through the list
While a row of the list has the focus, the down and up arrows, and j and k, SHALL move it to the next and the previous row, and Home and End to the first and the last one. The button "New thread" above the list and the headers of the groups Working and Settled SHALL be among the rows. Moving SHALL NOT change what is on view, and Enter SHALL show the session or open the group.

#### Scenario: Third session
- **WHEN** the row of the first session has the focus and the user presses the down arrow twice and then Enter
- **THEN** the third session is on view

#### Scenario: Settled session
- **WHEN** the last session has the focus and the user presses the down arrow, Enter and the down arrow
- **THEN** the Settled group is open, and its first session has the focus
