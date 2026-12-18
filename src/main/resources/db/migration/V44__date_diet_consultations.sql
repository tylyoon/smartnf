ALTER TABLE diet_requirement_versions ADD COLUMN consultation_date DATE NULL;
ALTER TABLE diet_requirement_versions ADD COLUMN consultation_problem VARCHAR(1000) NULL;
ALTER TABLE diet_requirement_versions ADD COLUMN consultation_goal VARCHAR(1000) NULL;
CREATE INDEX idx_diet_consultation_day ON diet_requirement_versions(member_id, consultation_date, created_at);
