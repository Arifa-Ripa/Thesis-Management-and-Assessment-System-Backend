
const pool = require("../../db");

const getMyThesisGroups = async (req, res) => {
  try {
    const userId = req.user.user_id;

    //Find logged-in teacher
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
        message: "Teacher account not found.",
      });
    }

    const teacherId = teacherResult.rows[0].teacher_id;

    //Fetch groups assigned to this supervisor
    const result = await pool.query(
      `
      SELECT
          tg.group_id,
          tg.group_name,
          tg.thesis_session_id,
          ac.session_name,
          proposal.thesis_title,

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

      JOIN thesis_enrollments leader_te
          ON leader_te.enrollment_id = tg.leader_enrollment_id
          AND leader_te.thesis_session_id = tg.thesis_session_id

      JOIN students leader_s
          ON leader_s.student_id = leader_te.student_id

      JOIN LATERAL (
          SELECT
              ts.thesis_title,
              ts.supervisor_teacher_id,
              ts.co_supervisor_teacher_id

          FROM thesis_submissions ts

          WHERE ts.student_user_id = leader_s.user_id::TEXT
            AND ts.submission_type = 'proposal'
            AND ts.academic_session_id = tg.thesis_session_id
            AND ts.review_status = 'Approved'
            AND (
                ts.supervisor_teacher_id = $1
                OR ts.co_supervisor_teacher_id = $1
            )

          LIMIT 1

      ) proposal ON TRUE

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
          proposal.supervisor_teacher_id,
          proposal.co_supervisor_teacher_id

      ORDER BY
          ac.session_name DESC,
          tg.group_name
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
