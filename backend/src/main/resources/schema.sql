CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(255) PRIMARY KEY,
    email VARCHAR(255),
    name VARCHAR(255),
    college VARCHAR(255)
);

CREATE TABLE IF NOT EXISTS assessments (
    id SERIAL PRIMARY KEY,
    title VARCHAR(255),
    type VARCHAR(50),
    duration INTEGER,
    schedule VARCHAR(255),
    description TEXT,
    college VARCHAR(255),
    date VARCHAR(255)
);

CREATE TABLE IF NOT EXISTS user_attempts (
    id SERIAL PRIMARY KEY,
    user_id VARCHAR(255) REFERENCES users(id),
    assessment_id INTEGER REFERENCES assessments(id),
    score INTEGER NOT NULL,
    right_answers INTEGER NOT NULL,
    wrong_answers INTEGER NOT NULL,
    attempt_date TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS questions (
    id SERIAL PRIMARY KEY,
    assessment_id INTEGER REFERENCES assessments(id) ON DELETE CASCADE,
    section VARCHAR(100) NOT NULL DEFAULT 'General',
    text TEXT NOT NULL,
    option_a TEXT NOT NULL,
    option_b TEXT NOT NULL,
    option_c TEXT NOT NULL,
    option_d TEXT NOT NULL,
    correct_answer CHAR(1) NOT NULL,
    difficulty VARCHAR(20) NOT NULL DEFAULT 'Medium'
);

-- Exam programs: roster-gated exam folders (e.g. ITCA). Created by admins, not hardcoded.
-- A program's exams are the assessments whose target college equals the program code.
CREATE TABLE IF NOT EXISTS exam_programs (
    code VARCHAR(30) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    roll_pattern VARCHAR(255),
    roll_example VARCHAR(50),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Students eligible for a program (imported by an admin from a spreadsheet).
CREATE TABLE IF NOT EXISTS program_students (
    program_code VARCHAR(30) NOT NULL REFERENCES exam_programs(code) ON DELETE CASCADE,
    roll_number VARCHAR(30) NOT NULL,
    name VARCHAR(255) NOT NULL,
    email VARCHAR(255),
    branch VARCHAR(255),
    year VARCHAR(50),
    batch VARCHAR(50),
    imported_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (program_code, roll_number)
);

-- Per program: one portal account per roll number and one roll number per portal account.
CREATE TABLE IF NOT EXISTS program_registrations (
    program_code VARCHAR(30) NOT NULL,
    roll_number VARCHAR(30) NOT NULL,
    user_id VARCHAR(255) NOT NULL,
    entered_name VARCHAR(255) NOT NULL,
    registered_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (program_code, roll_number),
    UNIQUE (program_code, user_id),
    FOREIGN KEY (program_code, roll_number) REFERENCES program_students(program_code, roll_number) ON DELETE CASCADE
);

-- Exam hall sessions: a registered student "enters" the hall with roll number + name + a verified college
-- email to see and start its exams, and can leave it again. One row per (program, portal account).
CREATE TABLE IF NOT EXISTS program_hall_access (
    program_code VARCHAR(30) NOT NULL,
    user_id VARCHAR(255) NOT NULL,
    roll_number VARCHAR(30) NOT NULL,
    verified_email VARCHAR(255),
    is_open BOOLEAN NOT NULL DEFAULT FALSE,
    opened_at TIMESTAMP,
    closed_at TIMESTAMP,
    PRIMARY KEY (program_code, user_id),
    FOREIGN KEY (program_code, roll_number) REFERENCES program_students(program_code, roll_number) ON DELETE CASCADE
);

-- People (by email) who may view a program's roster, registrations, results and download reports.
CREATE TABLE IF NOT EXISTS program_coordinators (
    program_code VARCHAR(30) NOT NULL REFERENCES exam_programs(code) ON DELETE CASCADE,
    email VARCHAR(255) NOT NULL,
    added_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (program_code, email)
);

-- Other spellings of a student's name seen in earlier roster imports (accepted when entering the hall).
CREATE TABLE IF NOT EXISTS program_student_aliases (
    program_code VARCHAR(30) NOT NULL,
    roll_number VARCHAR(30) NOT NULL,
    name VARCHAR(255) NOT NULL,
    PRIMARY KEY (program_code, roll_number, name),
    FOREIGN KEY (program_code, roll_number) REFERENCES program_students(program_code, roll_number) ON DELETE CASCADE
);


-- Per-exam rules (camera proctoring, fullscreen lockdown, per-question cooldown, solutions after submit).
-- No row = defaults; see ExamSettings in the backend.
CREATE TABLE IF NOT EXISTS assessment_settings (
    assessment_id INTEGER PRIMARY KEY REFERENCES assessments(id) ON DELETE CASCADE,
    camera_proctoring BOOLEAN NOT NULL DEFAULT TRUE,
    fullscreen_lockdown BOOLEAN NOT NULL DEFAULT TRUE,
    min_seconds_per_question INTEGER NOT NULL DEFAULT 5,
    show_solutions BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Optional step-by-step solution per question (the upload sheet's "Solution" column).
CREATE TABLE IF NOT EXISTS question_solutions (
    question_id INTEGER PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE,
    solution TEXT NOT NULL
);

-- What the student chose for each question of an attempt (NULL = unanswered). Powers the analysis report.
CREATE TABLE IF NOT EXISTS attempt_answers (
    attempt_id INTEGER NOT NULL REFERENCES user_attempts(id) ON DELETE CASCADE,
    question_id INTEGER NOT NULL,
    selected_answer CHAR(1),
    PRIMARY KEY (attempt_id, question_id)
);

-- v4: per-exam scoring. No row = 10 marks per correct answer, no negative marking.
CREATE TABLE IF NOT EXISTS exam_scoring (
    assessment_id INTEGER PRIMARY KEY REFERENCES assessments(id) ON DELETE CASCADE,
    marks_per_correct NUMERIC(6,2) NOT NULL,
    negative_marks_per_wrong NUMERIC(6,2) NOT NULL DEFAULT 0,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- v4: roster entries with testing access (e.g. staff checking an exam): they may open the program's exams at
-- any time and attempt them again; their attempts are left out of reports, rank analysis and the top 10.
CREATE TABLE IF NOT EXISTS program_testers (
    program_code VARCHAR(30) NOT NULL,
    roll_number VARCHAR(30) NOT NULL,
    added_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (program_code, roll_number),
    FOREIGN KEY (program_code, roll_number) REFERENCES program_students(program_code, roll_number) ON DELETE CASCADE
);
