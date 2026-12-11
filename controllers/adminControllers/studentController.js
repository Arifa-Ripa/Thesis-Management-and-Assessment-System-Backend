
const pool = require("../../db");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");

const {
  encryptTemporaryPassword,
  decryptTemporaryPassword,
} = require("../../utils/temporaryPassword");

const PASSWORD_ROUNDS = 12;

function generateTemporaryPassword() {
  // URL-safe, randomly generated password.
  return crypto.randomBytes(12).toString("base64url");
}

function isValidText(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isDuplicateError(error) {
  return error.code === "23505";
}

function sendDatabaseError(res, error) {
  console.error(error);

  if (isDuplicateError(error)) {
    return res.status(409).json({
      message:
        "This email or registration number already exists. Check the student details.",
    });
  }

  return res.status(500).json({
    message: "A server error occurred.",
  });
}

// GET /api/students/sessions
async function getSessions(req, res) {
  try {
    const result = await pool.query(`
      SELECT
        session_id AS id,
        session_name AS session
      FROM academic_sessions
      ORDER BY session_name DESC
    `);

    res.json(result.rows);
  } catch (error) {
    sendDatabaseError(res, error);
  }
}

// GET /api/students?session=2022-23
async function getStudents(req, res) {
  const { session } = req.query;

  if (!isValidText(session)) {
    return res.status(400).json({
      message: "Please select an academic session.",
    });
  }

  try {
    const result = await pool.query(
      `
      SELECT
        s.student_id AS id,
        u.user_id AS "userId",
        u.full_name AS name,
        s.registration_no AS "registrationNo",
        u.email,
        a.session_name AS session,
        u.password_changed AS "passwordChanged",
        CASE
          WHEN u.password_changed = FALSE
            THEN u.temporary_password_encrypted
          ELSE NULL
        END AS "temporaryPasswordEncrypted"
      FROM students s
      JOIN user_accounts u
        ON u.user_id = s.user_id
      JOIN academic_sessions a
        ON a.session_id = s.academic_session_id
      WHERE a.session_name = $1
        AND u.account_type = 'student'
      ORDER BY s.registration_no
      `,
      [session.trim()]
    );

    // Decrypt temporary passwords only while they are still valid
    // for administrative display.
    const students = result.rows.map((student) => {
      const {
        temporaryPasswordEncrypted,
        ...publicStudent
      } = student;

      return {
        ...publicStudent,
        temporaryPassword: student.passwordChanged
          ? null
          : decryptTemporaryPassword(temporaryPasswordEncrypted),
      };
    });

    res.json(students);
  } catch (error) {
    sendDatabaseError(res, error);
  }
}

// POST /api/students
// Body: { session: "2022-23", students: [...] }
//
// Every newly created student is automatically enrolled as Regular
// in the thesis session matching their admission session.
async function createStudents(req, res) {
  const { session, students } = req.body;

  if (!isValidText(session)) {
    return res.status(400).json({
      message: "Please select an academic session.",
    });
  }

  if (
    !Array.isArray(students) ||
    students.length < 1 ||
    students.length > 200
  ) {
    return res.status(400).json({
      message: "Add between 1 and 200 students at a time.",
    });
  }

  for (const student of students) {
    if (
      !isValidText(student.name) ||
      !isValidText(student.registrationNo) ||
      !isValidText(student.email) ||
      !isValidText(student.temporaryPassword)
    ) {
      return res.status(400).json({
        message:
          "Every student must have a name, registration number, email, and temporary password.",
      });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(student.email.trim())) {
      return res.status(400).json({
        message: `Invalid email address: ${student.email}`,
      });
    }
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const sessionResult = await client.query(
      `SELECT session_id
       FROM academic_sessions
       WHERE session_name = $1`,
      [session.trim()]
    );

    if (sessionResult.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        message: "The selected academic session does not exist.",
      });
    }

    const sessionId = sessionResult.rows[0].session_id;
    const createdStudents = [];

    for (const student of students) {
      const name = student.name.trim();
      const registrationNo = student.registrationNo.trim();
      const email = student.email.trim().toLowerCase();
      const temporaryPassword = student.temporaryPassword;

      const passwordHash = await bcrypt.hash(
        temporaryPassword,
        PASSWORD_ROUNDS
      );

      const encryptedTemporaryPassword =
        encryptTemporaryPassword(temporaryPassword);

      // 1. Create the login account.
      const userResult = await client.query(
        `
        INSERT INTO user_accounts (
          full_name,
          email,
          password_hash,
          account_type,
          password_changed,
          temporary_password_encrypted,
          updated_at
        )
        VALUES ($1, $2, $3, 'student', FALSE, $4, CURRENT_TIMESTAMP)
        RETURNING user_id
        `,
        [
          name,
          email,
          passwordHash,
          encryptedTemporaryPassword,
        ]
      );

      const userId = userResult.rows[0].user_id;

      // 2. Create the student profile.
      const studentResult = await client.query(
        `
        INSERT INTO students (
          user_id,
          registration_no,
          academic_session_id
        )
        VALUES ($1, $2, $3)
        RETURNING student_id
        `,
        [userId, registrationNo, sessionId]
      );

      const studentId = studentResult.rows[0].student_id;

      // 3. Automatically enroll this student as Regular.
      // The admission session and thesis session are the same here.
      await client.query(
        `
        INSERT INTO thesis_enrollments (
          student_id,
          thesis_session_id,
          enrollment_type
        )
        VALUES ($1, $2, 'Regular')
        `,
        [studentId, sessionId]
      );

      createdStudents.push({
        id: studentId,
        userId,
        name,
        registrationNo,
        email,
        session: session.trim(),
        enrollmentType: "Regular",
        enrollmentStatus: "Enrolled",
        passwordChanged: false,
        temporaryPassword,
      });
    }

    // All three records are saved together.
    await client.query("COMMIT");

    // The temporary password is returned so the admin can see it
    // and export it. It is not stored as plaintext in the database.
    res.status(201).json({
      message: `${createdStudents.length} student account(s) created and automatically enrolled as Regular successfully.`,
      students: createdStudents,
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    sendDatabaseError(res, error);
  } finally {
    client.release();
  }
}

// PUT /api/students/:id
async function updateStudent(req, res) {
  const studentId = Number(req.params.id);
  const { name, registrationNo, email } = req.body;

  if (!Number.isInteger(studentId) || studentId < 1) {
    return res.status(400).json({ message: "Invalid student ID." });
  }

  if (
    !isValidText(name) ||
    !isValidText(registrationNo) ||
    !isValidText(email)
  ) {
    return res.status(400).json({
      message: "Name, registration number, and email are required.",
    });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const result = await client.query(
      `
      UPDATE students s
      SET registration_no = $1
      FROM user_accounts u
      WHERE s.student_id = $2
        AND s.user_id = u.user_id
        AND u.account_type = 'student'
      RETURNING s.user_id
      `,
      [registrationNo.trim(), studentId]
    );

    if (result.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ message: "Student not found." });
    }

    await client.query(
      `
      UPDATE user_accounts
      SET full_name = $1,
          email = $2,
          updated_at = CURRENT_TIMESTAMP
      WHERE user_id = $3
      `,
      [name.trim(), email.trim().toLowerCase(), result.rows[0].user_id]
    );

    await client.query("COMMIT");

    res.json({ message: "Student account updated successfully." });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    sendDatabaseError(res, error);
  } finally {
    client.release();
  }
}

// POST /api/students/:id/reset-password
async function resetStudentPassword(req, res) {
  const studentId = Number(req.params.id);

  if (!Number.isInteger(studentId) || studentId < 1) {
    return res.status(400).json({ message: "Invalid student ID." });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const existing = await client.query(
      `
      SELECT u.user_id
      FROM students s
      JOIN user_accounts u ON u.user_id = s.user_id
      WHERE s.student_id = $1
        AND u.account_type = 'student'
      `,
      [studentId]
    );

    if (existing.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ message: "Student not found." });
    }

    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await bcrypt.hash(
      temporaryPassword,
      PASSWORD_ROUNDS
    );
    const encryptedPassword =
      encryptTemporaryPassword(temporaryPassword);

    await client.query(
      `
      UPDATE user_accounts
      SET password_hash = $1,
          temporary_password_encrypted = $2,
          password_changed = FALSE,
          updated_at = CURRENT_TIMESTAMP
      WHERE user_id = $3
      `,
      [
        passwordHash,
        encryptedPassword,
        existing.rows[0].user_id,
      ]
    );

    await client.query("COMMIT");

    res.json({
      message: "Temporary password reset successfully.",
      temporaryPassword,
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    sendDatabaseError(res, error);
  } finally {
    client.release();
  }
}

// DELETE /api/students/:id
async function deleteStudent(req, res) {
  const studentId = Number(req.params.id);

  if (!Number.isInteger(studentId) || studentId < 1) {
    return res.status(400).json({ message: "Invalid student ID." });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const result = await client.query(
      `
      SELECT user_id
      FROM students
      WHERE student_id = $1
      `,
      [studentId]
    );

    if (result.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ message: "Student not found." });
    }

    const userId = result.rows[0].user_id;

    await client.query(
      `DELETE FROM students WHERE student_id = $1`,
      [studentId]
    );

    await client.query(
      `DELETE FROM user_accounts WHERE user_id = $1`,
      [userId]
    );

    await client.query("COMMIT");

    res.json({ message: "Student account deleted successfully." });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    sendDatabaseError(res, error);
  } finally {
    client.release();
  }
}

// This function must only be called after authenticating the student.
// req.user.user_id must come from the verified login token.
async function changeOwnPassword(req, res) {
  const userId = req.user?.user_id;
  const { currentPassword, newPassword } = req.body;

  if (!userId) {
    return res.status(401).json({ message: "Please log in first." });
  }

  if (
    typeof currentPassword !== "string" ||
    typeof newPassword !== "string" ||
    newPassword.length < 8
  ) {
    return res.status(400).json({
      message: "Enter your current password and a new password of at least 8 characters.",
    });
  }

  try {
    const result = await pool.query(
      `
      SELECT password_hash
      FROM user_accounts
      WHERE user_id = $1
        AND account_type = 'student'
      `,
      [userId]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ message: "Student account not found." });
    }

    const matches = await bcrypt.compare(
      currentPassword,
      result.rows[0].password_hash
    );

    if (!matches) {
      return res.status(400).json({
        message: "Your current password is incorrect.",
      });
    }

    const newHash = await bcrypt.hash(newPassword, PASSWORD_ROUNDS);

    await pool.query(
      `
      UPDATE user_accounts
      SET password_hash = $1,
          password_changed = TRUE,
          temporary_password_encrypted = NULL,
          updated_at = CURRENT_TIMESTAMP
      WHERE user_id = $2
        AND account_type = 'student'
      `,
      [newHash, userId]
    );

    res.json({
      message: "Password changed successfully.",
    });
  } catch (error) {
    sendDatabaseError(res, error);
  }
}

module.exports = {
  getSessions,
  getStudents,
  createStudents,
  updateStudent,
  resetStudentPassword,
  deleteStudent,
  changeOwnPassword,
};
