-- Additive checkout/installment/operations schema. Existing trading rows are unchanged.

CREATE TABLE `b2b_payment_plan` (
  `ord` VARCHAR(255) NOT NULL,
  `revision` BIGINT,
  `percent` BIGINT,
  `deposit_due` VARCHAR(255),
  `balance_due` VARCHAR(255),
  `total` BIGINT,
  `accepted` BIGINT DEFAULT 0,
  `accepted_by` BIGINT,
  `created` DOUBLE,
  PRIMARY KEY (`ord`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_checkout` (
  `id` VARCHAR(255) NOT NULL,
  `buyer` VARCHAR(255),
  `member` BIGINT,
  `pg_order` VARCHAR(255),
  `customer` VARCHAR(255),
  `amount` BIGINT,
  `state` VARCHAR(255),
  `payment_key` VARCHAR(255),
  `captured` BIGINT DEFAULT 0,
  `refunded` BIGINT DEFAULT 0,
  `lease` DOUBLE DEFAULT 0,
  `refund_target` BIGINT DEFAULT 0,
  `refund_started` DOUBLE DEFAULT 0,
  `refund_alloc` MEDIUMTEXT,
  `request_token` VARCHAR(255),
  `digest` VARCHAR(255),
  `created` DOUBLE,
  `updated` DOUBLE,
  `attempts` BIGINT DEFAULT 0,
  `next_retry` DOUBLE DEFAULT 0,
  `error` VARCHAR(255) DEFAULT '',
  PRIMARY KEY (`id`),
  UNIQUE (`member`,`request_token`),
  UNIQUE (`payment_key`),
  UNIQUE (`pg_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_checkout_allocation` (
  `checkout` VARCHAR(255) NOT NULL,
  `ord` VARCHAR(255) NOT NULL,
  `stage` VARCHAR(255),
  `amount` BIGINT,
  `refunded` BIGINT DEFAULT 0,
  PRIMARY KEY (`checkout`,`ord`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_checkout_lock` (
  `ord` VARCHAR(255) NOT NULL,
  `checkout` VARCHAR(255),
  PRIMARY KEY (`ord`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_checkout_order_state` (
  `ord` VARCHAR(255) NOT NULL,
  `captured` BIGINT DEFAULT 0,
  `refunded` BIGINT DEFAULT 0,
  `reserved` BIGINT DEFAULT 0,
  `cancel_requested` BIGINT DEFAULT 0,
  PRIMARY KEY (`ord`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_campaign_installment` (
  `campaign` VARCHAR(255) NOT NULL,
  `percent` BIGINT,
  `deposit_due` VARCHAR(255),
  `balance_due` VARCHAR(255),
  PRIMARY KEY (`campaign`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `b2b_operation_alert` (
  `id` VARCHAR(255) NOT NULL,
  `org` VARCHAR(255),
  `ref` VARCHAR(191),
  `kind` VARCHAR(64),
  `state` VARCHAR(255),
  `created` DOUBLE,
  `updated` DOUBLE,
  PRIMARY KEY (`id`),
  UNIQUE (`org`,`ref`,`kind`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

ALTER TABLE `b2b_payment_plan` ADD FOREIGN KEY (`ord`) REFERENCES `b2b_orders` (`id`);
ALTER TABLE `b2b_checkout` ADD FOREIGN KEY (`buyer`) REFERENCES `b2b_org` (`id`);
ALTER TABLE `b2b_checkout_allocation` ADD FOREIGN KEY (`checkout`) REFERENCES `b2b_checkout` (`id`), ADD FOREIGN KEY (`ord`) REFERENCES `b2b_orders` (`id`);
ALTER TABLE `b2b_checkout_lock` ADD FOREIGN KEY (`checkout`) REFERENCES `b2b_checkout` (`id`), ADD FOREIGN KEY (`ord`) REFERENCES `b2b_orders` (`id`);
ALTER TABLE `b2b_checkout_order_state` ADD FOREIGN KEY (`ord`) REFERENCES `b2b_orders` (`id`);
ALTER TABLE `b2b_campaign_installment` ADD FOREIGN KEY (`campaign`) REFERENCES `b2b_campaign` (`id`);
