# github-integration Specification

## Purpose

Defines how the user finds and handles GitHub pull requests and issues in the app, triages the notifications about them, and starts agent work on them in the right project.

## Requirements

### Requirement: Add to chat adds only the link
The details of a pull request or an issue, and each row of the Issues screen, SHALL offer "Add to chat". It SHALL let the user pick an open project, the projects of the item's repository first, then search for and pick one of its sessions or a new session. It SHALL add only the link of the item to the end of the message box of the picked chat and show that chat. It SHALL NOT start a session or send anything.

#### Scenario: Session
- **WHEN** the user adds pull request acme/api #4 to the session "Fix the save"
- **THEN** the message box of that session ends with https://github.com/acme/api/pull/4, and that session is shown

#### Scenario: New session
- **WHEN** the user adds pull request acme/api #4 to a new session of a project
- **THEN** a new session chat of that project is shown with only the link in its message box, and no session starts before the user sends the message

#### Scenario: Projects of the repository first
- **WHEN** two projects are open and only the second one has the repository of the item
- **THEN** the second project is listed first and is chosen

#### Scenario: New session by default
- **WHEN** the user opens "Add to chat" on an item whose repository is that of an open project
- **THEN** a new session of that project is the chosen chat until the user picks another one

#### Scenario: Another project
- **WHEN** the user picks another project
- **THEN** only the sessions of that project are offered, and a new session of it is the chosen chat

#### Scenario: Search
- **WHEN** the user types "save" in the search of the chat select
- **THEN** only the sessions of the chosen project whose title or place contains "save", whatever the case, are listed, and Enter picks the first one

#### Scenario: Mention in a comment
- **WHEN** the user adds a notification about a comment that mentions them in issue acme/api #42
- **THEN** only the link of that comment is added, or that of the issue when the comment cannot be read

#### Scenario: Assignment
- **WHEN** the user adds a notification about their assignment to issue acme/api #42
- **THEN** only https://github.com/acme/api/issues/42 is added

#### Scenario: No open project
- **WHEN** no project is open
- **THEN** "Add to chat" says to open one, and nothing is added

### Requirement: Deleting notifications asks first
The system SHALL ask for confirmation before it deletes pull request notifications. The confirmation SHALL say that deleted notifications do not come back and that new activity still appears.

#### Scenario: Delete confirmed
- **WHEN** the user deletes a notification and confirms
- **THEN** the notification leaves the inbox

#### Scenario: Delete cancelled
- **WHEN** the user deletes a notification and cancels
- **THEN** the notification stays in the inbox

### Requirement: A title that opens GitHub says so
A notification title that opens GitHub in the browser SHALL show that it opens an external page.

#### Scenario: Inbox title
- **WHEN** the user looks at a notification in the inbox
- **THEN** its title carries an external link icon

### Requirement: Rebase asks where to run
"Rebase", which an open pull request behind its base branch offers, SHALL always start a new session. Its dialog SHALL let the user choose the project folder, one of the project's worktrees or, for a pull request of the project's repository, a new worktree unless its branch is already in one of these places. It SHALL preselect the place that has the pull request's branch, otherwise the new worktree. The request SHALL wait unsent in the message box of the new session.

#### Scenario: Pull request with a worktree
- **WHEN** the user rebases a pull request whose branch feature/login is checked out in a worktree of the project
- **THEN** that worktree is preselected, and the new session works there

#### Scenario: Pull request without a worktree
- **WHEN** the user rebases a pull request whose branch has no worktree
- **THEN** a new worktree is preselected, and the new session works in a worktree with the latest commit of the pull request

#### Scenario: Branch in the project folder
- **WHEN** the branch of the pull request is checked out in the project folder
- **THEN** the project folder is preselected

#### Scenario: Project of another repository
- **WHEN** the user chooses a project of another repository in the dialog
- **THEN** a new worktree of the pull request is not offered

#### Scenario: Pull request from a fork
- **WHEN** a pull request from a fork has a branch with the same name as a worktree of the project
- **THEN** that worktree is not preselected, but one with the local branch of this pull request is

#### Scenario: Request not sent
- **WHEN** the new session is on view
- **THEN** its message box holds the request, and the agent does not start on it before the user sends it

### Requirement: Details say which account acts
The details of a pull request or an issue SHALL name the account that its actions use, and SHALL offer only the actions that GitHub lets this account take on the item.

#### Scenario: Account shown
- **WHEN** the user opens a pull request of me/app, which uses the account me
- **THEN** its details say that the user acts as me

#### Scenario: Read access only
- **WHEN** the account can only read the repository
- **THEN** the details offer no merge and no change of labels, and still offer a comment

### Requirement: A merge asks first
The user SHALL be able to merge an open pull request that is not a draft. The confirmation SHALL name the pull request, its base branch and the account, SHALL offer the merge methods that the repository allows, and SHALL warn when checks failed or still run and when a review is missing or requests changes. Only the commit that the user saw SHALL be merged.

#### Scenario: Merge confirmed
- **WHEN** the user chooses "Merge", picks squash and confirms
- **THEN** the pull request is squashed into its base branch, and its details show it as merged

#### Scenario: Merge refused
- **WHEN** GitHub refuses the merge because a review is missing
- **THEN** the confirmation stays open with the reason that GitHub gave

#### Scenario: Conflicts
- **WHEN** the pull request conflicts with its base branch
- **THEN** it cannot be merged from the details, and they say why

#### Scenario: New commit since
- **WHEN** a commit was pushed after the details were last read, and the user confirms the merge
- **THEN** nothing is merged, and the reason is shown

### Requirement: Pull requests of others can be reviewed
The user SHALL be able to approve an open pull request of somebody else, and to request changes with a text that says what to change. The own pull request SHALL offer no review.

#### Scenario: Approved
- **WHEN** the user approves a pull request
- **THEN** GitHub records an approval of the account that the details name

#### Scenario: Changes requested
- **WHEN** the user requests changes without a text
- **THEN** nothing is sent

### Requirement: Comments are not lost
The user SHALL be able to comment on a pull request and on an issue from the details. An unsent comment SHALL stay with its item while the app runs, also when the details close or sending fails. Posted comments SHALL show in the Timeline.

#### Scenario: Comment posted
- **WHEN** the user writes a comment and posts it
- **THEN** the comment shows in the Timeline, and the field is empty

#### Scenario: Details closed
- **WHEN** the user writes a comment, closes the details and opens the item again
- **THEN** the text is still in the field

#### Scenario: Post failed
- **WHEN** GitHub does not accept the comment
- **THEN** the reason is shown and the text stays in the field

#### Scenario: No answer
- **WHEN** GitHub does not answer in time
- **THEN** the user is told that the comment may have been posted, before trying again

### Requirement: Pull requests and issues can be closed and reopened
The user SHALL be able to close an open pull request or issue and to reopen a closed one from the details, and to mark a draft pull request as ready for review.

#### Scenario: Issue closed
- **WHEN** the user closes an issue
- **THEN** its details show it as closed and offer to reopen it

#### Scenario: Merged pull request
- **WHEN** the pull request is merged
- **THEN** the details offer neither close nor reopen

### Requirement: Labels and people can be changed
The details SHALL show the labels of an item, the reviewers of a pull request with their verdicts, and the assignees of an issue. The user SHALL be able to add and remove labels and assignees, and to request a review.

#### Scenario: Label added
- **WHEN** the user searches the labels of the repository and picks "bug"
- **THEN** the item has the label "bug" on GitHub and in the details

#### Scenario: Reviewer not accepted
- **WHEN** GitHub ignores the request because the person cannot open the repository
- **THEN** the user is told that the reviewer was not added

### Requirement: The Code tab shows the changes of a pull request
The details of a pull request SHALL show its changed files with their added and removed lines. A file without a text diff SHALL say so. When the pull request has more files than are shown, the tab SHALL say how many there are and lead to GitHub.

#### Scenario: Changed file
- **WHEN** the user opens the Code tab of a pull request that changes src/save.ts
- **THEN** src/save.ts is listed with its added and removed lines

#### Scenario: Binary file
- **WHEN** the pull request changes an image
- **THEN** the image is listed and says that it has no text diff

### Requirement: The Issues screen lists open issues
The Issues screen SHALL list the open issues of the repositories of the projects, grouped by repository: all of them, those assigned to the user, and those the user created. It SHALL also list the mentions and assignments that GitHub notified the user about, with their read state. The search SHALL apply to every list.

#### Scenario: Assigned issues
- **WHEN** acme/api, read as work, has an open issue assigned to work, and me/app, read as me, has one assigned to me
- **THEN** "Assigned to Me" lists both

#### Scenario: Issue without a notification
- **WHEN** an open issue neither mentions the user nor is assigned to the user
- **THEN** it is in the list of all issues, and the user can open its details, add it to the chat and open it on GitHub

#### Scenario: One repository fails
- **WHEN** the issues of one repository cannot be read
- **THEN** that repository says why, and the issues of the others are listed

### Requirement: Lines of the changes can be commented on
The user SHALL be able to comment on each added, deleted and unchanged line that the Code tab shows. The comment SHALL be posted at once, on the commit whose changes are on screen. Review threads on a shown line SHALL show below it and SHALL be answerable there. An unsent text SHALL stay while the app runs, also when sending fails.

#### Scenario: Comment on an added line
- **WHEN** the user comments on the added line 12 of src/save.ts
- **THEN** GitHub has a review comment on line 12 of the new src/save.ts, and the thread shows below that line

#### Scenario: Comment on a deleted line
- **WHEN** the user comments on a deleted line
- **THEN** the comment is on that line of the old file

#### Scenario: Reply
- **WHEN** the user answers a thread in the Code tab
- **THEN** the answer is in the same thread on GitHub

#### Scenario: Thread without a shown line
- **WHEN** a thread belongs to a line that the changes no longer have
- **THEN** it is in the Timeline and not in the Code tab

#### Scenario: Line gone before the comment was sent
- **WHEN** the user left a text unsent, and a new commit removes its line from the changes
- **THEN** the Code tab lists the text with the place it was for, and the user can copy or discard it

#### Scenario: Comment refused
- **WHEN** GitHub refuses the comment because the user has a pending review
- **THEN** the reason is shown and the text stays

### Requirement: Images of GitHub show in texts
Descriptions, comments and reviews SHALL show the images that GitHub hosts, also those of private repositories, read as the account of the item. The user SHALL be able to enlarge an image. An image of another host SHALL NOT be loaded and SHALL show as a link, as SHALL an image that cannot be read.

#### Scenario: Pasted screenshot of a private repository
- **WHEN** an issue of a private repository has a screenshot that was pasted on GitHub
- **THEN** its description shows the screenshot in Herdsman

#### Scenario: Image of another host
- **WHEN** a comment has an image of tracker.example
- **THEN** nothing is requested from tracker.example, and the comment has a link to the image

#### Scenario: Image not available
- **WHEN** GitHub does not give the image
- **THEN** a link to it on GitHub shows in its place

### Requirement: The Issues screen lists closed issues
In the lists of all issues, of those assigned to the user and of those the user created, the user SHALL be able to switch between open and closed issues. The closed ones SHALL be the latest of each repository and the latest of the user, and the screen SHALL say that they are not all. The counts of the lists SHALL stay those of open issues.

#### Scenario: Closed issue of the user
- **WHEN** the user picks "Closed" in "Assigned to Me", and an issue assigned to the user was closed longer ago than the latest closed issues of the repository
- **THEN** the issue is listed

#### Scenario: Issue reopened
- **WHEN** the user opens a closed issue from the list and reopens it
- **THEN** its details stay open and show it as open, and it moves to the open issues

#### Scenario: Not planned
- **WHEN** an issue was closed as not planned
- **THEN** its row in the closed list says so

### Requirement: An open pull request can be opened in a worktree
The details of an open pull request SHALL offer "Open in worktree". It SHALL show a new session chat of the project whose place is the pull request, and SHALL create nothing before the user sends the first message. The user SHALL be able to choose another place there.

#### Scenario: Open and send
- **WHEN** the user chooses "Open in worktree" for pull request 12 and sends a message
- **THEN** a session starts in a worktree that has the latest commit of the pull request
- **AND** the actions that prepare new worktrees run in it

#### Scenario: Nothing sent
- **WHEN** the user chooses "Open in worktree" and goes elsewhere without a message
- **THEN** no worktree, branch or remote was created

#### Scenario: Code of someone else
- **WHEN** the chat shows a pull request as its place
- **THEN** it says that the actions that prepare new worktrees will run on the code of the pull request

### Requirement: The worktree of a pull request has its branch
The app SHALL fetch the head of the pull request. A pull request of the same repository SHALL use a local branch with the name of its head branch, and one from a fork a branch `pr-<number>-<head branch>`. The branch SHALL have the head branch as its upstream when that can be fetched, also when it existed before, so that a push from the app updates the pull request. The app MUST NOT offer a push that goes elsewhere. A worktree that has this branch SHALL be used instead of a new one.

#### Scenario: Same repository
- **WHEN** pull request 12 comes from feature/login of the same repository
- **THEN** the session works on the local branch feature/login with the upstream origin/feature/login

#### Scenario: Fork
- **WHEN** pull request 12 comes from the branch patch of a fork
- **THEN** the session works on the local branch pr-12-patch, whose upstream is that branch of the fork

#### Scenario: Fork cannot be fetched
- **WHEN** the fork was deleted or the user has no access to it
- **THEN** the session starts from the head that the base repository has
- **AND** the app says that a push does not update the pull request, and offers none

#### Scenario: Worktree exists
- **WHEN** a worktree of the project has the branch of the pull request
- **THEN** the session works there, and no other worktree is created

#### Scenario: Local branch is behind
- **WHEN** the local branch exists without commits of its own and the pull request has newer ones
- **THEN** the worktree has the latest commit of the pull request

#### Scenario: Pull request was rewritten
- **WHEN** the author force-pushed the pull request, also to take commits back, and the local branch has nothing that the user committed or pushed
- **THEN** the worktree has the latest commit of the pull request, and the app says at which commit it was before

#### Scenario: Ignored file in the way
- **WHEN** the pull request adds a file that is an ignored file of the user in the worktree
- **THEN** the file of the user stays, and the app says that the branch was not updated

#### Scenario: Agent at work
- **WHEN** another session works in the worktree of the pull request, which has newer commits
- **THEN** its files do not change, and the app says that the worktree does not have the latest state

#### Scenario: Local branch has commits of its own
- **WHEN** the local branch and the pull request have both moved on
- **THEN** the local branch keeps its commits, and the app says that it was not updated

#### Scenario: Branch of the project folder
- **WHEN** the branch is checked out in the project folder
- **THEN** no session starts, and the app says why
