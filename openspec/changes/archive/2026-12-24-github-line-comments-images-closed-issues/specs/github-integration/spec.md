# Spec Delta

## ADDED Requirements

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
