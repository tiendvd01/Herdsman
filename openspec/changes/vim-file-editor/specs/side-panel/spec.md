# Spec Delta

## MODIFIED Requirements

### Requirement: The panel can lie over the session
The user SHALL be able to maximize the panel over the session. Its button and Esc SHALL restore it, and so SHALL another session that comes on view. While the focus is in the message box, in a terminal or in a file with Vim keys, Esc SHALL keep the meaning that it has there, and what Esc can close inside the panel SHALL close first. In a window without room for both, what the user opens in the panel SHALL lie over the session.

#### Scenario: Smallest window
- **WHEN** the window is 960×600, Vim keys are off and the user opens a file from the conversation
- **THEN** the file lies over the session, and the button that closes its tab is in view
- **AND** Esc shows the conversation again, where it was

#### Scenario: Search inside a file
- **WHEN** the panel is maximized, the search field of the file is open and the user presses Esc in it
- **THEN** the search field closes and the panel stays maximized

#### Scenario: Vim keys
- **WHEN** the panel is maximized and the user presses Esc twice in insert mode of a file with Vim keys
- **THEN** the file is in normal mode and the panel stays maximized
