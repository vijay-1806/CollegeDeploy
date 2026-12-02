CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY, owner text NOT NULL, login text NOT NULL,
  role text NOT NULL CHECK (role IN ('student','faculty','admin')),
  expires timestamptz NOT NULL DEFAULT now() + interval '8 hours'
);
CREATE TABLE IF NOT EXISTS projects (
  id uuid PRIMARY KEY, owner text NOT NULL, slug text NOT NULL UNIQUE,
  repo text NOT NULL, branch text NOT NULL, template text NOT NULL DEFAULT 'spring-postgres',
  analysis jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS deployments (
  id uuid PRIMARY KEY, project_id uuid NOT NULL REFERENCES projects(id),
  slug text NOT NULL UNIQUE, status text NOT NULL DEFAULT 'queued',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS deployment_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  deployment_id uuid NOT NULL REFERENCES deployments(id),
  step text NOT NULL, status text NOT NULL, message text NOT NULL,
  timestamp timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_by_deployment ON deployment_events(deployment_id,id);
