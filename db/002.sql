CREATE TABLE course_reviewers (
 course_id uuid REFERENCES courses, assessor_id uuid REFERENCES accounts,
 PRIMARY KEY(course_id,assessor_id)
);
ALTER TABLE submissions ADD CONSTRAINT submissions_file_fk FOREIGN KEY(file_key) REFERENCES objects(id);
