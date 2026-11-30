CREATE TABLE member_food_conditions (
    member_id BIGINT PRIMARY KEY,
    revision BIGINT NOT NULL,
    payload TEXT,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_food_conditions_member FOREIGN KEY (member_id) REFERENCES members(id)
);
