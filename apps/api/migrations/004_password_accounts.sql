-- Optional password sign-in, for accounts the owner creates from the command line.
ALTER TABLE users ADD COLUMN username text UNIQUE CHECK (username ~ '^[a-z0-9_]{3,30}$');
ALTER TABLE users ADD COLUMN password_hash text;
