ALTER TABLE matches ADD COLUMN existing_players int NOT NULL DEFAULT 0 CHECK(existing_players>=0 AND existing_players<capacity);
ALTER TABLE matches ADD COLUMN eligibility text NOT NULL DEFAULT 'open' CHECK(eligibility IN ('open','women-only'));
ALTER TABLE participants ADD COLUMN eligible_attested boolean NOT NULL DEFAULT false;
CREATE TABLE creation_keys(user_id uuid REFERENCES users ON DELETE CASCADE,request_id uuid NOT NULL,ids jsonb NOT NULL,PRIMARY KEY(user_id,request_id));
