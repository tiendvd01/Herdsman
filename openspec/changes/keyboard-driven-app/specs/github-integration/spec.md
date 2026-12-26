# Spec Delta

## ADDED Requirements

### Requirement: Arrow keys move through pull requests and issues
On the screens Pull Requests and Issues, the down and up arrows, and j and k, SHALL move the focus from row to row, over the names of the repositories too, and Home and End SHALL move it to the first and the last row. Without a focus on the screen, the down arrow and j SHALL go to the first row. In a text field, a menu and the details, these keys SHALL keep their meaning.

#### Scenario: Open a pull request without the mouse
- **WHEN** the user opens Pull Requests from the command palette, presses the down arrow twice and then Enter
- **THEN** the details of the first pull request are open
- **AND** its row has the focus again after Esc

#### Scenario: Reading the details
- **WHEN** the details have the focus and the user presses the down arrow
- **THEN** the details scroll, and the list stays as it is

#### Scenario: Search
- **WHEN** the user types "jk" in the search field of the screen
- **THEN** the field has these letters
