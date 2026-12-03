ALTER TABLE venues ADD COLUMN verification_requested boolean NOT NULL DEFAULT false;
ALTER TABLE matches ADD COLUMN moderated boolean NOT NULL DEFAULT false;
ALTER TABLE activities ADD COLUMN active boolean NOT NULL DEFAULT true;
CREATE TABLE venue_reviews(venue_id uuid REFERENCES venues ON DELETE CASCADE,admin_id uuid REFERENCES users ON DELETE SET NULL,decision text NOT NULL,created timestamptz DEFAULT now());
