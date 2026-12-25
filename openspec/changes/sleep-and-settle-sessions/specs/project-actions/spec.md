## MODIFIED Requirements

### Requirement: Actions prepare a new worktree
When the app creates a worktree, for the user, for an agent or for a worker, it SHALL run every action of the project that is set to run automatically, each in its own terminal of that worktree. A session that starts in an existing worktree or in the project folder SHALL NOT run them. They MUST NOT delay the first message of a session that the user or an agent starts.

#### Scenario: New worktree
- **WHEN** a project has two actions that run automatically, and the user starts a session on a new branch
- **THEN** both run in the new worktree at the same time, each in its own terminal
- **AND** the agent works on the message without waiting for them

#### Scenario: Existing branch
- **WHEN** the user starts a session on a branch that exists and has no worktree
- **THEN** the actions run in the worktree that the app creates for it

#### Scenario: Existing worktree
- **WHEN** the user starts a session in a worktree that exists
- **THEN** no action runs

#### Scenario: Last session closed during the setup
- **WHEN** an automatic action is still running and the user settles the last session of the worktree
- **THEN** the app names its terminal among those that end, and ends it when the user confirms, also when the worktree is deleted

### Requirement: Workers wait for the setup
A worker SHALL get its task only after every automatic action of its worktree has ended successfully. When one fails, cannot start or is closed before its end, the worker SHALL fail, and its coordinator SHALL learn which action was the reason.

#### Scenario: Setup succeeds
- **WHEN** an agent starts a worker in a project with automatic actions
- **THEN** the worker gets its task after all of them have ended

#### Scenario: Setup fails
- **WHEN** "Worktree setup" fails in the worktree of a worker
- **THEN** the worker is reported as failed, and the reason names "Worktree setup"

#### Scenario: No automatic actions
- **WHEN** the project has no action that runs automatically
- **THEN** the worker gets its task as soon as its agent has started

#### Scenario: User closes the worker during the setup
- **WHEN** the user settles the session of a worker while an automatic action is running
- **THEN** the worker does not get its task
