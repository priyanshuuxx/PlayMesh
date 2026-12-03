ALTER TABLE reviews ADD COLUMN sportsmanship smallint CHECK(sportsmanship BETWEEN 1 AND 5);
ALTER TABLE reviews ADD COLUMN organisation smallint CHECK(organisation BETWEEN 1 AND 5);
ALTER TABLE reviews ADD COLUMN venue_quality smallint CHECK(venue_quality BETWEEN 1 AND 5);
