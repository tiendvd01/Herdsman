# Spec Delta

## MODIFIED Requirements

### Requirement: Closing the last session of a worktree offers to delete the worktree
When the user closes the only listed session of a worktree, the app SHALL offer to delete that worktree. The choice SHALL be to keep it, unless the settings of the project preselect deleting it. Before it deletes a worktree, it SHALL list the files with uncommitted changes that would be lost. The branch SHALL stay.

#### Scenario: Worktree kept
- **WHEN** the user closes the only session of a worktree without choosing to delete the worktree
- **THEN** the worktree and its files stay on disk

#### Scenario: Uncommitted changes
- **WHEN** the user chooses to delete a worktree with two changed files
- **THEN** the app names both files before the user confirms
- **AND** the branch still exists after the worktree is deleted

#### Scenario: Another session uses the worktree
- **WHEN** another session in the list works in the same worktree
- **THEN** closing one of them does not offer to delete it

#### Scenario: Project folder
- **WHEN** the user closes a session that works in the project folder
- **THEN** the app does not offer to delete anything

#### Scenario: Deleting fails
- **WHEN** Git cannot delete the worktree
- **THEN** the session is closed, the worktree stays, and the app shows the reason

#### Scenario: Deleting is preselected
- **WHEN** the settings of the project preselect deleting and the user closes the only session of a worktree
- **THEN** the dialog has the choice to delete the worktree turned on, and the user can turn it off
