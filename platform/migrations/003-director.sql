ALTER TABLE game
  ADD COLUMN travel_to text REFERENCES route_stops(id),
  ADD COLUMN travel_started_at timestamptz,
  ADD COLUMN travel_arrives_at timestamptz,
  ADD COLUMN content_overrides jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD CONSTRAINT travel_dates_consistent CHECK (
    (travel_to IS NULL AND travel_started_at IS NULL AND travel_arrives_at IS NULL)
    OR (travel_to IS NOT NULL AND travel_started_at IS NOT NULL
      AND travel_arrives_at IS NOT NULL AND travel_arrives_at > travel_started_at)
  );
