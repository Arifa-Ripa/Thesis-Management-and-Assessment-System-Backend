
const pool = require("../../db");

const getStudentDashboard = async (req, res) => {
  try {
    // Get the logged-in user's ID from the authentication middleware.
    const userId = req.user.user_id;

    // 1. Get the student's actual information.
    const studentResult = await pool.query(
      `SELECT
          u.user_id,
          u.full_name,
          u.email,
          s.student_id,
          s.registration_no,
          a.session_name,
          a.session_name AS session
       FROM user_accounts u
       JOIN students s
         ON s.user_id = u.user_id
       JOIN academic_sessions a
         ON a.session_id = s.academic_session_id
       WHERE u.user_id = $1
         AND u.account_type = 'student'
         AND u.is_active = TRUE`,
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
      `SELECT
          e.enrollment_id,
          e.enrollment_type,
          e.status,
          e.created_at,
          a.session_name AS thesis_session
       FROM thesis_enrollments e
       JOIN students s
         ON s.student_id = e.student_id
       JOIN academic_sessions a
         ON a.session_id = e.thesis_session_id
       WHERE s.user_id = $1
       ORDER BY e.created_at DESC
       LIMIT 1`,
      [userId]
    );

    const enrollment = enrollmentResult.rows[0] || null;

    // 3. Get submission periods for the student's academic session.
    // Match the session after trimming whitespace and ignoring case.
    const submissionResult = await pool.query(
      `SELECT
          id,
          session,
          type,
          description,
          start_date,
          end_date,
          status
       FROM submission_periods
       WHERE LOWER(TRIM(session)) = LOWER(TRIM($1))
       ORDER BY start_date ASC`,
      [student.session_name]
    );

    // 4. Normalize the dates and status for the frontend.
   
const submissionPeriods = submissionResult.rows.map((period) => ({
  ...period,

  // PostgreSQL DATE values should be sent as YYYY-MM-DD.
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


    // 5. Return the dashboard data.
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
