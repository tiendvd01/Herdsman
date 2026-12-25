-- The Inbox of pull requests reads the notifications of GitHub, so the events that the app kept with the lists go. The next refresh stores the lists again.
DELETE FROM settings WHERE key LIKE 'pull\_requests:%' ESCAPE '\';
