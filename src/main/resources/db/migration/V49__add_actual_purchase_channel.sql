ALTER TABLE shopping_purchase_records
    ADD COLUMN actual_purchase_channel VARCHAR(12) NULL,
    ADD COLUMN actual_purchase_vendor VARCHAR(120) NULL;
