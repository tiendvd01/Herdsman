# github-integration Specification

## Purpose

Defines how the user finds and handles GitHub pull requests and issues in the app, triages the notifications about them, and starts agent work on them in the right project.

## Requirements

### Requirement: Add to chat adds only the link
The details of a pull request or an issue, and each row of the Issues screen, SHALL offer "Add to chat". It SHALL let the user search for and pick any saved project, also a closed one, then search for and pick one of its sessions or a new session. The projects of the item's repository SHALL come first, and then the open ones before the closed ones; the first project is chosen until the user picks another one. Adding to a closed project SHALL open it again. It SHALL add only the link of the item to the end of the message box of the picked chat and show that chat. It SHALL NOT start a session or send anything.

#### Scenario: Session
- **WHEN** the user adds pull request acme/api #4 to the session "Fix the save"
- **THEN** the message box of that session ends with https://github.com/acme/api/pull/4, and that session is shown

#### Scenario: New session
- **WHEN** the user adds pull request acme/api #4 to a new session of a project
- **THEN** a new session chat of that project is shown with only the link in its message box, and no session starts before the user sends the message

#### Scenario: Projects of the repository first
- **WHEN** two projects are open and only the second one has the repository of the item
- **THEN** the second project is listed first and is chosen

#### Scenario: Closed project of the repository
- **WHEN** the only project with the repository of the item is closed
- **THEN** it is chosen and marked as closed, and adding the link opens it again and shows the picked chat

#### Scenario: Search for a project
- **WHEN** the user types in the search of the project select
- **THEN** the open and closed projects whose name or path contains that text, whatever the case, are listed, and Enter picks the first one

#### Scenario: New session by default
- **WHEN** the user opens "Add to chat" on an item whose repository is that of a saved project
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

#### Scenario: No project
- **WHEN** no project is saved
- **THEN** "Add to chat" says to add one, and nothing is added

### Requirement: The Inbox of pull requests follows GitHub
The Inbox of the Pull Requests screen SHALL list each pull request that GitHub notified the user about in the last 30 days once, with what somebody else did last: requested a review, approved, requested changes, mentioned the user, commented or assigned them. The app SHALL NOT keep events of its own, and SHALL NOT report failed checks or a base branch that moved on. Reading a pull request SHALL mark its notification as read on GitHub. A pull request that is marked as unread SHALL be so in the app only, because GitHub has no such action.

#### Scenario: Several events
- **WHEN** a reviewer comments on pull request me/app #4 and then requests changes
- **THEN** the Inbox has one row for it, which says "Changes requested", who did it and when

#### Scenario: Own activity
- **WHEN** the user is the only one who did something on a pull request
- **THEN** it is not in the Inbox

#### Scenario: Read everywhere
- **WHEN** the user opens an unread pull request from any list
- **THEN** it is read in every list and on GitHub

#### Scenario: Click on a notification
- **WHEN** macOS shows a notification about a pull request and the user clicks it
- **THEN** the pull request opens in the Inbox

### Requirement: A pull request opens at the news
From the Inbox, and from every list while it is unread, a pull request SHALL open its Timeline at the first thing that somebody else did since the user last read it, and SHALL mark what is new. The Timeline SHALL show reviews, review threads, comments and events in the order of time. When the news is not in the Timeline, such as an assignment, the pull request SHALL open its Summary.

#### Scenario: New review
- **WHEN** the user opens a pull request from the Inbox that got a review and a comment since the last read
- **THEN** its Timeline shows both marked as new, scrolled to the first of them

#### Scenario: Read pull request
- **WHEN** the user opens a pull request without news from "Authored by Me"
- **THEN** its Summary shows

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

### Requirement: A branch without a reachable pull request branch offers no push
When a branch follows only the copy that the repository has of a pull request, the app SHALL offer no push for it, because a push would not update the pull request.

#### Scenario: Fork cannot be reached
- **WHEN** the checked out branch follows the copy of pull request 12, whose fork was deleted
- **THEN** the app offers no push
