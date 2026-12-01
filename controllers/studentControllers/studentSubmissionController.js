
const pool = require('../../db');

const MEMBER_LIMIT = 10;

// =========================================
// HELPERS
// =========================================

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeMembers(value, requireCgpa = false) {
  if (!Array.isArray(value)) return null;
  if (value.length < 1 || value.length > MEMBER_LIMIT) return null;

  const members = value.map((member) => {
    const rawCgpa = member?.cgpa;

    const hasCgpa =
      rawCgpa !== '' &&
      rawCgpa !== undefined &&
      rawCgpa !== null;

    return {
      name: cleanText(member?.name),

      registration: cleanText(
        member?.registration ?? member?.registrationNo
      ),

      ...(requireCgpa || hasCgpa
        ? { cgpa: hasCgpa ? Number(rawCgpa) : NaN }
        : {}),
    };
  });

  if (members.some((member) => !member.name || !member.registration)) {
    return null;
  }

  if (
    members.some(
      (member) =>
        member.name.length > 150 ||
        member.registration.length > 50
    )
  ) {
    return null;
  }

  if (
    members.some(
      (member) =>
        Object.hasOwn(member, 'cgpa') &&
        (!Number.isFinite(member.cgpa) ||
          member.cgpa < 0 ||
          member.cgpa > 4)
    )
  ) {
    return null;
  }

  const registrations = members.map((member) =>
    member.registration.toLowerCase()
  );

  if (new Set(registrations).size !== registrations.length) {
    return null;
  }

  return members;
}

function validHttpUrl(value) {
  try {
    const url = new URL(value);

    return (
      url.protocol === 'http:' ||
      url.protocol === 'https:'
    );
  } catch {
    return false;
  }
}

function toApiSubmission(row) {
  return {
    id: row.submission_id,
    type: row.submission_type,
    academicSessionId: row.academic_session_id,
    thesisTitle: row.thesis_title,
    researchArea: row.research_area || '',
    preferredSupervisor: row.preferred_supervisor || '',
    cgpa: row.cgpa === null ? null : Number(row.cgpa),
    teamMembers: row.team_members || [],
    documentLink: row.document_link,
    reviewStatus: row.review_status,
    submittedAt: row.submitted_at,
    updatedAt: row.updated_at,
  };
}

function getAuthenticatedUserId(req) {
  return (
    req.user?.user_id ??
    req.user?.userId ??
    req.user?.id ??
    null
  );
}

// =========================================
// CHECK STUDENT ACCOUNT
// =========================================

async function ensureStudentAccount(userId) {
  const result = await pool.query(
    `
    SELECT
        user_id::text AS user_id,
        account_type

    FROM user_accounts

    WHERE user_id::text = $1

    LIMIT 1
    `,
    [String(userId)]
  );

  if (!result.rowCount) {
    const error = new Error(
      'The logged-in account was not found. Please log out and log in again.'
    );

    error.status = 401;
    throw error;
  }

  const accountType = String(
    result.rows[0].account_type || ''
  ).toLowerCase();

  if (!accountType.includes('student')) {
    const error = new Error(
      'Only student accounts can submit thesis documents.'
    );

    error.status = 403;
    throw error;
  }
}

// =========================================
// GET STUDENT SUBMISSIONS
// =========================================

async function getStudentSubmissions(req, res) {
  try {
    const userId = getAuthenticatedUserId(req);

    if (userId === null || userId === '') {
      return res.status(401).json({
        message: 'User ID is missing from the login token.',
      });
    }

    await ensureStudentAccount(userId);

    const result = await pool.query(
      `
      SELECT
          submission_id,
          submission_type,
          thesis_title,
          research_area,
          preferred_supervisor,
          cgpa,
          team_members,
          document_link,
          review_status,
          submitted_at,
          updated_at

      FROM thesis_submissions

      WHERE student_user_id::text = $1

      ORDER BY submitted_at DESC
      `,
      [String(userId)]
    );

    return res.json({
      submissions: result.rows.map(toApiSubmission),
    });

  } catch (error) {
    console.error('Get student submissions failed:', error);

    return res.status(error.status || 500).json({
      message: error.message || 'Could not load submissions.',
    });
  }
}

// =========================================
// GET AVAILABLE SUPERVISORS
// =========================================

async function getAvailableSupervisors(req, res) {
  try {
    const userId = getAuthenticatedUserId(req);

    if (userId === null || userId === '') {
      return res.status(401).json({
        message: 'Please log in again.',
      });
    }

    const result = await pool.query(
      `
      SELECT DISTINCT
          t.teacher_id,
          ua.full_name,
          t.designation,
          tc.academic_session_id

      FROM students s

      JOIN thesis_committees tc
          ON tc.academic_session_id = s.academic_session_id

      JOIN thesis_committee_members tcm
          ON tcm.committee_id = tc.committee_id

      JOIN teachers t
          ON t.teacher_id = tcm.teacher_id

      JOIN user_accounts ua
          ON ua.user_id = t.user_id

      WHERE s.user_id::text = $1
        AND LOWER(tc.department) = LOWER(t.department)

      ORDER BY ua.full_name
      `,
      [String(userId)]
    );

    return res.status(200).json({
      supervisors: result.rows,
    });

  } catch (error) {
    console.error('Get available supervisors failed:', error);

    return res.status(500).json({
      message: 'Could not load available supervisors.',
    });
  }
}

// =========================================
// SAVE STUDENT SUBMISSION
// =========================================

async function saveStudentSubmission(req, res) {
  const body = req.body || {};

  const type = cleanText(body.type).toLowerCase();

  const thesisTitle = cleanText(body.thesisTitle);
  const documentLink = cleanText(body.documentLink);
  const researchArea = cleanText(body.researchArea);
  const preferredSupervisor = cleanText(body.preferredSupervisor);

  const cgpaProvided =
    body.cgpa !== undefined &&
    body.cgpa !== null &&
    body.cgpa !== '';

  const cgpa = cgpaProvided ? Number(body.cgpa) : null;

  const members = normalizeMembers(
    body.teamMembers,
    type === 'proposal'
  );

  // Validate submission type.
  if (!['proposal', 'final'].includes(type)) {
    return res.status(400).json({
      message: "Submission type must be 'proposal' or 'final'.",
    });
  }

  // Validate title.
  if (!thesisTitle || thesisTitle.length > 300) {
    return res.status(400).json({
      message:
        'Thesis title is required and must be 300 characters or fewer.',
    });
  }

  // Validate document link.
  if (!validHttpUrl(documentLink) || documentLink.length > 3000) {
    return res.status(400).json({
      message: 'Please provide a valid HTTP or HTTPS document link.',
    });
  }

  // Validate team members.
  if (!members) {
    return res.status(400).json({
      message:
        `Add 1-${MEMBER_LIMIT} team members and provide each member's ` +
        'name and registration number. Registration numbers must be unique.',
    });
  }

  // Validate proposal-specific fields.
  if (type === 'proposal') {
    if (!researchArea || researchArea.length > 200) {
      return res.status(400).json({
        message:
          'Research area is required and must be 200 characters or fewer.',
      });
    }

    if (!preferredSupervisor || preferredSupervisor.length > 200) {
      return res.status(400).json({
        message:
          'Preferred supervisor is required and must be 200 characters or fewer.',
      });
    }

    if (!Number.isFinite(cgpa) || cgpa < 0 || cgpa > 4) {
      return res.status(400).json({
        message: 'CGPA must be between 0.00 and 4.00.',
      });
    }
  }

  // Get authenticated student ID.
  const userId = getAuthenticatedUserId(req);

  if (userId === null || userId === '') {
    return res.status(401).json({
      message:
        'User ID is missing from the login token. Please log in again.',
    });
  }

  let client;

  try {
    await ensureStudentAccount(userId);

    client = await pool.connect();

    // =========================================
    // GET STUDENT'S ACADEMIC SESSION
    // =========================================

    const studentResult = await client.query(
      `
      SELECT
          s.student_id,
          s.academic_session_id

      FROM students s

      INNER JOIN academic_sessions a
          ON a.session_id = s.academic_session_id

      WHERE s.user_id::text = $1

      LIMIT 1
      `,
      [String(userId)]
    );

    if (studentResult.rowCount === 0) {
      return res.status(400).json({
        message:
          'Your student account does not have a valid academic session. Please contact the department.',
      });
    }

    const studentId = studentResult.rows[0].student_id;

    const academicSessionId = Number(
      studentResult.rows[0].academic_session_id
    );

    if (
      !Number.isInteger(academicSessionId) ||
      academicSessionId <= 0
    ) {
      return res.status(400).json({
        message:
          'Your academic session is not properly configured. Please contact the department.',
      });
    }

    // =========================================
    // CHECK THESIS GROUP MEMBERSHIP
    // =========================================

    // Only proposal submissions require group membership.
    if (type === 'proposal') {
      const groupResult = await client.query(
        `
        SELECT EXISTS (
            SELECT 1

            FROM thesis_enrollments te

            INNER JOIN thesis_group_members tgm
                ON tgm.enrollment_id = te.enrollment_id
                AND tgm.thesis_session_id = te.thesis_session_id

            WHERE te.enrollment_id = (
                SELECT te2.enrollment_id

                FROM thesis_enrollments te2

                WHERE te2.student_id = $1
                  AND te2.status = 'Enrolled'

                ORDER BY
                    te2.created_at DESC,
                    te2.enrollment_id DESC

                LIMIT 1
            )
        ) AS has_group
        `,
        [studentId]
      );

      if (!groupResult.rows[0].has_group) {
        return res.status(403).json({
          message:
            'You must create a thesis group or join an existing group before submitting a proposal.',
        });
      }
    }

    // =========================================
    // CHECK SUBMISSION PERIOD
    // =========================================

    const keyword = type === 'proposal' ? '%proposal%' : '%final%';

    const period = await client.query(
      `
      SELECT 1

      FROM submission_periods

      WHERE LOWER(type) LIKE $1
        AND status IS TRUE
        AND CURRENT_DATE BETWEEN start_date::date AND end_date::date

      ORDER BY start_date DESC

      LIMIT 1
      `,
      [keyword]
    );

    if (!period.rowCount) {
      return res.status(403).json({
        message: 'This submission period is not currently open.',
      });
    }

    // =========================================
    // INSERT OR UPDATE STUDENT SUBMISSION
    // =========================================

    const result = await client.query(
      `
      INSERT INTO thesis_submissions (
          student_user_id,
          academic_session_id,
          submission_type,
          thesis_title,
          research_area,
          preferred_supervisor,
          cgpa,
          team_members,
          document_link,
          review_status,
          submitted_at,
          updated_at
      )

      VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9,
          'Pending Committee Review',
          NOW(),
          NOW()
      )

      ON CONFLICT (student_user_id, submission_type)

      DO UPDATE SET
          academic_session_id = EXCLUDED.academic_session_id,
          thesis_title = EXCLUDED.thesis_title,
          research_area = EXCLUDED.research_area,
          preferred_supervisor = EXCLUDED.preferred_supervisor,
          cgpa = EXCLUDED.cgpa,
          team_members = EXCLUDED.team_members,
          document_link = EXCLUDED.document_link,
          review_status = 'Pending Committee Review',
          submitted_at = NOW(),
          updated_at = NOW()

      RETURNING
          submission_id,
          academic_session_id,
          submission_type,
          thesis_title,
          research_area,
          preferred_supervisor,
          cgpa,
          team_members,
          document_link,
          review_status,
          submitted_at,
          updated_at
      `,
      [
        userId,
        academicSessionId,
        type,
        thesisTitle,
        type === 'proposal' ? researchArea : null,
        type === 'proposal' ? preferredSupervisor : null,
        type === 'proposal' ? cgpa : null,
        JSON.stringify(members),
        documentLink,
      ]
    );

    return res.status(200).json({
      message:
        type === 'proposal'
          ? 'Thesis proposal saved successfully.'
          : 'Final thesis report saved successfully.',

      submission: toApiSubmission(result.rows[0]),
    });

  } catch (error) {
    console.error('Save student submission failed:', error);

    if (error.code === '42P01') {
      return res.status(500).json({
        message:
          'A required database table is missing. Check your database schema.',
      });
    }

    if (error.code === '42703') {
      return res.status(500).json({
        message:
          'A required database column is missing. Check your database schema.',
      });
    }

    return res.status(error.status || 500).json({
      message:
        error.message || 'Could not save the thesis submission.',
    });

  } finally {
    if (client) {
      client.release();
    }
  }
}

// =========================================
// EXPORT
// =========================================

module.exports = {
  getStudentSubmissions,
  saveStudentSubmission,
  getAvailableSupervisors,
};
