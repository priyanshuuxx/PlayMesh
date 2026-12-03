ALTER TABLE matches ADD COLUMN approval_required boolean NOT NULL DEFAULT false;
ALTER TABLE participants ADD COLUMN assignment smallint CHECK(assignment IN (1,2));
ALTER TABLE participants ADD COLUMN contributed boolean DEFAULT false;
CREATE TABLE team_openings(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),group_id uuid NOT NULL REFERENCES groups ON DELETE CASCADE,position text NOT NULL,description text NOT NULL,expires timestamptz NOT NULL,closed boolean NOT NULL DEFAULT false);
CREATE TABLE applications(opening_id uuid REFERENCES team_openings ON DELETE CASCADE,user_id uuid REFERENCES users ON DELETE CASCADE,state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','accepted','declined')),PRIMARY KEY(opening_id,user_id));
CREATE TABLE announcements(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),group_id uuid REFERENCES groups ON DELETE CASCADE,body text NOT NULL,created timestamptz DEFAULT now());
CREATE INDEX active_openings ON team_openings(group_id,expires) WHERE NOT closed;
