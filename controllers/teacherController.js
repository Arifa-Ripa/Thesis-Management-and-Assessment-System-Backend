
const pool = require("../db");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");

const {
  encryptTemporaryPassword,
  decryptTemporaryPassword,
} = require("../utils/temporaryPassword");

const PASSWORD_ROUNDS = 12;
const SUST = "Shahjalal University of Science and Technology";

function generateTemporaryPassword() {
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
      message: "An account with this email already exists.",
    });
  }

  return res.status(500).json({
    message: "A server error occurred.",
  });
}

// GET /api/teachers?category=departmental
// GET /api/teachers?category=external
async function getTeachers(req, res) {
  const { category } = req.query;

  if (
    category &&
    !["faculty", "external"].includes(category)
  ) {
    return res.status(400).json({
      message: "Invalid teacher category.",
    });
  }

  try {
    const result = await pool.query(
      `
        SELECT
          t.teacher_id AS id,
          u.user_id AS "userId",
          u.full_name AS name,
          u.email,
          u.phone,
          u.account_type AS "accountType",
          t.teacher_category AS category,
          t.designation,
          t.department,
          t.university,
          u.password_changed AS "passwordChanged",
          CASE
            WHEN u.password_changed = FALSE
              THEN u.temporary_password_encrypted
            ELSE NULL
          END AS "temporaryPasswordEncrypted"
        FROM teachers t
        JOIN user_accounts u ON u.user_id = t.user_id
        WHERE ($1::VARCHAR IS NULL OR t.teacher_category = $1)
        ORDER BY t.teacher_id
      `,
      [category || null]
    );

    const teachers = result.rows.map((teacher) => {
      const {
        temporaryPasswordEncrypted,
        accountType,
        ...publicTeacher
      } = teacher;

      return {
        ...publicTeacher,
        role: accountType === "director" ? "Director" : "Teacher",
        temporaryPassword: teacher.passwordChanged
          ? null
          : decryptTemporaryPassword(temporaryPasswordEncrypted),
      };
    });

    res.json(teachers);
  } catch (error) {
    sendDatabaseError(res, error);
  }
}

// GET /api/teachers/counts
async function getTeacherCounts(req, res) {
  try {
    const result = await pool.query(`
      SELECT
        COUNT(*) FILTER (
          WHERE t.teacher_category = 'faculty'
            AND u.account_type = 'teacher'
        ) AS "teacherCount",
        COUNT(*) FILTER (
          WHERE u.account_type = 'director'
        ) AS "directorCount",
        COUNT(*) FILTER (
          WHERE t.teacher_category = 'external'
        ) AS "externalTeacherCount"
      FROM teachers t
      JOIN user_accounts u ON u.user_id = t.user_id
    `);

    res.json(result.rows[0]);
  } catch (error) {
    sendDatabaseError(res, error);
  }
}

// POST /api/teachers
// Creates a departmental teacher or director.
async function createTeacher(req, res) {
  return createTeacherAccount(req, res, "faculty");
}

// POST /api/teachers/external
async function createExternalTeacher(req, res) {
  return createTeacherAccount(req, res, "external");
}

async function createTeacherAccount(req, res, category) {
  const {
    name,
    email,
    phone,
    designation,
    department,
    university,
    role,
  } = req.body;

  if (
    !isValidText(name) ||
    !isValidText(email) ||
    !isValidText(phone) ||
    !isValidText(designation) ||
    !isValidText(department)
  ) {
    return res.status(400).json({
      message: "Please complete all required fields.",
    });
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return res.status(400).json({
      message: "Please enter a valid email address.",
    });
  }

  if (category === "external" && !isValidText(university)) {
    return res.status(400).json({
      message: "University is required for external teachers.",
    });
  }

  if (
    category === "faculty" &&
    role &&
    !["Teacher", "Director"].includes(role)
  ) {
    return res.status(400).json({
      message: "Invalid account role.",
    });
  }

  const accountType =
    category === "faculty" && role === "Director"
      ? "director"
      : "teacher";

  const actualUniversity =
    category === "faculty" ? SUST : university.trim();

  const temporaryPassword = generateTemporaryPassword();

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const passwordHash = await bcrypt.hash(
      temporaryPassword,
      PASSWORD_ROUNDS
    );

    const encryptedPassword =
      encryptTemporaryPassword(temporaryPassword);

    const userResult = await client.query(
      `
        INSERT INTO user_accounts (
          full_name,
          email,
          phone,
          password_hash,
          account_type,
          password_changed,
          temporary_password_encrypted,
          updated_at
        )
        VALUES ($1, $2, $3, $4, $5, FALSE, $6, CURRENT_TIMESTAMP)
        RETURNING user_id
      `,
      [
        name.trim(),
        email.trim().toLowerCase(),
        phone.trim(),
        passwordHash,
        accountType,
        encryptedPassword,
      ]
    );

    const userId = userResult.rows[0].user_id;

    const teacherResult = await client.query(
      `
        INSERT INTO teachers (
          user_id,
          teacher_category,
          designation,
          department,
          university
        )
        VALUES ($1, $2, $3, $4, $5)
        RETURNING teacher_id
      `,
      [
        userId,
        category,
        designation.trim(),
        department.trim(),
        actualUniversity,
      ]
    );

    await client.query("COMMIT");

    res.status(201).json({
      message: "Teacher account created successfully.",
      teacher: {
        id: teacherResult.rows[0].teacher_id,
        userId,
        name: name.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim(),
        designation: designation.trim(),
        department: department.trim(),
        university: actualUniversity,
        category,
        role: accountType === "director" ? "Director" : "Teacher",
        passwordChanged: false,
        temporaryPassword,
      },
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    sendDatabaseError(res, error);
  } finally {
    client.release();
  }
}

// PUT /api/teachers/:id
// Role and category cannot be changed here.
async function updateTeacher(req, res) {
  const teacherId = Number(req.params.id);
  const { name, email, phone, designation, department, university } =
    req.body;

  if (!Number.isInteger(teacherId) || teacherId < 1) {
    return res.status(400).json({
      message: "Invalid teacher ID.",
    });
  }

  if (
    !isValidText(name) ||
    !isValidText(email) ||
    !isValidText(phone) ||
    !isValidText(designation) ||
    !isValidText(department)
  ) {
    return res.status(400).json({
      message: "Please complete all required fields.",
    });
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return res.status(400).json({
      message: "Please enter a valid email address.",
    });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const existing = await client.query(
      `
        SELECT user_id, teacher_category
        FROM teachers
        WHERE teacher_id = $1
      `,
      [teacherId]
    );

    if (existing.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        message: "Teacher not found.",
      });
    }

    const teacher = existing.rows[0];

    if (
      teacher.teacher_category === "external" &&
      !isValidText(university)
    ) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        message: "University is required for external teachers.",
      });
    }

    const actualUniversity =
      teacher.teacher_category === "faculty"
        ? SUST
        : university.trim();

    await client.query(
      `
        UPDATE user_accounts
        SET full_name = $1,
            email = $2,
            phone = $3,
            updated_at = CURRENT_TIMESTAMP
        WHERE user_id = $4
      `,
      [
        name.trim(),
        email.trim().toLowerCase(),
        phone.trim(),
        teacher.user_id,
      ]
    );

    await client.query(
      `
        UPDATE teachers
        SET designation = $1,
            department = $2,
            university = $3,
            updated_at = CURRENT_TIMESTAMP
        WHERE teacher_id = $4
      `,
      [
        designation.trim(),
        department.trim(),
        actualUniversity,
        teacherId,
      ]
    );

    await client.query("COMMIT");

    res.json({
      message: "Teacher account updated successfully.",
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    sendDatabaseError(res, error);
  } finally {
    client.release();
  }
}

// PATCH /api/teachers/:id/reset-password
async function resetTeacherPassword(req, res) {
  const teacherId = Number(req.params.id);

  if (!Number.isInteger(teacherId) || teacherId < 1) {
    return res.status(400).json({
      message: "Invalid teacher ID.",
    });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const existing = await client.query(
      `
        SELECT user_id
        FROM teachers
        WHERE teacher_id = $1
      `,
      [teacherId]
    );

    if (existing.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        message: "Teacher not found.",
      });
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

// DELETE /api/teachers/:id
async function deleteTeacher(req, res) {
  const teacherId = Number(req.params.id);

  if (!Number.isInteger(teacherId) || teacherId < 1) {
    return res.status(400).json({
      message: "Invalid teacher ID.",
    });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const result = await client.query(
      `
        SELECT user_id
        FROM teachers
        WHERE teacher_id = $1
      `,
      [teacherId]
    );

    if (result.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        message: "Teacher not found.",
      });
    }

    const userId = result.rows[0].user_id;

    await client.query(
      "DELETE FROM teachers WHERE teacher_id = $1",
      [teacherId]
    );

    await client.query(
      "DELETE FROM user_accounts WHERE user_id = $1",
      [userId]
    );

    await client.query("COMMIT");

    res.json({
      message: "Teacher account deleted successfully.",
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    sendDatabaseError(res, error);
  } finally {
    client.release();
  }
}

module.exports = {
  getTeachers,
  getTeacherCounts,
  createTeacher,
  createExternalTeacher,
  updateTeacher,
  resetTeacherPassword,
  deleteTeacher,
};
