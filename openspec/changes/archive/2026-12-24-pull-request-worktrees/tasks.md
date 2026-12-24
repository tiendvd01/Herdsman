# Tasks

## 1. Backend

- [x] 1.1 Read the head of a pull request and say in the details whether it comes from a fork; verify with a fake GitHub CLI for the same repository, a fork, a deleted fork and a closed pull request
- [x] 1.2 Fetch the head into a local branch with its upstream, with a remote for a fork and the fallback to `refs/pull`; verify with local repositories for each scenario of the spec
- [x] 1.3 Add the place to `prepare_folder`; verify that a failure and a cancel leave no worktree and no branch

## 2. Frontend

- [x] 2.1 Add the place to the types, the picker and the chat, and "Open in worktree" to the details; verify in `newSessionChat.test.tsx` and `pullRequests.test.tsx`
- [x] 2.2 Offer and preselect the new worktree in the dialog; verify in `pullRequests.test.tsx` and `issueMentions.test.tsx`

## 3. Check the whole flow

- [x] 3.1 Open a real pull request through the Tauri commands in a clone of a real repository; verify the branch, the commit and the upstream
- [x] 3.2 Take screenshots of the details, the chat and the dialog
