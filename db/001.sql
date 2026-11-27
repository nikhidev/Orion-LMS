CREATE TABLE IF NOT EXISTS accounts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text UNIQUE NOT NULL,
 password_hash text NOT NULL, role text NOT NULL CHECK (role IN ('learner','instructor','author','assessor','admin'))
);
CREATE TABLE IF NOT EXISTS sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid NOT NULL REFERENCES accounts,
 token_hash text UNIQUE NOT NULL, expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS courses (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES accounts,
 title text NOT NULL, summary text NOT NULL, published boolean NOT NULL DEFAULT false,
 price_cents integer NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
 prerequisite_id uuid REFERENCES courses, deadline timestamptz, CHECK (id <> prerequisite_id)
);
CREATE TABLE IF NOT EXISTS topics (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), course_id uuid NOT NULL REFERENCES courses,
 title text NOT NULL, position integer NOT NULL CHECK (position > 0), UNIQUE(course_id,position)
);
CREATE TABLE IF NOT EXISTS lessons (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), topic_id uuid NOT NULL REFERENCES topics,
 title text NOT NULL, body text NOT NULL, position integer NOT NULL CHECK (position > 0), video_url text,
 UNIQUE(topic_id,position)
);
CREATE TABLE IF NOT EXISTS enrollments (
 learner_id uuid REFERENCES accounts, course_id uuid REFERENCES courses, enrolled_at timestamptz DEFAULT now(),
 PRIMARY KEY(learner_id,course_id)
);
CREATE TABLE IF NOT EXISTS progress (
 learner_id uuid REFERENCES accounts, lesson_id uuid REFERENCES lessons, completed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(learner_id,lesson_id)
);
CREATE TABLE IF NOT EXISTS assessment_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), course_id uuid NOT NULL REFERENCES courses,
 version integer NOT NULL CHECK(version > 0), question text NOT NULL, options jsonb NOT NULL CHECK(jsonb_typeof(options) = 'array'),
 correct_index integer NOT NULL CHECK(correct_index >= 0 AND correct_index < jsonb_array_length(options)),
 attempt_limit integer NOT NULL CHECK(attempt_limit BETWEEN 1 AND 20), UNIQUE(course_id,version)
);
CREATE TABLE IF NOT EXISTS attempts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), learner_id uuid NOT NULL REFERENCES accounts,
 assessment_id uuid NOT NULL REFERENCES assessment_versions, request_key uuid NOT NULL, answer integer NOT NULL,
 passed boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(learner_id,assessment_id,request_key)
);
CREATE TABLE IF NOT EXISTS assignments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), course_id uuid NOT NULL REFERENCES courses,
 title text NOT NULL, prompt text NOT NULL, deadline timestamptz
);
CREATE TABLE IF NOT EXISTS submissions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), assignment_id uuid NOT NULL REFERENCES assignments,
 learner_id uuid NOT NULL REFERENCES accounts, response text NOT NULL, file_key uuid, state text NOT NULL DEFAULT 'submitted'
 CHECK(state IN ('submitted','graded')), rubric jsonb, score integer CHECK(score BETWEEN 0 AND 100), feedback text,
 UNIQUE(assignment_id,learner_id)
);
CREATE TABLE IF NOT EXISTS certificates (
 id uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(), learner_id uuid REFERENCES accounts, course_id uuid REFERENCES courses,
 issued_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(learner_id,course_id)
);
CREATE TABLE IF NOT EXISTS audit_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, course_id uuid REFERENCES courses,
 actor_id uuid NOT NULL REFERENCES accounts, action text NOT NULL, detail jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS notifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid NOT NULL REFERENCES accounts,
 subject text NOT NULL, body text NOT NULL, read_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), notification_id uuid UNIQUE NOT NULL REFERENCES notifications,
 delivered_at timestamptz, attempts integer NOT NULL DEFAULT 0, error text
);
CREATE TABLE IF NOT EXISTS payments (
 event_id uuid PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts, course_id uuid NOT NULL REFERENCES courses,
 amount integer NOT NULL CHECK(amount > 0), received_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS objects (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), learner_id uuid NOT NULL REFERENCES accounts, name text NOT NULL,
 media_type text NOT NULL, contents bytea NOT NULL CHECK(octet_length(contents) <= 1048576)
);
CREATE INDEX IF NOT EXISTS attempts_learner_version ON attempts(learner_id,assessment_id,created_at);
CREATE INDEX IF NOT EXISTS enrollments_course ON enrollments(course_id,learner_id);
CREATE INDEX IF NOT EXISTS notifications_account ON notifications(account_id,created_at DESC);
