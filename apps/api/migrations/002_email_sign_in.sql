-- People now sign in by email. Accounts made with the old development login keep no email and cannot sign in.
ALTER TABLE users ADD COLUMN email text UNIQUE CHECK (email = lower(email));
ALTER TABLE users DROP COLUMN handle;
DELETE FROM sessions;

CREATE TABLE login_tokens (
  token_hash text PRIMARY KEY,
  email      text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX login_tokens_email ON login_tokens (email);
