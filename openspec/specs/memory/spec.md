# memory Specification

## Purpose

Defines the Memory screen: what the agents remember about one project or about all of them, and how the user reads, changes, adds and deletes it.

## Requirements

### Requirement: The memory of a project and of all projects
The Memory screen SHALL offer each saved project and "Global", which is the memory that all projects share. For a project it SHALL list the files with instructions that Claude and Codex read in its folder and in the folders above it up to the root of the repository, and apart from them the notes that Claude keeps about the repository. For "Global" it SHALL list the instructions in the config folders of the providers that are on. A file that the instructions take in with `@path` SHALL be in the list too, and a file that can be reached in two ways SHALL be there once. The user SHALL be able to search the names and the descriptions.

#### Scenario: Project in a worktree or below the root
- **WHEN** the folder of the project is a worktree or a folder inside a repository
- **THEN** the screen shows the notes that Claude keeps for the whole repository

#### Scenario: Instructions that take in other files
- **WHEN** the global `CLAUDE.md` has the line `@memories/style.md`
- **THEN** `style.md` is in the list of "Global"

#### Scenario: Link
- **WHEN** `CLAUDE.md` is a link to `AGENTS.md`
- **THEN** the list has one row for both, and saving it changes `AGENTS.md` and keeps the link

### Requirement: Memory is changed where it is listed
Pressing a row SHALL open its text in the editor of files, one file at a time, and the app SHALL ask about unsaved edits before another one takes its place. When an agent changed the file meanwhile, the app SHALL NOT overwrite that change. The app SHALL NOT read or change files that are not in the list.

#### Scenario: Agent writes at the same time
- **WHEN** Claude changes a note while the user edits it, and the user saves
- **THEN** the app says that the file changed on disk, and the edits stay in the editor

### Requirement: A new memory is found by Claude
The user SHALL be able to add a memory with a title and a text. For a project it SHALL become a note of Claude with its line in `MEMORY.md`. For "Global" it SHALL become a file in the config folder of Claude that `CLAUDE.md` takes in. It SHALL NOT replace a file that is there.

#### Scenario: Title that exists
- **WHEN** the user adds two memories with the same title
- **THEN** there are two files, and Claude finds both

### Requirement: Deleted memory can come back
Deleting SHALL ask first, SHALL move the file to the Trash, and SHALL take away the lines of the other files in the list that are there only for it.

#### Scenario: Delete a note
- **WHEN** the user deletes a note of Claude and confirms
- **THEN** the file is in the Trash, and `MEMORY.md` no longer has its line
