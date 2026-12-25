## MODIFIED Requirements

### Requirement: The branch and the conversations stay, and the user is told
Deleting a worktree SHALL keep its branch and its sessions, listed or settled, and SHALL end their idle agents. The app SHALL say which worktree it deleted and why.

#### Scenario: Listed session
- **WHEN** the app deletes the worktree of a session in the list
- **THEN** the session stays in the list and can be read and continued
- **AND** a message names the branch and the reason, as a notification of the system when the app does not have the focus

#### Scenario: Settled session
- **WHEN** the app deletes the worktree of a settled session
- **THEN** the session stays in the Settled group and can be read and continued
