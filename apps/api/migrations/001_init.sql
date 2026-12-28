CREATE TABLE users (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  handle       text NOT NULL UNIQUE CHECK (handle ~ '^[a-z0-9_]{3,30}$'),
  display_name text NOT NULL,
  created_at   timestamptz(3) NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE invites (
  token_hash  text PRIMARY KEY,
  inviter_id  uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL,
  accepted_by uuid REFERENCES users ON DELETE SET NULL,
  accepted_at timestamptz
);

-- One row per mutual friendship, stored with user_a < user_b.
CREATE TABLE friendships (
  user_a     uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  user_b     uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY (user_a, user_b),
  CHECK (user_a < user_b)
);
CREATE INDEX friendships_user_b ON friendships (user_b);

CREATE VIEW friend_edges AS
  SELECT user_a AS user_id, user_b AS friend_id FROM friendships
  UNION ALL
  SELECT user_b, user_a FROM friendships;

-- The 30-friend limit lives in the database so concurrent accepts cannot exceed it.
-- Keep the number in sync with MAX_FRIENDS in packages/shared.
CREATE FUNCTION enforce_friend_limit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM users WHERE id IN (NEW.user_a, NEW.user_b) ORDER BY id FOR NO KEY UPDATE;
  IF (SELECT count(*) FROM friend_edges WHERE user_id = NEW.user_a) >= 30
     OR (SELECT count(*) FROM friend_edges WHERE user_id = NEW.user_b) >= 30 THEN
    RAISE EXCEPTION 'friend limit reached' USING ERRCODE = 'check_violation', CONSTRAINT = 'friend_limit';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER friendships_limit BEFORE INSERT ON friendships
  FOR EACH ROW EXECUTE FUNCTION enforce_friend_limit();

CREATE TABLE interactions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type         text NOT NULL,
  actor_id     uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  parent_id    uuid REFERENCES interactions ON DELETE CASCADE,
  payload      jsonb NOT NULL,
  created_at   timestamptz(3) NOT NULL DEFAULT now(),
  CHECK (actor_id <> recipient_id)
);
CREATE INDEX interactions_feed ON interactions (created_at DESC, id DESC);
CREATE INDEX interactions_actor ON interactions (actor_id, created_at DESC);
CREATE INDEX interactions_parent ON interactions (parent_id);
