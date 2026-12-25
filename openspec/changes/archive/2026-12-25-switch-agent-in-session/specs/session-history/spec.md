# Spec Delta

## ADDED Requirements

### Requirement: A session that used several agents is one entry
History and the command palette SHALL list a session that has switched agents once, with the agent that it had last. The conversations that Claude Code and Codex stored for it SHALL lead to this session and SHALL NOT be listed apart from it.

#### Scenario: Session went from Claude to Codex
- **WHEN** a session was started with Claude and continued with Codex
- **THEN** History lists it once, as a Codex session, and has no second entry for the part with Claude

#### Scenario: Search finds the earlier part
- **WHEN** a search finds text in the conversation that Claude Code stored for that session
- **THEN** opening the result shows the session with its whole conversation

#### Scenario: Folder is gone
- **WHEN** the worktree of such a session is gone and the session continues in the project folder
- **THEN** the user can still switch back to the earlier agent, which knows its part of the conversation
