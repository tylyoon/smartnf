CREATE TABLE recipe_photo_candidates (
    dish_key VARCHAR(100) PRIMARY KEY,
    dish_name VARCHAR(100) NOT NULL,
    checked_at TIMESTAMP NOT NULL,
    image_url VARCHAR(1000),
    source_url VARCHAR(1000),
    author VARCHAR(200),
    approved BOOLEAN NOT NULL DEFAULT FALSE,
    rejected BOOLEAN NOT NULL DEFAULT FALSE,
    search_status VARCHAR(24),
    search_term VARCHAR(100),
    photo_license VARCHAR(80),
    photo_license_url VARCHAR(300),
    photo_provider VARCHAR(200),
    photo_title VARCHAR(300),
    search_details VARCHAR(2000)
);
