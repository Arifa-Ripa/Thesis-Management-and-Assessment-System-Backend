
const pool = require("../../db");

const VALID_TYPES = ["supervisor", "presentation", "final_report"];

// ======================================================
// CONFIGURATION
// ======================================================

function getEvaluationType(value) {
  const type = String(value || "").trim().toLowerCase();
  return VALID_TYPES.includes(type) ? type : null;
}

function getTeacherIdQuery() {
  return `
    SELECT teacher_id
    FROM teachers
    WHERE user_id = $1
    LIMIT 1
  `;
}

// ======================================================
// DATABASE SETUP
// ======================================================

let databaseSetupPromise = null;

async function ensureEvaluationDatabase() {
  if (!databaseSetupPromise) {
    databaseSetupPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS evaluation_category_settings (
          setting_id SERIAL PRIMARY KEY,

          evaluator_teacher_id INTEGER NOT NULL
            REFERENCES teachers(teacher_id) ON DELETE CASCADE,

          thesis_session_id INTEGER NOT NULL
            REFERENCES academic_sessions(session_id) ON DELETE CASCADE,

          evaluation_type VARCHAR(30) NOT NULL
            CHECK (
              evaluation_type IN (
                'supervisor',
                'presentation',
                'final_report'
              )
            ),

          max_marks NUMERIC(5,2) NOT NULL
            CHECK (max_marks > 0),

          created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

          CONSTRAINT uq_evaluation_category_settings
            UNIQUE (
              evaluator_teacher_id,
              thesis_session_id,
              evaluation_type
            )
        )
      `);

      await pool.query(`
        ALTER TABLE student_evaluations
        DROP CONSTRAINT IF EXISTS chk_evaluation_max_marks
      `);
    })().catch((error) => {
      databaseSetupPromise = null;
      throw error;
    });
  }

  return databaseSetupPromise;
}

// ======================================================
// APPROVED PROPOSAL JOIN
// ======================================================

const APPROVED_PROPOSAL_JOIN = `
  LEFT JOIN LATERAL (
    SELECT
      p.supervisor_teacher_id,
      p.co_supervisor_teacher_id

    FROM thesis_submissions p

    WHERE p.group_id = tg.group_id
      AND p.submission_type = 'proposal'
      AND p.review_status = 'Approved'
      AND p.decided_at IS NOT NULL

    ORDER BY p.decided_at DESC
    LIMIT 1
  ) approved_proposal ON TRUE
`;

// ======================================================
// PRESENTATION COMMITTEE CONDITION
// ======================================================

// A teacher can evaluate presentations if they are:
//
// 1. Committee chairman
// 2. Registered committee member
// 3. Registered external examiner
//
// teacherParam must be the correct SQL placeholder:
//
// getEligibleStudentsQuery(): $1 = teacherId
// getEvaluationSessions():    $2 = teacherId
//
// IMPORTANT:
// The current committee schema does not directly connect
// a committee to an individual thesis group. Therefore,
// this checks committee membership at session level.

function getPresentationCommitteeCondition(teacherParam) {
  return `
    EXISTS (
      SELECT 1

      FROM thesis_committees tc

      WHERE tc.academic_session_id = tgm.thesis_session_id

        AND (
          tc.chairman_teacher_id = ${teacherParam}

          OR tc.external_examiner_teacher_id = ${teacherParam}

          OR EXISTS (
            SELECT 1

            FROM thesis_committee_members tcm

            WHERE tcm.committee_id = tc.committee_id
              AND tcm.teacher_id = ${teacherParam}
          )
        )
    )
  `;
}

// ======================================================
// ELIGIBLE STUDENT QUERY
// ======================================================

function getEligibleStudentsQuery() {
  return `
    SELECT DISTINCT ON (te.enrollment_id)

      te.enrollment_id,
      s.student_id,
      s.registration_no,
      ua.full_name AS student_name,

      tg.group_id,
      tg.group_name,

      ts.submission_id AS report_submission_id,
      ts.document_link,
      ts.thesis_title,

      ts.academic_session_id AS session_id

    FROM thesis_group_members tgm

    INNER JOIN thesis_groups tg
      ON tg.group_id = tgm.group_id

    INNER JOIN thesis_enrollments te
      ON te.enrollment_id = tgm.enrollment_id

    INNER JOIN students s
      ON s.student_id = te.student_id

    INNER JOIN user_accounts ua
      ON ua.user_id = s.user_id

    INNER JOIN thesis_submissions ts
      ON ts.group_id = tg.group_id
      AND ts.academic_session_id = tgm.thesis_session_id
      AND LOWER(ts.submission_type) = 'final'

    ${APPROVED_PROPOSAL_JOIN}

    WHERE
      tgm.thesis_session_id = $2

      AND te.thesis_session_id = tgm.thesis_session_id

      AND LOWER(COALESCE(te.status, '')) <> 'withdrawn'

      AND (
        -- Supervisor evaluation
        (
          $3 = 'supervisor'

          AND (
            COALESCE(
              ts.supervisor_teacher_id,
              approved_proposal.supervisor_teacher_id
            ) = $1

            OR

            COALESCE(
              ts.co_supervisor_teacher_id,
              approved_proposal.co_supervisor_teacher_id
            ) = $1
          )
        )

        OR

        -- Presentation evaluation:
        -- Committee chairman, member, or external examiner
        (
          $3 = 'presentation'

          AND ${getPresentationCommitteeCondition("$1")}
        )

        OR

        -- Final report evaluation:
        -- Assigned examiners with finalized assignments
        (
          $3 = 'final_report'

          AND EXISTS (
            SELECT 1

            FROM examiner_assignments ea

            INNER JOIN examiner_assignment_members eam
              ON eam.assignment_id = ea.assignment_id

            WHERE
              ea.group_id = tg.group_id
              AND eam.teacher_id = $1
              AND LOWER(COALESCE(ea.assignment_status, '')) = 'finalized'
          )
        )
      )

    ORDER BY
      te.enrollment_id,
      ts.submitted_at DESC NULLS LAST,
      ts.submission_id DESC
  `;
}

// ======================================================
// GET AVAILABLE ACADEMIC SESSIONS
// GET /api/supervisor/evaluations/sessions?type=supervisor
// ======================================================

const getEvaluationSessions = async (req, res) => {
  try {
    await ensureEvaluationDatabase();

    const type = getEvaluationType(req.query.type);

    if (!type) {
      return res.status(400).json({
        message: "Invalid evaluation type.",
      });
    }

    const teacherResult = await pool.query(
      getTeacherIdQuery(),
      [req.user.user_id]
    );

    if (teacherResult.rows.length === 0) {
      return res.status(403).json({
        message: "Your account is not connected to a teacher profile.",
      });
    }

    const teacherId = teacherResult.rows[0].teacher_id;

    const result = await pool.query(
      `
        SELECT DISTINCT
          a.session_id,
          a.session_name AS session

        FROM thesis_group_members tgm

        INNER JOIN thesis_groups tg
          ON tg.group_id = tgm.group_id

        INNER JOIN thesis_submissions ts
          ON ts.group_id = tg.group_id
          AND ts.academic_session_id = tgm.thesis_session_id
          AND LOWER(ts.submission_type) = 'final'

        ${APPROVED_PROPOSAL_JOIN}

        INNER JOIN academic_sessions a
          ON a.session_id = tgm.thesis_session_id

        WHERE
          (
            -- Supervisor evaluation
            (
              $1 = 'supervisor'

              AND (
                COALESCE(
                  ts.supervisor_teacher_id,
                  approved_proposal.supervisor_teacher_id
                ) = $2

                OR

                COALESCE(
                  ts.co_supervisor_teacher_id,
                  approved_proposal.co_supervisor_teacher_id
                ) = $2
              )
            )

            OR

            -- Presentation evaluation:
            -- Committee chairman, member, or external examiner
            (
              $1 = 'presentation'

              AND ${getPresentationCommitteeCondition("$2")}
            )

            OR

            -- Final report evaluation:
            -- Assigned examiners with finalized assignments
            (
              $1 = 'final_report'

              AND EXISTS (
                SELECT 1

                FROM examiner_assignments ea

                INNER JOIN examiner_assignment_members eam
                  ON eam.assignment_id = ea.assignment_id

                WHERE
                  ea.group_id = tg.group_id
                  AND eam.teacher_id = $2
                  AND LOWER(COALESCE(ea.assignment_status, '')) = 'finalized'
              )
            )
          )

        ORDER BY a.session_name DESC
      `,
      [type, teacherId]
    );

    return res.status(200).json({
      sessions: result.rows,
    });

  } catch (error) {
    console.error("getEvaluationSessions error:", {
      message: error.message,
      code: error.code,
      detail: error.detail,
      table: error.table,
      column: error.column,
    });

    return res.status(500).json({
      message: "Failed to load evaluation sessions.",
    });
  }
};

// ======================================================
// GET STUDENTS AND SAVED EVALUATIONS
// GET /api/supervisor/evaluations?type=supervisor&sessionId=1
// ======================================================

const getEvaluationStudents = async (req, res) => {
  try {
    await ensureEvaluationDatabase();

    const type = getEvaluationType(req.query.type);
    const sessionId = Number(req.query.sessionId);

    if (!type) {
      return res.status(400).json({
        message: "Invalid evaluation type.",
      });
    }

    if (!Number.isInteger(sessionId) || sessionId <= 0) {
      return res.status(400).json({
        message: "A valid academic session is required.",
      });
    }

    const teacherResult = await pool.query(
      getTeacherIdQuery(),
      [req.user.user_id]
    );

    if (teacherResult.rows.length === 0) {
      return res.status(403).json({
        message: "Your account is not connected to a teacher profile.",
      });
    }

    const teacherId = teacherResult.rows[0].teacher_id;

    const teacherInfoResult = await pool.query(
      `
        SELECT ua.full_name AS teacher_name

        FROM teachers t

        INNER JOIN user_accounts ua
          ON ua.user_id = t.user_id

        WHERE t.teacher_id = $1

        LIMIT 1
      `,
      [teacherId]
    );

    const teacherName =
      teacherInfoResult.rows[0]?.teacher_name || "";

    // Get only students the logged-in teacher can evaluate.
    const studentsResult = await pool.query(
      getEligibleStudentsQuery(),
      [teacherId, sessionId, type]
    );

    // Get the teacher's configured maximum marks.
    const settingsResult = await pool.query(
      `
        SELECT max_marks

        FROM evaluation_category_settings

        WHERE evaluator_teacher_id = $1
          AND thesis_session_id = $2
          AND evaluation_type = $3

        LIMIT 1
      `,
      [teacherId, sessionId, type]
    );

    // Get marks already saved in the database.
    const evaluationsResult = await pool.query(
      `
        SELECT
          enrollment_id,
          marks,
          max_marks,
          updated_at

        FROM student_evaluations

        WHERE evaluator_teacher_id = $1
          AND thesis_session_id = $2
          AND evaluation_type = $3
      `,
      [teacherId, sessionId, type]
    );

    const evaluationMap = new Map(
      evaluationsResult.rows.map((evaluation) => [
        Number(evaluation.enrollment_id),
        evaluation,
      ])
    );

    const students = studentsResult.rows.map((student) => {
      const evaluation = evaluationMap.get(
        Number(student.enrollment_id)
      );

      return {
        ...student,

        marks: evaluation
          ? Number(evaluation.marks)
          : "",

        savedMaxMarks: evaluation
          ? Number(evaluation.max_marks)
          : null,

        updatedAt: evaluation
          ? evaluation.updated_at
          : null,
      };
    });

    return res.status(200).json({
      students,

      maxMarks: settingsResult.rows.length > 0
        ? Number(settingsResult.rows[0].max_marks)
        : "",

      teacherName,
    });

  } catch (error) {
    console.error("getEvaluationStudents error:", {
      message: error.message,
      code: error.code,
      detail: error.detail,
      table: error.table,
      column: error.column,
    });

    return res.status(500).json({
      message: "Failed to load evaluation data.",
    });
  }
};

// ======================================================
// SAVE INDIVIDUAL STUDENT EVALUATIONS
// POST /api/supervisor/evaluations
// ======================================================

const saveEvaluations = async (req, res) => {
  let client;

  try {
    await ensureEvaluationDatabase();

    const type = getEvaluationType(req.body.type);
    const sessionId = Number(req.body.sessionId);
    const maxMarks = Number(req.body.maxMarks);
    const marks = req.body.marks;

    // ----------------------------------------------
    // VALIDATION
    // ----------------------------------------------

    if (!type) {
      return res.status(400).json({
        message: "Invalid evaluation type.",
      });
    }

    if (!Number.isInteger(sessionId) || sessionId <= 0) {
      return res.status(400).json({
        message: "A valid academic session is required.",
      });
    }

    if (
      !Number.isFinite(maxMarks) ||
      maxMarks <= 0 ||
      maxMarks > 999.99
    ) {
      return res.status(400).json({
        message: "Maximum marks must be between 0.01 and 999.99.",
      });
    }

    if (!Array.isArray(marks) || marks.length === 0) {
      return res.status(400).json({
        message: "At least one student's marks must be provided.",
      });
    }

    const seenEnrollmentIds = new Set();

    for (const item of marks) {
      const enrollmentId = Number(item.enrollmentId);
      const mark = Number(item.marks);

      if (
        !Number.isInteger(enrollmentId) ||
        enrollmentId <= 0 ||
        !Number.isFinite(mark) ||
        mark < 0 ||
        mark > maxMarks ||
        mark > 999.99 ||
        Math.round(mark * 100) !== mark * 100
      ) {
        return res.status(400).json({
          message: "Invalid marks. Marks must be between zero and the maximum marks, with at most two decimal places.",
        });
      }

      if (seenEnrollmentIds.has(enrollmentId)) {
        return res.status(400).json({
          message: "Duplicate student entries were provided.",
        });
      }

      seenEnrollmentIds.add(enrollmentId);
    }

    // ----------------------------------------------
    // START TRANSACTION
    // ----------------------------------------------

    client = await pool.connect();

    await client.query("BEGIN");

    const teacherResult = await client.query(
      getTeacherIdQuery(),
      [req.user.user_id]
    );

    if (teacherResult.rows.length === 0) {
      await client.query("ROLLBACK");

      return res.status(403).json({
        message: "Your account is not connected to a teacher profile.",
      });
    }

    const teacherId = teacherResult.rows[0].teacher_id;

    // ----------------------------------------------
    // VERIFY STUDENT ELIGIBILITY AGAIN
    // ----------------------------------------------

    // The same eligibility query is used here.
    // This prevents unauthorized direct API requests.

    const eligibleResult = await client.query(
      getEligibleStudentsQuery(),
      [teacherId, sessionId, type]
    );

    const eligibleStudents = new Map(
      eligibleResult.rows.map((student) => [
        Number(student.enrollment_id),
        student,
      ])
    );

    for (const item of marks) {
      const enrollmentId = Number(item.enrollmentId);

      if (!eligibleStudents.has(enrollmentId)) {
        await client.query("ROLLBACK");

        return res.status(403).json({
          message: "You are not authorized to evaluate one or more selected students.",
        });
      }
    }

    // ----------------------------------------------
    // SAVE MAXIMUM MARKS SETTING
    // ----------------------------------------------

    const settingsUpdate = await client.query(
      `
        UPDATE evaluation_category_settings

        SET
          max_marks = $4,
          updated_at = CURRENT_TIMESTAMP

        WHERE evaluator_teacher_id = $1
          AND thesis_session_id = $2
          AND evaluation_type = $3
      `,
      [teacherId, sessionId, type, maxMarks]
    );

    if (settingsUpdate.rowCount === 0) {
      await client.query(
        `
          INSERT INTO evaluation_category_settings (
            evaluator_teacher_id,
            thesis_session_id,
            evaluation_type,
            max_marks
          )
          VALUES ($1, $2, $3, $4)
        `,
        [teacherId, sessionId, type, maxMarks]
      );
    }

    // ----------------------------------------------
    // SAVE EACH STUDENT'S MARKS
    // ----------------------------------------------

    for (const item of marks) {
      const enrollmentId = Number(item.enrollmentId);
      const student = eligibleStudents.get(enrollmentId);
      const mark = Number(item.marks);

      // Update an existing evaluation first.
      const updateResult = await client.query(
        `
          UPDATE student_evaluations

          SET
            student_id = $1,
            group_id = $2,
            thesis_session_id = $3,
            report_submission_id = $4,
            marks = $5,
            max_marks = $6,
            updated_at = CURRENT_TIMESTAMP

          WHERE enrollment_id = $7
            AND evaluation_type = $8
            AND evaluator_teacher_id = $9
        `,
        [
          student.student_id,
          student.group_id,
          sessionId,
          student.report_submission_id,
          mark,
          maxMarks,
          enrollmentId,
          type,
          teacherId,
        ]
      );

      // Insert a new evaluation if one does not exist.
      if (updateResult.rowCount === 0) {
        await client.query(
          `
            INSERT INTO student_evaluations (
              enrollment_id,
              student_id,
              group_id,
              thesis_session_id,
              evaluator_teacher_id,
              report_submission_id,
              evaluation_type,
              marks,
              max_marks
            )

            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          `,
          [
            enrollmentId,
            student.student_id,
            student.group_id,
            sessionId,
            teacherId,
            student.report_submission_id,
            type,
            mark,
            maxMarks,
          ]
        );
      }
    }

    // ----------------------------------------------
    // COMMIT
    // ----------------------------------------------

    await client.query("COMMIT");

    return res.status(200).json({
      message: "Evaluations saved successfully.",
      savedCount: marks.length,
      maxMarks,
    });

  } catch (error) {
    if (client) {
      await client.query("ROLLBACK").catch(() => {});
    }

    console.error("saveEvaluations error:", {
      message: error.message,
      code: error.code,
      detail: error.detail,
      table: error.table,
      column: error.column,
    });

    return res.status(500).json({
      message: "Failed to save evaluations.",
    });

  } finally {
    if (client) {
      client.release();
    }
  }
};

// ======================================================
// EXPORTS
// ======================================================

module.exports = {
  getEvaluationSessions,
  getEvaluationStudents,
  saveEvaluations,
};
