
const pool = require("../../db");

const getMyThesisGroups = async (req, res) => {
  try {
    const userId = req.user.user_id;

    // Find the logged-in teacher
    const teacherResult = await pool.query(
      `
      SELECT teacher_id
      FROM teachers
      WHERE user_id = $1
      `,
      [userId]
    );

    if (teacherResult.rows.length === 0) {
      return res.status(403).json({
        success: false,
        message: "Teacher account not found.",
      });
    }

    const teacherId = teacherResult.rows[0].teacher_id;

    // Fetch groups assigned to this supervisor or co-supervisor
    const result = await pool.query(
      `
      SELECT
          tg.group_id,
          tg.group_name,
          tg.thesis_session_id,
          ac.session_name,

          proposal.thesis_title,
          proposal.document_link,

          CASE
              WHEN proposal.supervisor_teacher_id = $1
                  THEN 'Supervisor'
              WHEN proposal.co_supervisor_teacher_id = $1
                  THEN 'Co-Supervisor'
          END AS supervisor_role,

          COALESCE(
              JSON_AGG(
                  DISTINCT JSONB_BUILD_OBJECT(
                      'name', ua.full_name,
                      'id', s.registration_no,
                      'email', ua.email
                  )
              ) FILTER (
                  WHERE s.student_id IS NOT NULL
              ),
              '[]'::json
          ) AS students

      FROM thesis_groups tg

      JOIN academic_sessions ac
          ON ac.session_id = tg.thesis_session_id

      JOIN thesis_submissions proposal
          ON proposal.group_id = tg.group_id
          AND proposal.submission_type = 'proposal'
          AND proposal.academic_session_id = tg.thesis_session_id
          AND proposal.review_status = 'Approved'
          AND (
              proposal.supervisor_teacher_id = $1
              OR proposal.co_supervisor_teacher_id = $1
          )

      JOIN thesis_group_members tgm
          ON tgm.group_id = tg.group_id
          AND tgm.thesis_session_id = tg.thesis_session_id

      JOIN thesis_enrollments te
          ON te.enrollment_id = tgm.enrollment_id
          AND te.thesis_session_id = tgm.thesis_session_id

      JOIN students s
          ON s.student_id = te.student_id

      JOIN user_accounts ua
          ON ua.user_id = s.user_id

      GROUP BY
          tg.group_id,
          tg.group_name,
          tg.thesis_session_id,
          ac.session_name,
          proposal.thesis_title,
          proposal.document_link,
          proposal.supervisor_teacher_id,
          proposal.co_supervisor_teacher_id

      ORDER BY
          substring(ac.session_name FROM '^[0-9]{4}')::INTEGER DESC NULLS LAST,
          ac.session_name DESC,
          tg.group_name ASC
      `,
      [teacherId]
    );

    return res.status(200).json({
      success: true,
      groups: result.rows,
    });

  } catch (error) {
    console.error("Get my thesis groups error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to load thesis groups.",
      error: error.message,
    });
  }
};

module.exports = {
  getMyThesisGroups,
};
