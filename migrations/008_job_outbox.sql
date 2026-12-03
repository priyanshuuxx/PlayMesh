CREATE TABLE job_outbox(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),match_id uuid NOT NULL REFERENCES matches ON DELETE CASCADE,kind text NOT NULL CHECK(kind IN ('replacement')),created timestamptz NOT NULL DEFAULT now(),delivered timestamptz);
CREATE INDEX pending_jobs ON job_outbox(created) WHERE delivered IS NULL;
