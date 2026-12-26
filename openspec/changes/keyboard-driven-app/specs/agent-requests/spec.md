# Spec Delta

## ADDED Requirements

### Requirement: Allow and Deny have keys
The shortcuts "Allow Request" and "Deny Request" SHALL answer the request on top of the session on view, and SHALL be shown on its buttons and on no other. With a side chat beside the session, they SHALL answer in the conversation that has the focus, or else in the session. Their defaults SHALL be Cmd+Y and Cmd/Ctrl+Option+Z. They SHALL NOT answer a request that came on top less than half a second ago, a question, or anything while a dialog is open or the session is not on view.

#### Scenario: Allow from the message box
- **WHEN** an agent asks to run a command, the focus is in the message box and the user presses Cmd+Y
- **THEN** the agent may run the command, and the text in the message box stays as it is

#### Scenario: Two requests
- **WHEN** two requests wait and the user denies the first one with the keys
- **THEN** the second one shows the keys and still waits

#### Scenario: Request arrives under the press
- **WHEN** a request comes on top and the user presses Cmd+Y at the same moment
- **THEN** the request still waits, until the user presses the keys again

#### Scenario: Plan
- **WHEN** Claude proposes a plan and the user presses Cmd+Y
- **THEN** the plan is approved

#### Scenario: Another session waits
- **WHEN** only a session that is not on view waits for an approval and the user presses Cmd+Y
- **THEN** nothing is allowed
