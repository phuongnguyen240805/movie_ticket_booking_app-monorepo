-- Private schema: clients access data through Express, not the Supabase Data API.
CREATE SCHEMA IF NOT EXISTS cinema;
REVOKE ALL ON SCHEMA cinema FROM PUBLIC;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'movie_app') THEN
    CREATE ROLE movie_app NOLOGIN;
  END IF;
END $$;

CREATE TABLE cinema.users (
  id text PRIMARY KEY,
  profile jsonb NOT NULL,
  source_version bigint NOT NULL DEFAULT 0,
  deleted boolean NOT NULL DEFAULT false
);
CREATE TABLE cinema.movies (
  id text PRIMARY KEY,
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object')
);
CREATE TABLE cinema.shows (
  id text PRIMARY KEY,
  movie_id text NOT NULL REFERENCES cinema.movies(id),
  starts_at timestamptz NOT NULL,
  price_minor bigint NOT NULL CHECK (price_minor >= 0),
  currency text NOT NULL DEFAULT 'usd' CHECK (currency = 'usd'),
  legacy jsonb NOT NULL DEFAULT '{}',
  UNIQUE(movie_id, starts_at)
);
CREATE INDEX shows_starts_at ON cinema.shows(starts_at);
CREATE TABLE cinema.bookings (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES cinema.users(id),
  show_id text NOT NULL REFERENCES cinema.shows(id),
  amount_minor bigint NOT NULL CHECK (amount_minor >= 0),
  currency text NOT NULL DEFAULT 'usd' CHECK (currency = 'usd'),
  status text NOT NULL CHECK (status IN ('pending','paid','expired','payment_review')),
  hold_expires_at timestamptz NOT NULL,
  checkout_url text,
  stripe_session_id text UNIQUE,
  stripe_payment_id text UNIQUE,
  request_key text,
  request_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  legacy jsonb NOT NULL DEFAULT '{}',
  UNIQUE(user_id, request_key)
);
CREATE INDEX bookings_user_created ON cinema.bookings(user_id, created_at DESC);
CREATE INDEX bookings_expiry ON cinema.bookings(hold_expires_at) WHERE status = 'pending';
CREATE TABLE cinema.booking_seats (
  booking_id text NOT NULL REFERENCES cinema.bookings(id),
  seat_code text NOT NULL,
  PRIMARY KEY(booking_id,seat_code)
);
CREATE TABLE cinema.seat_reservations (
  show_id text NOT NULL REFERENCES cinema.shows(id),
  seat_code text NOT NULL,
  booking_id text NOT NULL REFERENCES cinema.bookings(id),
  PRIMARY KEY(show_id,seat_code)
);
CREATE INDEX seat_reservations_booking ON cinema.seat_reservations(booking_id);
CREATE TABLE cinema.favorites (
  user_id text NOT NULL REFERENCES cinema.users(id),
  movie_id text NOT NULL REFERENCES cinema.movies(id),
  favorite boolean NOT NULL,
  version bigint NOT NULL DEFAULT 1,
  PRIMARY KEY(user_id,movie_id)
);
CREATE TABLE cinema.processed_events (
  provider text NOT NULL,
  id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(provider,id)
);
CREATE TABLE cinema.outbox_events (
  id text PRIMARY KEY,
  name text NOT NULL,
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz
);
CREATE INDEX outbox_pending ON cinema.outbox_events(created_at) WHERE delivered_at IS NULL;

-- The SQL runtime role is deliberately not a table owner and has no DDL rights.
GRANT USAGE ON SCHEMA cinema TO movie_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA cinema TO movie_app;
-- No policies expose these tables to anon/authenticated. SQL runtime has explicit policies.
DO $$ DECLARE t record; BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='cinema' LOOP
    EXECUTE format('ALTER TABLE cinema.%I ENABLE ROW LEVEL SECURITY',t.tablename);
    EXECUTE format('CREATE POLICY runtime_access ON cinema.%I TO movie_app USING (true) WITH CHECK (true)',t.tablename);
  END LOOP;
END $$;
