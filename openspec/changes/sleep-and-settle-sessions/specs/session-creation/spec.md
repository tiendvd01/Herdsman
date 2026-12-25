## MODIFIED Requirements

### Requirement: "/clear" starts over in the same folder
"/clear" SHALL start a new session with the same provider in the same folder, show it, and settle the session in which it was sent. When the new session cannot start, the old one SHALL stay in the list.

#### Scenario: Start over in a worktree
- **WHEN** the user sends "/clear" in a session of a worktree
- **THEN** an empty session in the same worktree is on view
- **AND** the old session is in the Settled group and no longer in the list

#### Scenario: New session cannot start
- **WHEN** the user sends "/clear" and the new session cannot start
- **THEN** the old session stays on view with its agent running, and the app shows the reason
