# Design

## Context

All requests to GitHub go through the GitHub CLI as the account of the repository (see `github-accounts`). An action is one GraphQL mutation in `items.rs`. The texts of GitHub all go through one Markdown component, which hides raw HTML.

## Goals / Non-Goals

**Goals:**
- A remark on a line without leaving the diff, and never lost.
- Images without telling strangers who reads a text.

**Non-Goals:**
- Pending reviews with several remarks, remarks on several lines at once, and resolving threads.
- All closed issues of a repository.

## Decisions

- **A line comment is posted at once**, as a review with one thread and the event COMMENT, like "Add single comment" on GitHub. This works on the own pull request too, and there is no pending review that could be forgotten.
- **The comment names the commit whose files are on screen**, so that a commit that arrives meanwhile does not move it to another line.
- **Threads show below their line** through an optional slot of the shared diff view, and only when they were read for the commit whose files are on screen, since their line numbers belong to it. Threads without a line in the diff stay in the Timeline.
- **An open editor holds its commit.** A newer one waits until the editor closes. An unsent text whose line or thread is gone is listed above the changes, to copy or discard.
- **Attachments are read by the CLI with the account of the item**, because GitHub hides those of private repositories from the web view. The bytes go to the web view and the token does not. The address comes from text that strangers write, so only the exact forms of GitHub attachments are accepted.
- **Images of other hosts are not loaded**, because loading one tells its host who reads the text and when. They show as a link.
- **HTML image tags are turned into Markdown images** before raw HTML is dropped, because GitHub inserts pasted images as HTML. This needs no HTML renderer.
- **Closed issues are three short lists instead of all**: the latest 100, and the latest 100 assigned to and created by the user. In a repository with 862 closed issues, 59 of the user's own were not among the latest 100. They are read only while they are on screen.

## Risks / Trade-offs

- [Somebody has a pending review on GitHub] → GitHub refuses a line comment until it is submitted, and the reason is shown.
- [More than 100 closed issues] → The list says that it shows the latest ones.
