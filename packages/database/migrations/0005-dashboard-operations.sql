-- 0005 — Dashboard operations: durable activity feed and approval inbox
-- (Person 3). Scoped by application_id; project slug resolves in the API.

CREATE TABLE IF NOT EXISTS dashboard_activity (
    id                TEXT PRIMARY KEY,
    application_id    TEXT NOT NULL REFERENCES applications(id),
    at_ms             BIGINT NOT NULL,
    action            TEXT NOT NULL,
    idempotency_key   TEXT NOT NULL,
    decision          TEXT NOT NULL
                        CHECK (decision IN ('ALLOW', 'BLOCK', 'NEEDS_APPROVAL')),
    approval_id       TEXT,
    intent_hash       TEXT,
    policy_hash       TEXT,
    receipt_id        TEXT,
    capability_id     TEXT,
    status            TEXT,
    product_status    TEXT,
    violations        JSONB NOT NULL DEFAULT '[]'::jsonb,
    decision_receipt  JSONB,
    proof             JSONB,
    payload           JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS dashboard_activity_app_at_idx
    ON dashboard_activity (application_id, at_ms DESC);

CREATE INDEX IF NOT EXISTS dashboard_activity_app_decision_idx
    ON dashboard_activity (application_id, decision, at_ms DESC);

CREATE UNIQUE INDEX IF NOT EXISTS dashboard_activity_app_idem_idx
    ON dashboard_activity (application_id, idempotency_key);

CREATE TABLE IF NOT EXISTS dashboard_approvals (
    approval_id       TEXT NOT NULL,
    application_id    TEXT NOT NULL REFERENCES applications(id),
    status            TEXT NOT NULL
                        CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'STALE')),
    revision          INTEGER NOT NULL DEFAULT 1,
    action            JSONB NOT NULL,
    mandate_hash      TEXT NOT NULL,
    matched_rule_ids  JSONB NOT NULL DEFAULT '[]'::jsonb,
    requested_at_ms   BIGINT NOT NULL,
    decided_by        TEXT,
    decided_at_ms     BIGINT,
    expires_at_ms     BIGINT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (application_id, approval_id)
);

CREATE INDEX IF NOT EXISTS dashboard_approvals_app_status_idx
    ON dashboard_approvals (application_id, status, requested_at_ms DESC);

INSERT INTO applied_migrations (ordinal, label) VALUES (5, 'dashboard-operations')
    ON CONFLICT (ordinal) DO NOTHING;
