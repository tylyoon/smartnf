CREATE TABLE renal_food_preferences (
    member_id BIGINT PRIMARY KEY,
    revision BIGINT NOT NULL,
    consent_version VARCHAR(40) NOT NULL,
    consent_at TIMESTAMP NOT NULL,
    payload TEXT,
    CONSTRAINT fk_renal_preference_member FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
);
