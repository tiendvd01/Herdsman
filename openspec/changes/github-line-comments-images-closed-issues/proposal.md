# Proposal

## Why

Herdsman shows the changes of a pull request, but a remark on one line still has to be written on GitHub. Screenshots in descriptions and comments show only their alternative text, although they are often the main part of an issue. And an issue disappears from the app once it is closed.

## What Changes

- Every line in the Code tab can be commented on. The review threads show below their lines and can be answered there.
- Images that GitHub hosts show in descriptions, comments and reviews, also in private repositories. Images of other hosts show as a link.
- The Issues screen lists closed issues too, for all issues, those assigned to the user and those the user created.

## Capabilities

### New Capabilities

### Modified Capabilities

- `github-integration`: comments on lines, images in texts, and closed issues.

## Impact

- Backend: `src-tauri/src/pull_requests/` gets two more actions, a command that reads an attachment, and closed issues in the issue list.
- Frontend: the Code tab, the Markdown of GitHub texts, and the Issues screen.
- No new dependency and no database change.
