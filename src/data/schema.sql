-- Authoritative schema for the liked-tweets feed.
--
-- This file is the single source of truth. `src/data/seed.ts` used to carry
-- its own copy of the CREATE TABLE and drifted out of sync — it declared two
-- columns while the runtime insert path wrote three. Anything that creates or
-- alters the table must apply this file instead.
--
-- Applied by: pnpm db:migrate

CREATE EXTENSION IF NOT EXISTS vector;

-- ---------------------------------------------------------------------------
-- Desired table shape.
--
-- CREATE TABLE IF NOT EXISTS is a no-op when the table already exists, so on
-- a fresh database this defines the table, and on an existing database it does
-- nothing (the ALTERs further down bring that table up to date instead). Both
-- paths end at the same shape.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tweets (
  id            TEXT PRIMARY KEY,

  -- When the like was first seen by the sync. X does not expose the real
  -- like time, so this is the closest signal: accurate to the sync interval
  -- for new likes. Rows from the initial backfill carry a fabricated
  -- sequence (+1s per row) that only preserves order. Ordering by it means
  -- "order I liked these"; use posted_at for the real publish time.
  created_at    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

  -- Real publish time from the tweet payload, when available.
  posted_at     TIMESTAMPTZ,

  text          TEXT,
  screen_name   TEXT,
  author_name   TEXT,
  lang          TEXT,

  -- Hashtags normalised to lowercase, without the leading '#'.
  tags          TEXT[] NOT NULL DEFAULT '{}',

  retweet_count INTEGER,
  like_count    INTEGER,
  reply_count   INTEGER,
  quote_count   INTEGER,
  has_media     BOOLEAN,

  -- Lexical search. Generated, so it can never drift out of sync with text.
  search_vector tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(screen_name, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(text, '')), 'B')
  ) STORED,

  -- Semantic search. 1536 dims matches OpenAI text-embedding-3-small.
  -- Nullable: embeddings are backfilled separately and not every row has one.
  embedding     vector(1536)
);

-- ---------------------------------------------------------------------------
-- Migration for databases created before these columns existed. All
-- idempotent; `text` and `created_at` predate this file and are left alone.
--
-- These must run before the indexes below, which depend on the columns.
-- ---------------------------------------------------------------------------

ALTER TABLE tweets ADD COLUMN IF NOT EXISTS posted_at     TIMESTAMPTZ;
ALTER TABLE tweets ADD COLUMN IF NOT EXISTS screen_name   TEXT;
ALTER TABLE tweets ADD COLUMN IF NOT EXISTS author_name   TEXT;
ALTER TABLE tweets ADD COLUMN IF NOT EXISTS lang          TEXT;
ALTER TABLE tweets ADD COLUMN IF NOT EXISTS tags          TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE tweets ADD COLUMN IF NOT EXISTS retweet_count INTEGER;
ALTER TABLE tweets ADD COLUMN IF NOT EXISTS like_count    INTEGER;
ALTER TABLE tweets ADD COLUMN IF NOT EXISTS reply_count   INTEGER;
ALTER TABLE tweets ADD COLUMN IF NOT EXISTS quote_count   INTEGER;
ALTER TABLE tweets ADD COLUMN IF NOT EXISTS has_media     BOOLEAN;
ALTER TABLE tweets ADD COLUMN IF NOT EXISTS embedding     vector(1536);

-- Added after the initial rollout of this file, so it is an ALTER rather than
-- part of the CREATE TABLE.
ALTER TABLE tweets ADD COLUMN IF NOT EXISTS search_vector tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(screen_name, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(text, '')), 'B')
  ) STORED;

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------

-- Feed ordering: the default read path.
CREATE INDEX IF NOT EXISTS idx_tweets_created_at
  ON tweets (created_at DESC, id DESC);

-- Filter by author.
CREATE INDEX IF NOT EXISTS idx_tweets_screen_name
  ON tweets (screen_name);

-- Filter by tag. GIN is the right choice for containment on an array.
CREATE INDEX IF NOT EXISTS idx_tweets_tags
  ON tweets USING GIN (tags);

-- Lexical search.
CREATE INDEX IF NOT EXISTS idx_tweets_search_vector
  ON tweets USING GIN (search_vector);

-- Approximate nearest-neighbour search. The operator class must match the
-- operator used at query time (<=> cosine).
CREATE INDEX IF NOT EXISTS idx_tweets_embedding
  ON tweets USING HNSW (embedding vector_cosine_ops);

-- Author + tag filter, which is the common "one person's posts about X" query.
CREATE INDEX IF NOT EXISTS idx_tweets_author_tags
  ON tweets (screen_name, created_at DESC);

-- ---------------------------------------------------------------------------
-- Search history and bookmarks.
--
-- One row per distinct search term. `normalized_query` dedupes case- and
-- whitespace-insensitively, so re-searching "React" bumps the existing row
-- instead of adding a near-duplicate. `pinned` promotes an entry to a
-- bookmark surfaced in the sidebar; unpinned rows are the recent history.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS search_history (
  id               BIGSERIAL PRIMARY KEY,
  query            TEXT NOT NULL,
  normalized_query TEXT NOT NULL UNIQUE,
  pinned           BOOLEAN NOT NULL DEFAULT FALSE,
  pinned_at        TIMESTAMPTZ,
  search_count     INTEGER NOT NULL DEFAULT 1,
  last_searched_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Recent history read path.
CREATE INDEX IF NOT EXISTS idx_search_history_last_searched_at
  ON search_history (last_searched_at DESC);

-- Bookmark read path; partial because only pinned rows are ever read this way.
CREATE INDEX IF NOT EXISTS idx_search_history_pinned
  ON search_history (pinned_at DESC)
  WHERE pinned;

-- ---------------------------------------------------------------------------
-- Sync throttle. A single row whose timestamp is claimed with a conditional
-- upsert, so all tabs and server instances share one sync per interval.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sync_state (
  id              INTEGER PRIMARY KEY CHECK (id = 1),
  last_started_at TIMESTAMPTZ NOT NULL
);
