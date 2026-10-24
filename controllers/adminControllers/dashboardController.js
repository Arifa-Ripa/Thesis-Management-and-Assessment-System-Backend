
const pool = require("../../db");

async function getDashboardStats(req, res) {
  try {
    if (req.user.account_type !== "system_admin") {
      return res.status(403).json({
        message: "Only the system administrator can view dashboard statistics.",
      });
    }

    const result = await pool.query(`
      SELECT
        (
          SELECT COUNT(*)
          FROM students s
          JOIN user_accounts u ON u.user_id = s.user_id
          WHERE u.account_type = 'student'
        )::INTEGER AS students,

        (
          SELECT COUNT(*)
          FROM teachers t
          JOIN user_accounts u ON u.user_id = t.user_id
          WHERE u.account_type IN ('teacher', 'director')
            AND t.teacher_category = 'faculty'
        )::INTEGER AS teachers,

        (
          SELECT COUNT(*)
          FROM teachers t
          JOIN user_accounts u ON u.user_id = t.user_id
          WHERE u.account_type = 'teacher'
            AND t.teacher_category = 'external'
        )::INTEGER AS "externalTeachers"
    `);

    return res.status(200).json({
      message: "Dashboard statistics retrieved successfully.",
      stats: result.rows[0],
    });
  } catch (error) {
    console.error("Get dashboard statistics error:", error);

    return res.status(500).json({
      message: "Failed to retrieve dashboard statistics.",
    });
  }
}

module.exports = {
  getDashboardStats,
};
