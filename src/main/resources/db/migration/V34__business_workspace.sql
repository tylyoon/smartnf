-- SmartNF B2B storage. Existing member/health tables are untouched.

CREATE TABLE `b2b_approval_policy` (
  `org` VARCHAR(255) NOT NULL,
  `enabled` BIGINT DEFAULT 0,
  `finance_above` BIGINT DEFAULT 1000000,
  `allow_self` BIGINT DEFAULT 0,
  PRIMARY KEY (`org`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_approval_request` (
  `id` VARCHAR(255) NOT NULL,
  `org` VARCHAR(255),
  `member` BIGINT,
  `payload` LONGTEXT,
  `snapshot` LONGTEXT,
  `amount` BIGINT,
  `state` VARCHAR(255),
  `reviewer` BIGINT,
  `reason` LONGTEXT,
  `ord` VARCHAR(255),
  `created` VARCHAR(255),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_audit` (
  `member` BIGINT,
  `org` VARCHAR(255),
  `action` VARCHAR(255),
  `result` LONGTEXT,
  `at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_budget` (
  `org` VARCHAR(255) NOT NULL,
  `start` VARCHAR(255) NOT NULL,
  `end` VARCHAR(255) NOT NULL,
  `amount` BIGINT,
  PRIMARY KEY (`org`,`start`,`end`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_business_schema` (
  `version` BIGINT NOT NULL,
  PRIMARY KEY (`version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_campaign` (
  `id` VARCHAR(255) NOT NULL,
  `seller` VARCHAR(255),
  `sku` VARCHAR(255),
  `target` BIGINT,
  `capacity` BIGINT,
  `deadline` VARCHAR(255),
  `delivery` VARCHAR(255),
  `state` VARCHAR(255),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_campaign_order` (
  `campaign` VARCHAR(255) NOT NULL,
  `buyer` VARCHAR(255) NOT NULL,
  `ord` VARCHAR(255),
  `request` VARCHAR(255),
  PRIMARY KEY (`campaign`,`buyer`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_campaign_terms` (
  `id` VARCHAR(255) NOT NULL,
  `prepay` BIGINT DEFAULT 0,
  `cancel_terms` LONGTEXT,
  `closed` VARCHAR(255) DEFAULT '',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_cancel_queue` (
  `ord` VARCHAR(255) NOT NULL,
  `org` VARCHAR(255),
  `reason` LONGTEXT,
  `state` VARCHAR(255),
  `created` VARCHAR(255),
  PRIMARY KEY (`ord`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_catalog_terms` (
  `sku` VARCHAR(255) NOT NULL,
  `active` BIGINT DEFAULT 1,
  `min_packs` BIGINT DEFAULT 1,
  `shipping` BIGINT DEFAULT 0,
  `region` VARCHAR(255) DEFAULT '',
  `lead_days` BIGINT DEFAULT 0,
  `tax_note` VARCHAR(255) DEFAULT '표시가격에 세금 포함',
  PRIMARY KEY (`sku`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_claim` (
  `id` VARCHAR(255) NOT NULL,
  `ord` VARCHAR(255),
  `requester` VARCHAR(255),
  `kind` VARCHAR(255),
  `qty` BIGINT,
  `packs` BIGINT,
  `reason` LONGTEXT,
  `state` VARCHAR(255),
  `created` VARCHAR(255),
  `resolution` LONGTEXT,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_delivery` (
  `id` VARCHAR(255) NOT NULL,
  `shipment` VARCHAR(255),
  `carrier` VARCHAR(255),
  `tracking` VARCHAR(255),
  `state` VARCHAR(255),
  `updated` VARCHAR(255),
  PRIMARY KEY (`id`),
  UNIQUE (`shipment`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_delivery_event` (
  `id` VARCHAR(255) NOT NULL,
  `delivery` VARCHAR(255),
  `status` VARCHAR(255),
  `description` LONGTEXT,
  `occurred` VARCHAR(255),
  PRIMARY KEY (`id`),
  UNIQUE (`delivery`,`status`,`occurred`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_delivery_poll` (
  `delivery` VARCHAR(255) NOT NULL,
  `checked` DOUBLE,
  PRIMARY KEY (`delivery`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_dispute` (
  `id` VARCHAR(255) NOT NULL,
  `ord` VARCHAR(255),
  `org` VARCHAR(255),
  `member` BIGINT,
  `reason` LONGTEXT,
  `proposal` LONGTEXT,
  `state` VARCHAR(255),
  `created` VARCHAR(255),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_erp` (
  `record` VARCHAR(255) NOT NULL,
  `payload` LONGTEXT,
  PRIMARY KEY (`record`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_evidence` (
  `id` VARCHAR(255) NOT NULL,
  `org` VARCHAR(255),
  `ord` VARCHAR(255),
  `kind` VARCHAR(255),
  `name` VARCHAR(255),
  `mime` VARCHAR(255),
  `content` LONGBLOB,
  `digest` VARCHAR(255),
  `created` VARCHAR(255),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_invoice_allocation` (
  `doc` VARCHAR(255) NOT NULL,
  `version` BIGINT NOT NULL,
  `line_no` BIGINT NOT NULL,
  `ord` VARCHAR(255),
  `qty` BIGINT,
  `amount` BIGINT,
  PRIMARY KEY (`doc`,`version`,`line_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_job_run` (
  `id` VARCHAR(255) NOT NULL,
  `kind` VARCHAR(255),
  `state` VARCHAR(255),
  `details` LONGTEXT,
  `created` VARCHAR(255),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_ledger` (
  `id` VARCHAR(255) NOT NULL,
  `ord` VARCHAR(255),
  `kind` VARCHAR(255),
  `amount` BIGINT,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_lot` (
  `id` VARCHAR(255) NOT NULL,
  `sku` VARCHAR(255),
  `producer_lot` VARCHAR(255),
  `expires` VARCHAR(255),
  `blocked` BIGINT DEFAULT 0,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_meal_batch` (
  `id` VARCHAR(255) NOT NULL,
  `org` VARCHAR(255),
  `member` BIGINT,
  `use_day` VARCHAR(255),
  `people` BIGINT,
  `payload` LONGTEXT,
  `state` VARCHAR(255),
  `created` VARCHAR(255),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_meal_purchase` (
  `batch` VARCHAR(255) NOT NULL,
  `sku` VARCHAR(255) NOT NULL,
  `request` VARCHAR(255),
  PRIMARY KEY (`batch`,`sku`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_movement` (
  `id` VARCHAR(255) NOT NULL,
  `org` VARCHAR(255),
  `place` VARCHAR(255),
  `lot` VARCHAR(255),
  `qty` BIGINT,
  `reason` LONGTEXT,
  `ref` VARCHAR(255),
  `day` VARCHAR(255),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_notice` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `org` VARCHAR(255),
  `ref` VARCHAR(255),
  `message` VARCHAR(255),
  `at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_notice_read` (
  `notice` BIGINT NOT NULL,
  `member` BIGINT NOT NULL,
  PRIMARY KEY (`notice`,`member`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_offer` (
  `id` VARCHAR(255) NOT NULL,
  `seller` VARCHAR(255),
  `buyer` VARCHAR(255),
  `sku` VARCHAR(255),
  `price` BIGINT,
  `until_day` VARCHAR(255),
  PRIMARY KEY (`id`),
  `_seq` BIGINT NOT NULL AUTO_INCREMENT UNIQUE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_offer_request` (
  `offer` VARCHAR(255) NOT NULL,
  `rfq` VARCHAR(255),
  `ord` VARCHAR(255),
  PRIMARY KEY (`offer`),
  `_seq` BIGINT NOT NULL AUTO_INCREMENT UNIQUE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_order_terms` (
  `id` VARCHAR(255) NOT NULL,
  `name` VARCHAR(255),
  `origin` VARCHAR(255),
  `unit` VARCHAR(255),
  `pack` BIGINT,
  `shipping` BIGINT,
  `region` VARCHAR(255),
  `due_day` VARCHAR(255),
  `tax_note` VARCHAR(255),
  `created` VARCHAR(255),
  `updated` VARCHAR(255),
  `receipt_closed` BIGINT DEFAULT 0,
  `min_packs` BIGINT DEFAULT 1,
  `lead_days` BIGINT DEFAULT 0,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_orders` (
  `id` VARCHAR(255) NOT NULL,
  `po` VARCHAR(255),
  `buyer` VARCHAR(255),
  `seller` VARCHAR(255),
  `sku` VARCHAR(255),
  `qty` BIGINT,
  `price` BIGINT,
  `state` VARCHAR(255),
  `paid` BIGINT DEFAULT 0,
  `received` BIGINT DEFAULT 0,
  `billed` BIGINT,
  `doc` VARCHAR(255),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_org` (
  `id` VARCHAR(255) NOT NULL,
  `name` VARCHAR(255),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_org_join` (
  `id` VARCHAR(255) NOT NULL,
  `org` VARCHAR(255),
  `member` BIGINT,
  `role` VARCHAR(255),
  `state` VARCHAR(255),
  `created` VARCHAR(255),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_org_profile` (
  `org` VARCHAR(255) NOT NULL,
  `business_no` VARCHAR(255) DEFAULT '',
  `contact` VARCHAR(255) DEFAULT '',
  `address` LONGTEXT,
  `state` VARCHAR(255) DEFAULT 'DRAFT',
  PRIMARY KEY (`org`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_partner` (
  `owner` VARCHAR(255) NOT NULL,
  `partner` VARCHAR(255) NOT NULL,
  `kind` VARCHAR(255),
  `contact` VARCHAR(255),
  `phone` VARCHAR(255),
  `address` LONGTEXT,
  `terms` LONGTEXT,
  `note` LONGTEXT,
  PRIMARY KEY (`owner`,`partner`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_payout` (
  `id` VARCHAR(255) NOT NULL,
  `statement` VARCHAR(255),
  `seller` VARCHAR(255),
  `amount` BIGINT,
  `state` VARCHAR(255),
  `seller_ref` VARCHAR(255) DEFAULT '',
  `external_ref` VARCHAR(255) DEFAULT '',
  `response_json` LONGTEXT,
  `lease` DOUBLE DEFAULT 0,
  `created` VARCHAR(255),
  `updated` VARCHAR(255),
  PRIMARY KEY (`id`),
  UNIQUE (`statement`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_payout_profile` (
  `org` VARCHAR(255) NOT NULL,
  `seller_ref` VARCHAR(255),
  `state` VARCHAR(255) DEFAULT 'UNVERIFIED',
  PRIMARY KEY (`org`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_pg_payment` (
  `id` VARCHAR(255) NOT NULL,
  `ord` VARCHAR(255),
  `pg_order` VARCHAR(255),
  `customer` VARCHAR(255),
  `member` BIGINT,
  `amount` BIGINT,
  `state` VARCHAR(255),
  `payment_key` VARCHAR(255),
  `captured` BIGINT DEFAULT 0,
  `refunded` BIGINT DEFAULT 0,
  `released` BIGINT DEFAULT 0,
  `lease` DOUBLE DEFAULT 0,
  `refund_target` BIGINT DEFAULT 0,
  `intent` VARCHAR(255) DEFAULT '',
  `created` DOUBLE,
  `updated` DOUBLE,
  `error` VARCHAR(255) DEFAULT '',
  PRIMARY KEY (`id`),
  UNIQUE (`payment_key`),
  UNIQUE (`pg_order`),
  `active_ord` VARCHAR(255) GENERATED ALWAYS AS (CASE WHEN `state` IN ('PREPARED','CONFIRMING','PAID','REFUNDING','REVIEW') THEN `ord` ELSE NULL END) STORED,
  UNIQUE (`active_ord`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_place` (
  `id` VARCHAR(255) NOT NULL,
  `org` VARCHAR(255),
  `name` VARCHAR(255),
  `zone` VARCHAR(255),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_pledge` (
  `campaign` VARCHAR(255) NOT NULL,
  `buyer` VARCHAR(255) NOT NULL,
  `qty` BIGINT,
  PRIMARY KEY (`campaign`,`buyer`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_pledge_actor` (
  `campaign` VARCHAR(255) NOT NULL,
  `buyer` VARCHAR(255) NOT NULL,
  `member` BIGINT,
  PRIMARY KEY (`campaign`,`buyer`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_policy` (
  `id` VARCHAR(255) NOT NULL,
  `org` VARCHAR(255),
  `kind` VARCHAR(255),
  `expires` VARCHAR(255),
  `reference` VARCHAR(255),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_price_request` (
  `id` VARCHAR(255) NOT NULL,
  `quote` VARCHAR(255),
  `buyer` VARCHAR(255),
  `price` BIGINT,
  `reason` LONGTEXT,
  `state` VARCHAR(255),
  `response` VARCHAR(255),
  `created` VARCHAR(255),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_quote_meta` (
  `quote` VARCHAR(255) NOT NULL,
  `version` BIGINT,
  `state` VARCHAR(255),
  `supersedes` VARCHAR(255),
  PRIMARY KEY (`quote`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_replay` (
  `member` BIGINT NOT NULL,
  `token` VARCHAR(255) NOT NULL,
  `digest` VARCHAR(255),
  `result` LONGTEXT,
  PRIMARY KEY (`member`,`token`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_rfq` (
  `id` VARCHAR(255) NOT NULL,
  `buyer` VARCHAR(255),
  `seller` VARCHAR(255),
  `name` VARCHAR(255),
  `spec` VARCHAR(255),
  `unit` VARCHAR(255),
  `qty` BIGINT,
  `delivery` VARCHAR(255),
  `region` VARCHAR(255),
  `note` LONGTEXT,
  `state` VARCHAR(255),
  `created` VARCHAR(255),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_settlement_policy` (
  `org` VARCHAR(255) NOT NULL,
  `platform_bps` BIGINT DEFAULT 0,
  `pg_bps` BIGINT DEFAULT 0,
  `insurance` BIGINT DEFAULT 0,
  `other` BIGINT DEFAULT 0,
  PRIMARY KEY (`org`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_settlement_statement` (
  `id` VARCHAR(255) NOT NULL,
  `ord` VARCHAR(255),
  `revision` BIGINT,
  `gross` BIGINT,
  `refund` BIGINT,
  `platform_fee` BIGINT,
  `pg_fee` BIGINT,
  `shipping` BIGINT,
  `insurance` BIGINT,
  `other` BIGINT,
  `payable` BIGINT,
  `created` VARCHAR(255),
  PRIMARY KEY (`id`),
  UNIQUE (`ord`,`revision`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_settlement_terms` (
  `ord` VARCHAR(255) NOT NULL,
  `payload` LONGTEXT,
  PRIMARY KEY (`ord`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_shipment` (
  `id` VARCHAR(255) NOT NULL,
  `ord` VARCHAR(255),
  `lot` VARCHAR(255),
  `qty` BIGINT,
  `received` BIGINT DEFAULT 0,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_sku` (
  `id` VARCHAR(255) NOT NULL,
  `product` VARCHAR(255),
  `seller` VARCHAR(255),
  `name` VARCHAR(255),
  `origin` VARCHAR(255),
  `unit` VARCHAR(255),
  `pack` BIGINT,
  `price` BIGINT,
  `barcode` VARCHAR(255),
  `allergens` VARCHAR(255),
  `protein` BIGINT,
  `sodium` BIGINT,
  PRIMARY KEY (`id`),
  `barcode_unique` VARCHAR(255) GENERATED ALWAYS AS (CASE WHEN `barcode` = '' THEN NULL ELSE `barcode` END) STORED,
  UNIQUE (`seller`,`barcode_unique`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_staff` (
  `org` VARCHAR(255) NOT NULL,
  `member` BIGINT NOT NULL,
  `role` VARCHAR(255),
  PRIMARY KEY (`org`,`member`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_stock` (
  `org` VARCHAR(255) NOT NULL,
  `place` VARCHAR(255) NOT NULL,
  `lot` VARCHAR(255) NOT NULL,
  `qty` BIGINT,
  PRIMARY KEY (`org`,`place`,`lot`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_sub` (
  `id` VARCHAR(255) NOT NULL,
  `buyer` VARCHAR(255),
  `oldsku` VARCHAR(255),
  `newsku` VARCHAR(255),
  `allergens` VARCHAR(255),
  `state` VARCHAR(255),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_workflow_event` (
  `id` VARCHAR(255) NOT NULL,
  `org` VARCHAR(255),
  `ref` VARCHAR(255),
  `member` BIGINT,
  `kind` VARCHAR(255),
  `details` LONGTEXT,
  `created` VARCHAR(255),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

ALTER TABLE `b2b_staff` ADD CONSTRAINT `fk_b2b_staff_org` FOREIGN KEY (`org`) REFERENCES `b2b_org` (`id`);

ALTER TABLE `b2b_staff` ADD CONSTRAINT `fk_b2b_staff_member` FOREIGN KEY (`member`) REFERENCES `members` (`id`);

ALTER TABLE `b2b_place` ADD CONSTRAINT `fk_b2b_place_org` FOREIGN KEY (`org`) REFERENCES `b2b_org` (`id`);

ALTER TABLE `b2b_sku` ADD CONSTRAINT `fk_b2b_sku_seller` FOREIGN KEY (`seller`) REFERENCES `b2b_org` (`id`);

ALTER TABLE `b2b_lot` ADD CONSTRAINT `fk_b2b_lot_sku` FOREIGN KEY (`sku`) REFERENCES `b2b_sku` (`id`);

ALTER TABLE `b2b_orders` ADD CONSTRAINT `fk_b2b_orders_buyer` FOREIGN KEY (`buyer`) REFERENCES `b2b_org` (`id`);

ALTER TABLE `b2b_orders` ADD CONSTRAINT `fk_b2b_orders_seller` FOREIGN KEY (`seller`) REFERENCES `b2b_org` (`id`);

ALTER TABLE `b2b_orders` ADD CONSTRAINT `fk_b2b_orders_sku` FOREIGN KEY (`sku`) REFERENCES `b2b_sku` (`id`);

ALTER TABLE `b2b_stock` ADD CONSTRAINT `fk_b2b_stock_org` FOREIGN KEY (`org`) REFERENCES `b2b_org` (`id`);

ALTER TABLE `b2b_stock` ADD CONSTRAINT `fk_b2b_stock_place` FOREIGN KEY (`place`) REFERENCES `b2b_place` (`id`);

ALTER TABLE `b2b_stock` ADD CONSTRAINT `fk_b2b_stock_lot` FOREIGN KEY (`lot`) REFERENCES `b2b_lot` (`id`);

ALTER TABLE `b2b_shipment` ADD CONSTRAINT `fk_b2b_shipment_ord` FOREIGN KEY (`ord`) REFERENCES `b2b_orders` (`id`);

ALTER TABLE `b2b_shipment` ADD CONSTRAINT `fk_b2b_shipment_lot` FOREIGN KEY (`lot`) REFERENCES `b2b_lot` (`id`);

ALTER TABLE `b2b_ledger` ADD CONSTRAINT `fk_b2b_ledger_ord` FOREIGN KEY (`ord`) REFERENCES `b2b_orders` (`id`);

ALTER TABLE `b2b_pg_payment` ADD CONSTRAINT `fk_b2b_pg_payment_ord` FOREIGN KEY (`ord`) REFERENCES `b2b_orders` (`id`);

INSERT INTO b2b_business_schema(version) VALUES(1);
