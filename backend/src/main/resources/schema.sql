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

