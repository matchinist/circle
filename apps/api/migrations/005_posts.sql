-- One post can mention several friends. The earlier "interactions" table is kept but no longer read.
CREATE TABLE posts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id  uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  type       text NOT NULL,
  payload    jsonb NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX posts_feed ON posts (created_at DESC, id DESC);
CREATE INDEX posts_author ON posts (author_id);

CREATE TABLE post_tags (
  post_id uuid NOT NULL REFERENCES posts ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  PRIMARY KEY (post_id, user_id)
);
CREATE INDEX post_tags_user ON post_tags (user_id);

-- One vote, ranking, answer or rating per mentioned person. Removing the mention removes it.
CREATE TABLE responses (
  post_id    uuid NOT NULL,
  user_id    uuid NOT NULL,
  payload    jsonb NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id),
  FOREIGN KEY (post_id, user_id) REFERENCES post_tags ON DELETE CASCADE
);

CREATE TABLE comments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id    uuid NOT NULL REFERENCES posts ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  body       text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  created_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX comments_post ON comments (post_id, created_at);

CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  actor_id   uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  post_id    uuid NOT NULL REFERENCES posts ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('mention', 'response', 'comment')),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  read_at    timestamptz(3)
);
CREATE INDEX notifications_user ON notifications (user_id, created_at DESC);
