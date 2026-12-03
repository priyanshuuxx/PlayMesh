ALTER TABLE photos ADD COLUMN group_id uuid REFERENCES groups ON DELETE CASCADE;
ALTER TABLE photos ADD COLUMN profile_id uuid REFERENCES users ON DELETE CASCADE;
ALTER TABLE photos ADD COLUMN usage text NOT NULL DEFAULT 'gallery';
ALTER TABLE photos ADD COLUMN hidden boolean NOT NULL DEFAULT false;
CREATE INDEX photos_group ON photos(group_id,usage,rank);
CREATE TABLE subscriptions(user_id uuid REFERENCES users ON DELETE CASCADE,activity_id int REFERENCES activities ON DELETE CASCADE,location geography(Point,4326) NOT NULL,radius int NOT NULL CHECK(radius BETWEEN 1 AND 15),budget numeric NOT NULL CHECK(budget>=0),created timestamptz DEFAULT now(),PRIMARY KEY(user_id,activity_id));
