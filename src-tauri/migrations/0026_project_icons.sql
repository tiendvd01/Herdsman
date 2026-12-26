-- How the user wants a project to look: its letter in one of the six project colors, else a copy of a picture.
-- Without both it shows what its folder has.
BEGIN;
ALTER TABLE projects ADD COLUMN color INTEGER CHECK (color BETWEEN 1 AND 6);
ALTER TABLE projects ADD COLUMN picture BLOB;
PRAGMA user_version = 26;
COMMIT;
