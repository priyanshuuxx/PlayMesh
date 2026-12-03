CREATE TABLE conversation_reads(user_id uuid REFERENCES users ON DELETE CASCADE,room_id uuid NOT NULL,seen timestamptz NOT NULL,PRIMARY KEY(user_id,room_id));
