const pool = require("../../db");

// =========================================
// GET AVAILABLE ACADEMIC SESSIONS
// =========================================

const getResultSessions = async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT DISTINCT
        a.session_id,
        a.session_name

      FROM academic_sessions a

      JOIN thesis_enrollments te
        ON te.thesis_session_id = a.session_id

      JOIN thesis_group_members tgm
        ON tgm.enrollment_id = te.enrollment_id
        AND tgm.thesis_session_id = te.thesis_session_id

      JOIN thesis_groups tg
        ON tg.group_id = tgm.group_id

      JOIN thesis_submissions ts
        ON ts.group_id = tg.group_id
        AND ts.academic_session_id = a.session_id
        AND ts.submission_type = 'final'

      ORDER BY a.session_name DESC
    `);

    return res.json({
      success: true,
      sessions: result.rows,
    });

  } catch (error) {
    console.error("Get result sessions error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load academic sessions.",
    });
  }
};


// =========================================
// GET DIRECTOR RESULTS
// =========================================

const getDirectorResults = async (req, res) => {
  try {
    const { sessionId } = req.params;

    if (!sessionId || !Number.isInteger(Number(sessionId))) {
      return res.status(400).json({
        success: false,
        message: "A valid academic session ID is required.",
      });
    }

    const id = Number(sessionId);

    // -------------------------------------
    // 1. GET STUDENTS AND EXPECTED EVALUATORS
    // -------------------------------------

    const studentsResult = await pool.query(
      `
      SELECT
        te.enrollment_id,
        te.student_id,
        te.thesis_session_id,

        s.registration_no,

        student_user.full_name AS student_name,

        tg.group_id,
        tg.group_name,

        a.session_id,
        a.session_name,

        ts.submission_id AS report_submission_id,
        ts.thesis_title,

        COALESCE(
          ts.supervisor_teacher_id,
          approved_proposal.supervisor_teacher_id
        ) AS supervisor_id,

        supervisor_user.full_name AS supervisor_name,

        COALESCE(
          ts.co_supervisor_teacher_id,
          approved_proposal.co_supervisor_teacher_id
        ) AS co_supervisor_id,

        co_supervisor_user.full_name AS co_supervisor_name,

        COALESCE(
          (
            SELECT json_agg(
              json_build_object(
                'teacherId', eam.teacher_id,
                'name', examiner_user.full_name
              )
              ORDER BY eam.slot_number
            )

            FROM examiner_assignments ea

            JOIN examiner_assignment_members eam
              ON eam.assignment_id = ea.assignment_id

            JOIN teachers examiner
              ON examiner.teacher_id = eam.teacher_id

            JOIN user_accounts examiner_user
              ON examiner_user.user_id = examiner.user_id

            WHERE
              ea.group_id = tg.group_id
              AND ea.assignment_status = 'Finalized'
          ),
          '[]'::json
        ) AS examiners

      FROM thesis_group_members tgm

      JOIN thesis_groups tg
        ON tg.group_id = tgm.group_id

      JOIN thesis_enrollments te
        ON te.enrollment_id = tgm.enrollment_id
        AND te.thesis_session_id = tgm.thesis_session_id

      JOIN students s
        ON s.student_id = te.student_id

      JOIN user_accounts student_user
        ON student_user.user_id = s.user_id

      JOIN academic_sessions a
        ON a.session_id = te.thesis_session_id

      JOIN thesis_submissions ts
        ON ts.group_id = tg.group_id
        AND ts.academic_session_id = a.session_id
        AND ts.submission_type = 'final'

      LEFT JOIN LATERAL (
        SELECT
          p.supervisor_teacher_id,
          p.co_supervisor_teacher_id

        FROM thesis_submissions p

        WHERE
          p.group_id = tg.group_id
          AND p.submission_type = 'proposal'
          AND p.review_status = 'Approved'
          AND p.decided_at IS NOT NULL

        ORDER BY p.decided_at DESC
        LIMIT 1
      ) approved_proposal ON TRUE

      LEFT JOIN teachers supervisor
        ON supervisor.teacher_id = COALESCE(
          ts.supervisor_teacher_id,
          approved_proposal.supervisor_teacher_id
        )

      LEFT JOIN user_accounts supervisor_user
        ON supervisor_user.user_id = supervisor.user_id

      LEFT JOIN teachers co_supervisor
        ON co_supervisor.teacher_id = COALESCE(
          ts.co_supervisor_teacher_id,
          approved_proposal.co_supervisor_teacher_id
        )

      LEFT JOIN user_accounts co_supervisor_user
        ON co_supervisor_user.user_id = co_supervisor.user_id

      WHERE
        a.session_id = $1
        AND LOWER(COALESCE(te.status, '')) <> 'withdrawn'

      ORDER BY
        tg.group_name,
        s.registration_no
      `,
      [id]
    );


    // -------------------------------------
    // 2. GET ALL SUBMITTED EVALUATIONS
    // -------------------------------------

    const evaluationsResult = await pool.query(
      `
      SELECT
        se.evaluation_id,
        se.enrollment_id,
        se.student_id,
        se.group_id,
        se.thesis_session_id,
        se.evaluator_teacher_id,
        se.evaluation_type,
        se.marks,
        se.max_marks,

        evaluator_user.full_name AS evaluator_name

      FROM student_evaluations se

      JOIN teachers evaluator
        ON evaluator.teacher_id = se.evaluator_teacher_id

      JOIN user_accounts evaluator_user
        ON evaluator_user.user_id = evaluator.user_id

      WHERE
        se.thesis_session_id = $1
        AND se.evaluation_type IN (
          'supervisor',
          'presentation',
          'final_report'
        )

      ORDER BY evaluator_user.full_name
      `,
      [id]
    );


    // -------------------------------------
    // 3. GET ALL COMMITTEE MEMBERS
    // FOR THE SELECTED ACADEMIC SESSION
    // -------------------------------------

    const committeeMembersResult = await pool.query(
      `
      WITH committee_teachers AS (

        -- Committee chairmen
        SELECT
          chairman_teacher_id AS teacher_id

        FROM thesis_committees

        WHERE academic_session_id = $1

        UNION

        -- Registered external examiners
        SELECT
          external_examiner_teacher_id AS teacher_id

        FROM thesis_committees

        WHERE academic_session_id = $1

        UNION

        -- Other registered committee members
        SELECT
          tcm.teacher_id

        FROM thesis_committees tc

        JOIN thesis_committee_members tcm
          ON tcm.committee_id = tc.committee_id

        WHERE tc.academic_session_id = $1
      )

      SELECT DISTINCT
        t.teacher_id AS "teacherId",
        ua.full_name AS name

      FROM committee_teachers ct

      JOIN teachers t
        ON t.teacher_id = ct.teacher_id

      JOIN user_accounts ua
        ON ua.user_id = t.user_id

      WHERE ct.teacher_id IS NOT NULL

      ORDER BY ua.full_name
      `,
      [id]
    );

    const committeeMembers = committeeMembersResult.rows;


    // -------------------------------------
    // 4. GROUP EVALUATIONS BY ENROLLMENT
    // -------------------------------------

    const evaluationsByEnrollment = {};

    for (const evaluation of evaluationsResult.rows) {
      const enrollmentId = evaluation.enrollment_id;

      if (!evaluationsByEnrollment[enrollmentId]) {
        evaluationsByEnrollment[enrollmentId] = [];
      }

      evaluationsByEnrollment[enrollmentId].push({
        evaluationId: evaluation.evaluation_id,
        evaluatorId: evaluation.evaluator_teacher_id,
        evaluatorName: evaluation.evaluator_name,
        type: evaluation.evaluation_type,
        mark: Number(evaluation.marks),
        maxMark: Number(evaluation.max_marks),
      });
    }


    // -------------------------------------
    // 5. PREPARE RESULT DATA
    // -------------------------------------

    const students = studentsResult.rows.map((student) => ({
      id: student.enrollment_id,
      enrollmentId: student.enrollment_id,
      studentId: student.student_id,

      registration: student.registration_no,
      name: student.student_name,

      groupId: student.group_id,
      group: student.group_name,

      sessionId: student.session_id,
      session: student.session_name,

      thesisTitle: student.thesis_title,
      reportSubmissionId: student.report_submission_id,

      supervisors: [
        student.supervisor_id
          ? {
              teacherId: student.supervisor_id,
              name: student.supervisor_name,
            }
          : null,

        student.co_supervisor_id
          ? {
              teacherId: student.co_supervisor_id,
              name: student.co_supervisor_name,
            }
          : null,
      ].filter(Boolean),

      examiners: student.examiners || [],

      // All registered committee members for this session.
      // The frontend checks which members are assigned to each student.
      committeeMembers,

      evaluations:
        evaluationsByEnrollment[student.enrollment_id] || [],
    }));

    return res.json({
      success: true,
      sessionId: id,
      students,
    });

  } catch (error) {
    console.error("Get director results error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load thesis results.",
    });
  }
};


module.exports = {
  getResultSessions,
  getDirectorResults,
};