CREATE TABLE b2b_partner_goal (
    org VARCHAR(255) NOT NULL,
    counterparty VARCHAR(255) NOT NULL,
    period_kind VARCHAR(7) NOT NULL,
    period_start CHAR(10) NOT NULL,
    side VARCHAR(4) NOT NULL,
    amount BIGINT NOT NULL,
    PRIMARY KEY (org, counterparty, period_kind, period_start, side)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE b2b_order_freshness (
    ord VARCHAR(255) PRIMARY KEY,
    min_days INT NOT NULL,
    agreed TINYINT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE b2b_order_inspection (
    ord VARCHAR(255) PRIMARY KEY,
    quality_ok TINYINT,
    product_ok TINYINT,
    spec_ok TINYINT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE b2b_order_review (
    ord VARCHAR(255) PRIMARY KEY,
    quality TINYINT NOT NULL,
    freshness TINYINT NOT NULL,
    delivery TINYINT NOT NULL,
    accuracy TINYINT NOT NULL,
    response TINYINT NOT NULL,
    resolution TINYINT NOT NULL,
    issue VARCHAR(20) NOT NULL,
    opinion TEXT NOT NULL,
    created VARCHAR(64) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE b2b_order_review_reply (
    ord VARCHAR(255) PRIMARY KEY,
    reply TEXT NOT NULL,
    created VARCHAR(64) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE b2b_claim_deadline (
    claim_id VARCHAR(255) PRIMARY KEY,
    due_day CHAR(10) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE b2b_claim_completion (
    claim_id VARCHAR(255) PRIMARY KEY,
    completed_at VARCHAR(64) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
