# Spec Delta

## Purpose

Defines the card "Thread details" in the centre: what it shows of the session on view and of the folder in which it works, where it lies, how the user opens and closes it, and what it takes the place of.

## ADDED Requirements

### Requirement: The centre has a card with the details of the session
The centre of a project SHALL have a card "Thread details" at its top right, below the title line, with the details of the session on view. For the new session chat it SHALL show those of the project folder. A part that has nothing to show SHALL be left out. A card that is higher than the centre SHALL scroll by itself.

#### Scenario: Another session selected
- **WHEN** the card is on view and the user selects a session of another worktree
- **THEN** the card shows the branch, the changes, the plan and the agents of that session

#### Scenario: New session chat
- **WHEN** the new session chat is on view
- **THEN** the card has the actions, the Git state and the terminals of the project folder, and the limits of the chosen account
- **AND** it has neither a plan nor agents

#### Scenario: Folder without Git
- **WHEN** the folder of the session is not in a Git repository
- **THEN** the card has no part for Git

#### Scenario: Low window
- **WHEN** the card has more to show than fits into the height of the centre
- **THEN** the user can scroll inside the card, and the message box stays where it is

### Requirement: A button and a shortcut show and hide the details
A button in the title bar, above the right end of the centre, the shortcut "Toggle Thread Details" and the command palette SHALL show and hide the card. The button SHALL tell whether the card is on view, also to assistive technology. It SHALL be there only while the centre of a project is on view. The default of the shortcut SHALL be Cmd/Ctrl+Shift+I.

#### Scenario: Hide the card
- **WHEN** the card lies beside the session and the user presses Cmd/Ctrl+Shift+I
- **THEN** the card is gone, and the conversation has its full width again

#### Scenario: Focus inside the card
- **WHEN** the focus is on an action in the card and the user hides the card with the shortcut
- **THEN** the message box has the focus

#### Scenario: Side panel opens
- **WHEN** the side panel is closed and the user opens it
- **THEN** the button is above the right end of the centre again, and no project tab lies under it

#### Scenario: Side panel over the session
- **WHEN** the user maximizes the side panel over the session
- **THEN** the title bar has no button for the details until the session is on view again

### Requirement: The choice for the details is kept
Whether the card shows beside the session SHALL be one choice for all sessions and projects, and SHALL be kept when the app restarts. Until the user makes this choice, the card SHALL show.

#### Scenario: Restart
- **WHEN** the user hides the card, selects another project and restarts the app
- **THEN** the card is still hidden in both projects

### Requirement: With enough room the details lie beside the conversation
While the conversation has a width of at least 640 px left beside it, the card SHALL lie beside the conversation. The conversation and the message box SHALL get narrower, and the card SHALL NOT cover them. The scroll bar of the conversation SHALL lie at the right edge of the centre, beyond the card, and the free room around the card SHALL scroll the conversation. What the user reads SHALL stay on view when the card appears or goes.

#### Scenario: Own message
- **WHEN** the card lies beside a conversation whose last message is from the user
- **THEN** the whole message can be read to the left of the card

#### Scenario: Reading further up
- **WHEN** the user reads the middle of a long conversation and shows or hides the card
- **THEN** the same line is still at the top of the conversation

#### Scenario: Side panel gets wider
- **WHEN** the user drags the side panel so wide that the conversation would have less than 640 px beside the card
- **THEN** the card goes, and it is back when there is room again

### Requirement: Without room the details open over the conversation
Without this room the card SHALL be closed until the user opens it, and SHALL then lie over the conversation and take the focus. Esc, a press outside the card, its button and another session that comes on view SHALL close it, and Esc SHALL give the focus back to where it was. This SHALL NOT change the choice for the card beside the session.

#### Scenario: Look something up
- **WHEN** a wide side panel leaves no room, and the user presses the button and then Esc
- **THEN** the card lies over the conversation and is closed again, and the conversation did not move

#### Scenario: Choose something in the card
- **WHEN** the card lies over the conversation and the user chooses a terminal in it
- **THEN** the side panel shows the terminal, and the card is closed

### Requirement: Beside the session the details take the place of what they show
While the card lies beside the session, the action button of the title line, and the worktree setup and the waiting side chats above the message box SHALL be in the card only. In every other case they SHALL be in their own places. The active workers SHALL be listed in the card only, also while it is hidden, and never above the message box. While the card does not lie beside the session, the app SHALL say above the message box that a worker is stuck, because it ended its turn without a report or lost its connection, unless that worker is on view in the side panel. Choosing this SHALL show the worker in the side panel. Requests that wait for an answer SHALL always stay above the message box.

#### Scenario: Workers and a request
- **WHEN** the card lies beside a session with two active workers, one of which asks to run a command
- **THEN** the card lists both workers, and no list of workers is above the message box
- **AND** the request is above the message box, where the user can answer it

#### Scenario: Details hidden
- **WHEN** the user hides the card in that session
- **THEN** no list of workers is above the message box, and the title line has the action button
- **AND** the request of the worker is still above the message box

#### Scenario: Details over the conversation
- **WHEN** the card is open over the conversation of a session with an active worker
- **THEN** the worker is in the card and not above the message box

#### Scenario: Stuck worker while the details are hidden
- **WHEN** the card is hidden and a worker ends its turn without reporting an outcome
- **THEN** a button above the message box says that a worker stopped without a report, and choosing it shows the worker in the side panel

### Requirement: The details run the actions of the project
The card SHALL list the actions of the project in a place that does not depend on what the agent does. Choosing one SHALL run it in the folder on view, or show its terminal while it runs there. An action that runs or has failed SHALL say so, and choosing this state SHALL show its terminal. The user SHALL be able to edit each action and to add one.

#### Scenario: Run
- **WHEN** the user chooses "Dev server" in the card
- **THEN** its command starts in the folder of the session, and the side panel shows its terminal
- **AND** the card says that "Dev server" is running

#### Scenario: Running already
- **WHEN** "Dev server" runs in the folder and the user chooses it in the card
- **THEN** the side panel shows its terminal, and the command does not start a second time

#### Scenario: Failed
- **WHEN** "Tests" has failed and the user chooses the word "Failed" beside it
- **THEN** the side panel shows the terminal with the output
- **AND** choosing the name "Tests" runs it again

#### Scenario: Worktree setup
- **WHEN** "Worktree setup" prepares the worktree of a new session and fails
- **THEN** the card says that it runs, and then that it has failed

#### Scenario: No actions
- **WHEN** the project has no actions
- **THEN** the card offers to add one

#### Scenario: Folder is missing
- **WHEN** the folder of the session no longer exists
- **THEN** the actions cannot be run, and the user can still edit them

### Requirement: The details open the folder in Zed
The card SHALL offer to open the folder on view in Zed, with the shortcut for it. While the folder is missing, it SHALL NOT.

#### Scenario: Worktree of a session
- **WHEN** a session of a worktree is on view and the user chooses "Open in Zed"
- **THEN** Zed opens the folder of that worktree

### Requirement: The details show the Git state of the folder
For a folder in a Git repository the card SHALL show the branch, its pull request with its state and the result of its checks, how many files and lines are not committed, and how many commits its remote does not have. It SHALL show a change of files within 10 seconds. Choosing the changes SHALL show them in the Diff tab, and choosing the pull request SHALL show it as a link to it in the conversation does. For the project folder the card SHALL let the user switch the branch.

#### Scenario: Agent changes files
- **WHEN** an agent changes two files of the folder
- **THEN** the card says within 10 seconds that two files are not committed, with the lines that were added and deleted

#### Scenario: Everything committed
- **WHEN** nothing is uncommitted
- **THEN** the card says so

#### Scenario: Checks fail
- **WHEN** the checks of the pull request of the branch have failed
- **THEN** the card shows the number and the title of the pull request, and says that its checks failed

#### Scenario: Several pull requests
- **WHEN** the branch has a merged and an open pull request
- **THEN** the card shows the open one

#### Scenario: Another branch in the project folder
- **WHEN** a session of the project folder is on view and the user picks another branch in the card
- **THEN** the project folder has that branch, and the card shows it

#### Scenario: Branch of a worktree
- **WHEN** a session of a worktree is on view
- **THEN** the card shows its branch without offering another one

#### Scenario: No branch
- **WHEN** the folder is at a commit without a branch
- **THEN** the card says "Detached HEAD" and shows no pull request

### Requirement: The details offer to push the branch
When the branch of a worktree has commits that its remote does not have, or is not on the remote yet, the card SHALL offer to push or to publish it in the cases in which the Diff tab does. When this fails, the card SHALL show the reason.

#### Scenario: Two commits
- **WHEN** the branch has two commits that its remote does not have
- **THEN** the card says "2 commits to push" and offers "Push", and both are gone after it

#### Scenario: Remote went on
- **WHEN** the branch is two commits ahead of its remote and three behind
- **THEN** the card says both and offers no push

#### Scenario: Project folder
- **WHEN** the session works in the project folder, whose branch has a commit to push
- **THEN** the card says so without offering to push it

#### Scenario: Push refused
- **WHEN** the remote refuses the push
- **THEN** the card shows the reason, and the commits are still to be pushed

### Requirement: The details show the plan of the agent
The card SHALL show the steps of the list that the agent wrote last, how many are done and which one is in progress. A long list SHALL scroll by itself, with the step in progress on view. A list whose steps are all done SHALL go with the next message of the user, and every list SHALL go when the agent ends a later turn without it.

#### Scenario: Step done
- **WHEN** the agent finishes the third of five steps and begins the fourth
- **THEN** the card shows 3 / 5 and marks the fourth step as in progress

#### Scenario: Long list
- **WHEN** the list has 20 steps and the twelfth is in progress
- **THEN** the twelfth step is on view, and the parts below the plan keep their place

#### Scenario: Next task
- **WHEN** all steps are done and the user sends another message
- **THEN** the card has no plan until the agent writes a new one

#### Scenario: Plan left behind
- **WHEN** the agent ended a turn with two open steps, and ends the next turn without touching the list
- **THEN** the card has no plan

### Requirement: The details list the agents of the session
The card SHALL list the active workers with all that the session shows of them and the ways to message, open and stop them. It SHALL also list the workers that have ended and still have their thread, the subagents that run or are of the last turn, and the side chats, each with its state. Workers, subagents and side chats SHALL each stand under the name of their kind, and a kind without entries SHALL NOT be named. What waits for the user SHALL say so, in text as well as in color. All three kinds SHALL tell the same state with the same words and the same robot. The user SHALL be able to stop a subagent that runs from its entry, after a question.

#### Scenario: Stop a subagent
- **WHEN** the user stops a running subagent in the card and confirms the question
- **THEN** the subagent is asked to stop, and the agent of the session and its other subagents go on

#### Scenario: Active worker
- **WHEN** a worker runs
- **THEN** the card shows its title, agent, model, state, elapsed time and latest note without a click

#### Scenario: Subagent ends
- **WHEN** a subagent of the turn on view ends
- **THEN** the card says that it is done, until the user sends the next message

#### Scenario: Side chat waits
- **WHEN** the side panel is closed and a side chat asks for an approval
- **THEN** its entry in the card says that it waits for the user

### Requirement: Choosing an agent in the details shows it
Choosing a worker, a subagent or a side chat in the card SHALL show it in the side panel, and a worker SHALL also offer to show it in place of the session. The card SHALL stay where it is beside the conversation.

#### Scenario: Subagent
- **WHEN** the card lies beside the session and the user chooses a subagent in it
- **THEN** the side panel shows its work in a tab, where the user can stop it

### Requirement: The context menu of a worker holds what the user can do with it
The entry of a worker in the card SHALL have a context menu, also from the keyboard. It SHALL offer to show the worker beside the session, as a thread and with its changes. For an active worker it SHALL also offer to send a follow-up and to stop it, and for one that has ended to delete it.

#### Scenario: Send a follow-up
- **WHEN** the user chooses to send a follow-up in the menu of an active worker
- **THEN** the field for it opens in the entry and has the focus

### Requirement: The user can delete a worker that has ended
Deleting a worker SHALL delete its thread, its worktree and the branch that was made for it, and SHALL take it out of the card. The app SHALL ask first. The question SHALL name the files with uncommitted changes, and the commits of the branch that are on no other branch, remote branch or tag, in no merged pull request, and not picked into the branch of the coordinator. It SHALL say so when nothing is lost. The app MUST NOT delete a branch that has changed since the question, or a remote branch. The conversation of the coordinator SHALL still tell the result of the worker.

#### Scenario: Work that is nowhere else
- **WHEN** the user deletes a worker with two changed files and three commits that were not merged
- **THEN** the question names the two files and the three commits
- **AND** nothing is deleted when the user cancels

#### Scenario: Squash merge
- **WHEN** the pull request of the branch was merged with a squash and the user deletes the worker
- **THEN** the question says that nothing is lost and names the pull request

#### Scenario: Another thread works in the worktree
- **WHEN** another listed thread works in the worktree of the worker
- **THEN** nothing is deleted, and the app says why

#### Scenario: Only the thread
- **WHEN** the user opens the worker as a thread and deletes the thread
- **THEN** its branch stays

### Requirement: The details list the other terminals of the folder
The card SHALL list the terminals of the folder that belong to none of the listed actions, by their names. Choosing one SHALL show it in the side panel.

#### Scenario: Terminal
- **WHEN** a terminal runs in the folder and the user chooses it in the card
- **THEN** the side panel shows this terminal, and it has the focus

#### Scenario: Action was deleted
- **WHEN** "Dev server" runs and the user deletes this action
- **THEN** its terminal is among the other terminals of the card

### Requirement: The details show the limits of the account
The card SHALL show how much of the 5-hour and of the weekly window the account of the session has used, and when each one resets. It SHALL name the account. When the app may not read the usage of this account or has no data, the card SHALL leave this out.

#### Scenario: Second account
- **WHEN** the session runs with the Claude account "Personal"
- **THEN** the card names "Personal" and shows its limits, not those of "Claude"

#### Scenario: New session chat
- **WHEN** the user picks a model of Codex in the new session chat
- **THEN** the card shows the limits of Codex

#### Scenario: Usage is not read
- **WHEN** the user has turned off the usage of the account
- **THEN** the card shows no limits
