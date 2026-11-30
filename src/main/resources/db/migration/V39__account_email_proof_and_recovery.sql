ALTER TABLE local_credentials ADD COLUMN email_verified_at DATETIME(6) NULL;

CREATE TABLE account_email_proofs (
    member_id BIGINT NOT NULL,
    purpose VARCHAR(12) NOT NULL,
    code_hash CHAR(64) NOT NULL,
    auth_version BIGINT NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    failures INT NOT NULL DEFAULT 0,
    PRIMARY KEY (member_id, purpose),
    CONSTRAINT fk_email_proof_member FOREIGN KEY (member_id) REFERENCES members(id)
);

CREATE INDEX idx_email_proof_expiry ON account_email_proofs (expires_at);

CREATE TABLE account_security_events (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    member_id BIGINT NOT NULL,
    event_type VARCHAR(32) NOT NULL,
    recorded_at DATETIME(6) NOT NULL,
    CONSTRAINT fk_security_event_member FOREIGN KEY (member_id) REFERENCES members(id)
);

CREATE INDEX idx_account_security_events_member ON account_security_events (member_id, id);
