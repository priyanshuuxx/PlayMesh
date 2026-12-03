ALTER TABLE groups ADD COLUMN location geography(Point,4326);
CREATE INDEX groups_geo ON groups USING gist(location);
