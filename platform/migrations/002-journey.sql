ALTER TABLE game ADD COLUMN tree_received boolean NOT NULL DEFAULT false;

UPDATE game SET tree_received=true WHERE stop_id IN (SELECT id FROM route_stops WHERE position>0);
