
const pool = require("../../db");

// Get notices for the logged-in student
const getStudentNotices = async (req, res) => {
    try {
        const userId = req.user.user_id;

        // 1. Get Chairman notices
        //
        // Students can receive:
        // - All Users notices
        // - Students notices for their enrolled thesis session
        //
        // Students cannot receive:
        // - Thesis Committee Members notices

        
const chairmanResult = await pool.query(
    `
    SELECT
        n.notice_id,
        n.title,
        n.description,
        n.audience_category,
        n.created_at,
        ua.full_name AS created_by,
        a.session_name

    FROM notices n

    JOIN user_accounts ua
        ON ua.user_id = n.created_by_user_id

    LEFT JOIN academic_sessions a
        ON a.session_id = n.thesis_session_id

    WHERE
        n.audience_category = 'All Users'

        OR (
            n.audience_category = 'Students'
            AND EXISTS (
                SELECT 1
                FROM students s
                WHERE
                    s.user_id = $1
                    AND s.academic_session_id = n.thesis_session_id
            )
        )

    ORDER BY n.created_at DESC
    `,
    [userId]
);



        // 2. Get Supervisor notices for the student's groups
        //
        // A student can only see a supervisor notice if:
        // - The notice is assigned to their group
        // - The student belongs to that group
        // - The group and notice belong to the same thesis session

        const supervisorResult = await pool.query(
            `
            SELECT
                sn.notice_id,
                sn.title,
                sn.description,
                sn.created_at,
                ua.full_name AS created_by,
                a.session_name,
                STRING_AGG(DISTINCT tg.group_name, ', ') AS group_name

            FROM supervisor_notices sn

            JOIN user_accounts ua
                ON ua.user_id = sn.created_by_user_id

            JOIN academic_sessions a
                ON a.session_id = sn.thesis_session_id

            JOIN supervisor_notice_groups sng
                ON sng.notice_id = sn.notice_id

            JOIN thesis_groups tg
                ON tg.group_id = sng.group_id
                AND tg.thesis_session_id = sn.thesis_session_id

            JOIN thesis_group_members tgm
                ON tgm.group_id = tg.group_id
                AND tgm.thesis_session_id = sn.thesis_session_id

            JOIN thesis_enrollments te
                ON te.enrollment_id = tgm.enrollment_id
                AND te.thesis_session_id = sn.thesis_session_id

            JOIN students s
                ON s.student_id = te.student_id

            WHERE s.user_id = $1

            GROUP BY
                sn.notice_id,
                sn.title,
                sn.description,
                sn.created_at,
                ua.full_name,
                a.session_name

            ORDER BY sn.created_at DESC
            `,
            [userId]
        );


        return res.status(200).json({
            success: true,
            chairmanNotices: chairmanResult.rows,
            supervisorNotices: supervisorResult.rows
        });

    } catch (error) {
        console.error("Get Student Notices Error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to retrieve notices."
        });
    }
};

module.exports = {
    getStudentNotices
};
