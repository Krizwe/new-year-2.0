CREATE TABLE route_stops (
  id text PRIMARY KEY,
  position integer NOT NULL UNIQUE CHECK (position >= 0)
);
CREATE TABLE game (
  id integer PRIMARY KEY CHECK (id = 1),
  stop_id text NOT NULL REFERENCES route_stops(id),
  version bigint NOT NULL DEFAULT 0,
  video_open boolean NOT NULL DEFAULT false,
  call_open boolean NOT NULL DEFAULT false
);
CREATE TABLE accounts (
  team text PRIMARY KEY,
  balance integer NOT NULL DEFAULT 0 CHECK (balance >= 0)
);
CREATE TABLE purchases (
  item text PRIMARY KEY,
  zone text NOT NULL,
  slot text NOT NULL,
  team text NOT NULL REFERENCES accounts(team),
  price integer NOT NULL CHECK (price > 0),
  UNIQUE (zone, slot)
);
CREATE TABLE admins (
  login text PRIMARY KEY,
  password_hash text NOT NULL
);
CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  login text NOT NULL REFERENCES admins(login),
  expires_at timestamptz NOT NULL
);
CREATE TABLE operations (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor text NOT NULL REFERENCES admins(login),
  request_id uuid NOT NULL,
  command jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (actor, request_id)
);
