# Tasks

## 1. The account of each repository

- [x] 1.1 Choose the account with the most access per repository in the backend, keep the answer for 5 minutes, and cover ties, missing access, a failed answer and a forced account in Rust tests
- [x] 1.2 Refresh pull requests, notifications and issue mentions with the account of each repository, and verify with the Rust tests of `pull_requests`
- [x] 1.3 Carry the account of a repository through the pull request list, its notifications, the mentions and the details, and verify with two accounts in `pullRequests.test.tsx` and `issueMentions.test.tsx`

## 2. Accounts in Settings

- [x] 2.1 Sign in with a code, restore the active account of the CLI, cancel, and sign out, and cover them in Rust tests with a fake `gh`
- [x] 2.2 List the accounts with their repositories in Settings, add and remove them, and offer "Automatic", and verify in `settingsView.test.tsx`

## 3. Actions in the details

- [x] 3.1 Read what the account may do, and run each action with GitHub's reason on refusal, and cover the mutations, the refusal and the missing answer in Rust tests
- [x] 3.2 Merge, review, mark ready, close, reopen and comment from the details, and verify in a unit test, including a refused merge and a kept comment
- [x] 3.3 Show and change labels, reviewers and assignees, and verify in the same test
- [x] 3.4 Show the changes in a Code tab and the comments in the Timeline, and verify in the same test

## 4. Open issues

- [x] 4.1 Read the open issues of every repository with its account, and cover a failing repository in a Rust test
- [x] 4.2 Turn Issue Mentions into Issues with the lists of all, assigned, created, mentioned and notified issues, and verify in `issueMentions.test.tsx`

## 5. Integration

- [x] 5.1 Check every mutation against GitHub's schema without changing anything, and read real pull requests and issues with both accounts
- [x] 5.2 Look at the screens in light and dark with Playwright
