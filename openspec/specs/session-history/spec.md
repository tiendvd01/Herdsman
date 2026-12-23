# session-history Specification

## Purpose

Defines which time the History list shows for each stored session and how it orders sessions by that time.

## Requirements

### Requirement: Every stored session shows a time
The History list SHALL show a time for every stored session and sort by it, newest first. The time SHALL be that of the last finished turn, or the start of the session when no turn has finished. Closing a session SHALL NOT change its time.

#### Scenario: Session without a finished turn
- **WHEN** a session was started an hour ago and has not finished a turn
- **THEN** History shows that it started an hour ago and places it among other sessions by that time

#### Scenario: Unfinished session closed
- **WHEN** the user closes a session that has not finished a turn
- **THEN** its time and its place in History do not change

#### Scenario: Session with finished turns
- **WHEN** a session has finished turns
- **THEN** History shows the time of its last finished turn
