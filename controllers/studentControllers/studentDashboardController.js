
const pool = require("../../db");

const getStudentDashboard = async (req, res) => {
  try {
    // Get logged-in user's ID.
    const userId = req.user.user_id;

    // 1. Get student information and check current group membership.
    const studentResult = await pool.query(
      `
      SELECT
          u.user_id,
          u.full_name,
          u.email,
          s.student_id,
          s.registration_no,
          a.session_name,
          a.session_name AS session,

          EXISTS (
              SELECT 1
              FROM thesis_enrollments te

              INNER JOIN thesis_group_members tgm
                  ON tgm.enrollment_id = te.enrollment_id
                  AND tgm.thesis_session_id = te.thesis_session_id

              WHERE te.enrollment_id = (
                  SELECT te2.enrollment_id
                  FROM thesis_enrollments te2
                  WHERE te2.student_id = s.student_id
                    AND te2.status = 'Enrolled'
                  ORDER BY
                      te2.created_at DESC,
                      te2.enrollment_id DESC
                  LIMIT 1
              )
          ) AS has_group

      FROM user_accounts u

      INNER JOIN students s
          ON s.user_id = u.user_id

      INNER JOIN academic_sessions a
          ON a.session_id = s.academic_session_id

      WHERE u.user_id = $1
        AND u.account_type = 'student'
        AND u.is_active = TRUE
      `,
      [userId]
    );

    if (studentResult.rows.length === 0) {
      return res.status(404).json({
        message: "Student details not found.",
      });
    }

    const student = studentResult.rows[0];

    // 2. Get the student's latest thesis enrollment.
    const enrollmentResult = await pool.query(
      `
      SELECT
          e.enrollment_id,
          e.enrollment_type,
          e.status,
          e.created_at,
          a.session_name AS thesis_session

      FROM thesis_enrollments e

      INNER JOIN students s
          ON s.student_id = e.student_id

      INNER JOIN academic_sessions a
          ON a.session_id = e.thesis_session_id

      WHERE s.user_id = $1

      ORDER BY
          e.created_at DESC,
          e.enrollment_id DESC

      LIMIT 1
      `,
      [userId]
    );

    const enrollment = enrollmentResult.rows[0] || null;

    // 3. Get submission periods for the student's academic session.
    const submissionResult = await pool.query(
      `
      SELECT
          id,
          session,
          type,
          description,
          start_date,
          end_date,
          status

      FROM submission_periods

      WHERE LOWER(TRIM(session)) = LOWER(TRIM($1))

      ORDER BY start_date ASC
      `,
      [student.session_name]
    );

    // 4. Normalize dates and status.
    const submissionPeriods = submissionResult.rows.map((period) => ({
      ...period,

      start_date: period.start_date
        ? new Date(period.start_date).toLocaleDateString("en-CA", {
            timeZone: "Asia/Dhaka",
          })
        : "",

      end_date: period.end_date
        ? new Date(period.end_date).toLocaleDateString("en-CA", {
            timeZone: "Asia/Dhaka",
          })
        : "",

      status: period.status === true,
    }));

    // 5. Return dashboard data.
    return res.status(200).json({
      student,
      enrollment,
      submissionPeriods,
    });

  } catch (error) {
    console.error("Student dashboard error:", error);

    return res.status(500).json({
      message: "Failed to load student dashboard.",
    });
  }
};

module.exports = { getStudentDashboard };
