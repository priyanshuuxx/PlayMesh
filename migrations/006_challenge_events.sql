ALTER TABLE challenges ADD COLUMN directed_to uuid REFERENCES groups ON DELETE SET NULL;
ALTER TABLE challenges ADD COLUMN details jsonb NOT NULL DEFAULT '{}';
ALTER TABLE challenges ADD COLUMN result text;
ALTER TABLE challenges ADD COLUMN proposed_start timestamptz;
ALTER TABLE challenges ADD COLUMN proposer uuid REFERENCES groups ON DELETE SET NULL;
CREATE TABLE challenge_feedback(challenge_id uuid REFERENCES challenges ON DELETE CASCADE,group_id uuid REFERENCES groups ON DELETE CASCADE,rating int CHECK(rating BETWEEN 1 AND 5),body text,PRIMARY KEY(challenge_id,group_id));
ALTER TABLE groups ADD COLUMN details jsonb NOT NULL DEFAULT '{}';
