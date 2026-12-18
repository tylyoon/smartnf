CREATE TABLE diet_requirement_versions (
    member_id BIGINT NOT NULL,
    requirement_id CHAR(36) NOT NULL,
    version_no INT NOT NULL,
    request_key CHAR(36) NOT NULL,
    preference_codes VARCHAR(120) NOT NULL,
    target_codes VARCHAR(24) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (member_id, requirement_id, version_no),
    CONSTRAINT uq_diet_requirement_request UNIQUE (member_id, request_key),
    CONSTRAINT fk_diet_requirement_member FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
);

CREATE TABLE diet_requirement_links (
    member_id BIGINT NOT NULL,
    requirement_id CHAR(36) NOT NULL,
    version_no INT NOT NULL,
    source_type VARCHAR(12) NOT NULL,
    source_id VARCHAR(64) NOT NULL,
    source_revision BIGINT NOT NULL,
    PRIMARY KEY (member_id, requirement_id, version_no, source_type, source_id, source_revision),
    CONSTRAINT fk_diet_link_version FOREIGN KEY (member_id, requirement_id, version_no)
        REFERENCES diet_requirement_versions(member_id, requirement_id, version_no) ON DELETE CASCADE
);
