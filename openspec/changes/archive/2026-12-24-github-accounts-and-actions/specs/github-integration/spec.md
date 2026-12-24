# Spec Delta

## ADDED Requirements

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
- **THEN** it is in the list of all issues, and the user can open its details, check it with AI and open it on GitHub

#### Scenario: One repository fails
- **WHEN** the issues of one repository cannot be read
- **THEN** that repository says why, and the issues of the others are listed
