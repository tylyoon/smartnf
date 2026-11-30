-- Site administration only. Existing members and roles are not modified.
CREATE TABLE site_admin_guard (
 id INT NOT NULL PRIMARY KEY
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT INTO site_admin_guard(id) VALUES (1);

CREATE TABLE site_admin_role_audit (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 request_id CHAR(36) NOT NULL,
 actor_id BIGINT NOT NULL,
 target_id BIGINT NOT NULL,
 action VARCHAR(20) NOT NULL,
 outcome VARCHAR(12) NOT NULL,
 result_code VARCHAR(40) NOT NULL,
 before_roles VARCHAR(300) NOT NULL,
 after_roles VARCHAR(300) NOT NULL,
 expected_version BIGINT NOT NULL,
 before_version BIGINT NOT NULL,
 after_version BIGINT NOT NULL,
 reason VARCHAR(200) NOT NULL,
 recorded_at DATETIME(6) NOT NULL,
 CONSTRAINT uq_site_admin_request UNIQUE(request_id),
 INDEX ix_site_admin_audit_time(recorded_at,id),
 INDEX ix_site_admin_audit_actor(actor_id,id),
 INDEX ix_site_admin_audit_target(target_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
