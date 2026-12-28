CREATE TABLE blocks (
  blocker_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE INDEX blocks_blocked ON blocks (blocked_id);

-- The block check shares the friend limit's row locks, so a concurrent block cannot be missed.
CREATE OR REPLACE FUNCTION enforce_friend_limit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM users WHERE id IN (NEW.user_a, NEW.user_b) ORDER BY id FOR NO KEY UPDATE;
  IF EXISTS (SELECT 1 FROM blocks
             WHERE (blocker_id = NEW.user_a AND blocked_id = NEW.user_b)
                OR (blocker_id = NEW.user_b AND blocked_id = NEW.user_a)) THEN
    RAISE EXCEPTION 'blocked' USING ERRCODE = 'check_violation', CONSTRAINT = 'friend_blocked';
  END IF;
  IF (SELECT count(*) FROM friend_edges WHERE user_id = NEW.user_a) >= 30
     OR (SELECT count(*) FROM friend_edges WHERE user_id = NEW.user_b) >= 30 THEN
    RAISE EXCEPTION 'friend limit reached' USING ERRCODE = 'check_violation', CONSTRAINT = 'friend_limit';
  END IF;
  RETURN NEW;
END $$;
