
const pool = require("../../db");

// Convert a frontend session such as "21-22" to "2021-22".
function normalizeSessionName(value) {
  if (value === undefined || value === null) return null;

  const session = String(value).trim();

  if (/^\d{2}-\d{2}$/.test(session)) {
    return `20${session}`;
  }

  return session;
}

function getSessionStartYear(sessionName) {
  const match = String(sessionName).match(/^(\d{4})-\d{2,4}$/);

  if (!match) return null;

  return Number(match[1]);
}

function getDisplaySession(sessionName) {
  // "2021-22" becomes "21-22" for the existing UI.
  if (/^\d{4}-\d{2,4}$/.test(sessionName)) {
    return sessionName.slice(2);
  }

  return sessionName;
}

async function findSession(db, sessionInput) {
  const normalized = normalizeSessionName(sessionInput);

  if (!normalized) {
    const error = new Error("A thesis session is required.");
    error.status = 400;
    throw error;
  }

  const result = await db.query(
    `SELECT session_id, session_name
     FROM academic_sessions
     WHERE session_name = $1`,
    [normalized]
  );

  if (result.rows.length === 0) {
    const error = new Error(
      `Academic session "${normalized}" does not exist. Create it first.`
    );
    error.status = 404;
    throw error;
  }

  const session = result.rows[0];
  const startYear = getSessionStartYear(session.session_name);

  if (startYear === null) {
    const error = new Error(
      "The session name must use a format such as 2021-22."
    );
    error.status = 400;
    throw error;
  }

  return { ...session, startYear };
}

async function findStudentByRegistration(db, registrationNo) {
  const result = await db.query(
    `SELECT
        s.student_id,
        s.registration_no,
        u.full_name,
        u.email,
        a.session_name AS admission_session
     FROM students s
     JOIN user_accounts u ON u.user_id = s.user_id
     JOIN academic_sessions a
       ON a.session_id = s.academic_session_id
     WHERE LOWER(TRIM(s.registration_no)) = LOWER(TRIM($1))`,
    [registrationNo]
  );

  return result.rows[0] || null;
}

function requireRegistrationNo(value) {
  if (typeof value !== "string" || !value.trim()) {
    const error = new Error("Student registration number is required.");
    error.status = 400;
    throw error;
  }

  return value.trim();
}

// GET /api/enrollments/sessions
async function getSessions(req, res) {
  try {
    const result = await pool.query(
      `SELECT session_id, session_name
       FROM academic_sessions
       ORDER BY split_part(session_name, '-', 1)::INTEGER DESC`
    );

    return res.status(200).json({
      sessions: result.rows.map((session) => ({
        sessionId: session.session_id,
        sessionName: getDisplaySession(session.session_name),
        databaseSessionName: session.session_name,
      })),
    });
  } catch (error) {
    console.error("Get enrollment sessions error:", error);

    return res.status(500).json({
      message: "Failed to retrieve academic sessions.",
    });
  }
}

// GET /api/enrollments?session=21-22
// Returns students admitted in the selected session or an earlier session.


async function getEnrollments(req, res) {
  try {
    const session = await findSession(pool, req.query.session);

    const result = await pool.query(
      `SELECT
          s.student_id AS "studentId",
          u.full_name AS name,
          s.registration_no AS "registrationNo",
          u.email,
          admission.session_name AS "admissionSession",
          e.enrollment_id AS "enrollmentId",
          e.enrollment_type AS type,
          e.status
       FROM students s
       JOIN user_accounts u
         ON u.user_id = s.user_id
       JOIN academic_sessions admission
         ON admission.session_id = s.academic_session_id
       LEFT JOIN thesis_enrollments e
         ON e.student_id = s.student_id
        AND e.thesis_session_id = $1
       WHERE admission.session_id = $1
          OR e.enrollment_type = 'Drop'
       ORDER BY s.registration_no`,
      [session.session_id]
    );

    return res.status(200).json({
      thesisSession: getDisplaySession(session.session_name),
      students: result.rows.map((student) => ({
        ...student,
        admissionSession: getDisplaySession(
          student.admissionSession
        ),
        type: student.type || null,
        status: student.status || "Not Enrolled",
        isEnrolled: Boolean(student.enrollmentId),
      })),
    });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({
        message: error.message,
      });
    }

    console.error("Get enrollments error:", error);

    return res.status(500).json({
      message: "Failed to retrieve thesis enrollments.",
    });
  }
}



// GET /api/enrollments/students?session=21-22&search=2021831003
// Searches students from earlier admission sessions for Drop enrollment.
async function searchDropStudents(req, res) {
  try {
    const session = await findSession(pool, req.query.session);
    const search = String(req.query.search || "").trim();

    if (!search) {
      return res.status(200).json({ students: [] });
    }

    const result = await pool.query(
      `SELECT
          s.student_id AS "studentId",
          s.registration_no AS "registrationNo",
          u.full_name AS name,
          u.email,
          admission.session_name AS "admissionSession"
       FROM students s
       JOIN user_accounts u ON u.user_id = s.user_id
       JOIN academic_sessions admission
         ON admission.session_id = s.academic_session_id
       WHERE split_part(admission.session_name, '-', 1)::INTEGER < $1
         AND (
           s.registration_no ILIKE $2
           OR u.full_name ILIKE $2
           OR u.email ILIKE $2
         )
         AND NOT EXISTS (
           SELECT 1
           FROM thesis_enrollments e
           WHERE e.student_id = s.student_id
             AND e.thesis_session_id = $3
         )
       ORDER BY s.registration_no
       LIMIT 20`,
      [session.startYear, `%${search}%`, session.session_id]
    );

    return res.status(200).json({
      students: result.rows.map((student) => ({
        ...student,
        admissionSession: getDisplaySession(student.admissionSession),
      })),
    });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ message: error.message });
    }

    console.error("Search Drop students error:", error);

    return res.status(500).json({
      message: "Failed to search students.",
    });
  }
}

// POST /api/enrollments
// Body: { registrationNo, thesisSession, enrollmentType: "Regular" | "Drop" }
async function createEnrollment(req, res) {
  try {
    const registrationNo = requireRegistrationNo(req.body.registrationNo);
    const session = await findSession(pool, req.body.thesisSession);
    const enrollmentType = req.body.enrollmentType;

    if (!["Regular", "Drop"].includes(enrollmentType)) {
      return res.status(400).json({
        message: 'Enrollment type must be "Regular" or "Drop".',
      });
    }

    const student = await findStudentByRegistration(pool, registrationNo);

    if (!student) {
      return res.status(404).json({
        message: "No student found with that registration number.",
      });
    }

    const admissionYear = getSessionStartYear(student.admission_session);

    if (admissionYear === null) {
      return res.status(400).json({
        message: "The student's admission session has an invalid format.",
      });
    }

    if (
      enrollmentType === "Regular" &&
      admissionYear !== session.startYear
    ) {
      return res.status(400).json({
        message: "Regular enrollment is only allowed for students admitted in the same session.",
      });
    }

    if (
      enrollmentType === "Drop" &&
      admissionYear >= session.startYear
    ) {
      return res.status(400).json({
        message: "Drop enrollment is only allowed for students admitted in an earlier session.",
      });
    }

    const result = await pool.query(
      `INSERT INTO thesis_enrollments
         (student_id, thesis_session_id, enrollment_type)
       VALUES ($1, $2, $3)
       ON CONFLICT (student_id, thesis_session_id) DO NOTHING
       RETURNING enrollment_id, student_id, thesis_session_id,
                 enrollment_type, status, created_at`,
      [student.student_id, session.session_id, enrollmentType]
    );

    if (result.rows.length === 0) {
      return res.status(409).json({
        message: "This student is already enrolled in the selected thesis session.",
      });
    }

    return res.status(201).json({
      message: "Student enrolled successfully.",
      enrollment: result.rows[0],
    });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ message: error.message });
    }

    console.error("Create enrollment error:", error);

    return res.status(500).json({
      message: "Failed to enroll student.",
    });
  }
}

// POST /api/enrollments/drop
// Body: { registrationNos: ["2021831003", "2020831007"], thesisSession: "21-22" }
async function createDropEnrollments(req, res) {
  const client = await pool.connect();

  try {
    const { registrationNos, thesisSession } = req.body;

    if (!Array.isArray(registrationNos) || registrationNos.length === 0) {
      return res.status(400).json({
        message: "Provide at least one student registration number.",
      });
    }

    if (
      registrationNos.some(
        (registrationNo) =>
          typeof registrationNo !== "string" || !registrationNo.trim()
      )
    ) {
      return res.status(400).json({
        message: "Every registration number must be a non-empty string.",
      });
    }

    const uniqueRegistrationNos = [
      ...new Set(registrationNos.map((value) => value.trim())),
    ];

    const session = await findSession(pool, thesisSession);

    await client.query("BEGIN");

    const createdEnrollments = [];

    for (const registrationNo of uniqueRegistrationNos) {
      const student = await findStudentByRegistration(client, registrationNo);

      if (!student) {
        const error = new Error(
          `Student ${registrationNo} was not found. No enrollments were saved.`
        );
        error.status = 404;
        throw error;
      }

      const admissionYear = getSessionStartYear(student.admission_session);

      if (admissionYear === null || admissionYear >= session.startYear) {
        const error = new Error(
          `Student ${registrationNo} is not eligible for Drop enrollment.`
        );
        error.status = 400;
        throw error;
      }

      const result = await client.query(
        `INSERT INTO thesis_enrollments
           (student_id, thesis_session_id, enrollment_type)
         VALUES ($1, $2, 'Drop')
         ON CONFLICT (student_id, thesis_session_id) DO NOTHING
         RETURNING enrollment_id, student_id, thesis_session_id,
                   enrollment_type, status, created_at`,
        [student.student_id, session.session_id]
      );

      if (result.rows.length === 0) {
        const error = new Error(
          `Student ${registrationNo} is already enrolled. No enrollments were saved.`
        );
        error.status = 409;
        throw error;
      }

      createdEnrollments.push(result.rows[0]);
    }

    await client.query("COMMIT");

    return res.status(201).json({
      message: `${createdEnrollments.length} student(s) enrolled as Drop successfully.`,
      enrollments: createdEnrollments,
    });
  } catch (error) {
    await client.query("ROLLBACK");

    if (error.status) {
      return res.status(error.status).json({ message: error.message });
    }

    console.error("Create Drop enrollments error:", error);

    return res.status(500).json({
      message: "Failed to create Drop enrollments.",
    });
  } finally {
    client.release();
  }
}

module.exports = {
  getSessions,
  getEnrollments,
  searchDropStudents,
  createEnrollment,
  createDropEnrollments,
};
