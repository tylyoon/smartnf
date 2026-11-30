ALTER TABLE health_profile_versions ADD COLUMN protected_fields LONGTEXT NULL;

CREATE TABLE member_privacy_events (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    member_id BIGINT NOT NULL,
    event_type VARCHAR(32) NOT NULL,
    recorded_at DATETIME(6) NOT NULL,
    CONSTRAINT fk_privacy_event_member FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
);

CREATE INDEX ix_member_privacy_event ON member_privacy_events (member_id, id);
