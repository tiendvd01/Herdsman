# Spec Delta

## MODIFIED Requirements

### Requirement: A side chat that waits is noticed
While a side chat waits for the user, the row of its session SHALL be marked as waiting, and so SHALL the tab of its project. When the side chat is not on view, a button above the message box of the session SHALL say that it waits and SHALL show it. While the details lie beside the session, the entry of the side chat there SHALL do this instead of the button. Notifications of a side chat SHALL lead to it.

#### Scenario: Panel closed
- **WHEN** the side panel and the details are closed and a side chat asks for approval of a command
- **THEN** a button above the message box says so, and choosing it shows the request

#### Scenario: Details beside the session
- **WHEN** the side panel is closed, the details lie beside the session and a side chat asks for approval of a command
- **THEN** its entry in the details says that it waits, and choosing it shows the request
- **AND** there is no button for it above the message box
