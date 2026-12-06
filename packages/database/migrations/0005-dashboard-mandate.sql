CREATE TABLE IF NOT EXISTS dashboard_mandate_drafts (
    application_id text PRIMARY KEY,
    revision uuid NOT NULL,
    definition jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS dashboard_mandate_publications (
    application_id text NOT NULL,
    version integer NOT NULL,
    actor_id text NOT NULL,
    PRIMARY KEY (application_id, version)
);

CREATE TABLE IF NOT EXISTS dashboard_sessions (
    token_hash text PRIMARY KEY,
    actor_id text NOT NULL,
    expires_at timestamptz NOT NULL
);

INSERT INTO applied_migrations (ordinal, label) VALUES (5, 'dashboard-mandate')
    ON CONFLICT (ordinal) DO NOTHING;
