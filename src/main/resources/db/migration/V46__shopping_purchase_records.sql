CREATE TABLE shopping_purchase_records (
    list_id CHAR(36) NOT NULL,
    list_revision BIGINT NOT NULL,
    entry_no INT NOT NULL,
    ingredient_name VARCHAR(200) NOT NULL,
    revision BIGINT NOT NULL DEFAULT 0,
    store_name VARCHAR(120),
    store_address VARCHAR(180),
    actual_quantity DECIMAL(14,3),
    actual_total_won BIGINT,
    actual_unit VARCHAR(12),
    PRIMARY KEY (list_id, list_revision, entry_no),
    CONSTRAINT fk_purchase_record_list FOREIGN KEY (list_id) REFERENCES shopping_lists(id) ON DELETE CASCADE
);
