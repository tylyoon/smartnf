CREATE TABLE recipe_library (
    recipe_id CHAR(64) PRIMARY KEY,
    recipe_data LONGTEXT NOT NULL
);
CREATE TABLE my_recipe_sequences (
    member_id BIGINT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
    last_number BIGINT NOT NULL
);
CREATE TABLE my_recipes (
    member_id BIGINT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    recipe_number BIGINT NOT NULL,
    save_key VARCHAR(36) NOT NULL,
    recipe_id CHAR(64) NOT NULL REFERENCES recipe_library(recipe_id),
    recipe_overrides LONGTEXT,
    content_revision BIGINT DEFAULT 1 NOT NULL,
    PRIMARY KEY (member_id, recipe_number),
    UNIQUE (member_id, save_key)
);
CREATE TABLE my_recipe_save_requests (
    member_id BIGINT NOT NULL,
    request_key VARCHAR(36) NOT NULL,
    recipe_number BIGINT NOT NULL,
    request_hash CHAR(64) NOT NULL,
    PRIMARY KEY (member_id, request_key),
    FOREIGN KEY (member_id, recipe_number) REFERENCES my_recipes(member_id, recipe_number) ON DELETE CASCADE
);
