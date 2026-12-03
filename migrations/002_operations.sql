ALTER TABLE users ADD COLUMN verified boolean NOT NULL DEFAULT false;
CREATE TABLE mail_tokens(token text PRIMARY KEY,user_id uuid REFERENCES users ON DELETE CASCADE,purpose text NOT NULL,expires timestamptz NOT NULL);
CREATE TABLE venue_slots(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),venue_id uuid NOT NULL REFERENCES venues ON DELETE CASCADE,activity_id int REFERENCES activities,starts timestamptz NOT NULL,ends timestamptz NOT NULL,price numeric NOT NULL CHECK(price>=0),match_id uuid UNIQUE REFERENCES matches ON DELETE SET NULL,CHECK(ends>starts));
CREATE TABLE favourites(user_id uuid REFERENCES users ON DELETE CASCADE,venue_id uuid REFERENCES venues ON DELETE CASCADE,PRIMARY KEY(user_id,venue_id));
CREATE TABLE contributions(match_id uuid REFERENCES matches ON DELETE CASCADE,user_id uuid REFERENCES users ON DELETE CASCADE,item text NOT NULL,PRIMARY KEY(match_id,user_id,item));
CREATE TABLE attendance_codes(match_id uuid PRIMARY KEY REFERENCES matches ON DELETE CASCADE,code text NOT NULL);
CREATE UNIQUE INDEX challenge_single_game ON challenges(match_id);
