
const pool = require("../../db");

// Get meetings assigned to the logged-in student's thesis group
const getStudentMeetings = async (req, res) => {
    try {
        const userId = req.user.user_id;

        if (req.user.account_type !== "student") {
            return res.status(403).json({
                success: false,
                message: "Access denied. Student account required.",
            });
        }

        const result = await pool.query(
            `
            SELECT
                m.meeting_id,
                m.thesis_session_id,
                a.session_name,
                m.meeting_date,
                m.meeting_time,
                m.meeting_type,
                m.meeting_link,
                m.meeting_location,
                m.notes,

                CASE
                    WHEN LOWER(TRIM(m.status)) = 'cancelled'
                        THEN 'Cancelled'

                    WHEN (
                        m.meeting_date + m.meeting_time
                    ) <= CURRENT_TIMESTAMP
                        THEN 'Completed'

                    ELSE 'Upcoming'
                END AS status,

                m.created_by_user_id,
                creator.full_name AS created_by_name,

                CASE
                    WHEN EXISTS (
                        SELECT 1
                        FROM supervisor_meeting_groups smg_role
                        JOIN thesis_group_members tgm_role
                            ON tgm_role.group_id = smg_role.group_id
                            AND tgm_role.thesis_session_id = smg_role.thesis_session_id
                        JOIN thesis_enrollments te_role
                            ON te_role.enrollment_id = tgm_role.enrollment_id
                            AND te_role.thesis_session_id = tgm_role.thesis_session_id
                        JOIN students s_role
                            ON s_role.student_id = te_role.student_id
                        JOIN thesis_submissions ts_role
                            ON ts_role.student_user_id = s_role.user_id::TEXT
                            AND ts_role.submission_type = 'proposal'
                            AND ts_role.review_status = 'Approved'
                            AND ts_role.academic_session_id = smg_role.thesis_session_id
                        WHERE smg_role.meeting_id = m.meeting_id
                            AND s_role.user_id = $1
                            AND ts_role.supervisor_teacher_id = creator_teacher.teacher_id
                    ) THEN 'Supervisor'

                    WHEN EXISTS (
                        SELECT 1
                        FROM supervisor_meeting_groups smg_role
                        JOIN thesis_group_members tgm_role
                            ON tgm_role.group_id = smg_role.group_id
                            AND tgm_role.thesis_session_id = smg_role.thesis_session_id
                        JOIN thesis_enrollments te_role
                            ON te_role.enrollment_id = tgm_role.enrollment_id
                            AND te_role.thesis_session_id = tgm_role.thesis_session_id
                        JOIN students s_role
                            ON s_role.student_id = te_role.student_id
                        JOIN thesis_submissions ts_role
                            ON ts_role.student_user_id = s_role.user_id::TEXT
                            AND ts_role.submission_type = 'proposal'
                            AND ts_role.review_status = 'Approved'
                            AND ts_role.academic_session_id = smg_role.thesis_session_id
                        WHERE smg_role.meeting_id = m.meeting_id
                            AND s_role.user_id = $1
                            AND ts_role.co_supervisor_teacher_id = creator_teacher.teacher_id
                    ) THEN 'Co-Supervisor'

                    ELSE 'Teacher'
                END AS teacher_role,

                ARRAY_AGG(DISTINCT smg.group_id) AS group_ids,

                STRING_AGG(
                    DISTINCT ts.thesis_title,
                    ', '
                ) AS thesis_titles

            FROM supervisor_meetings m

            JOIN academic_sessions a
                ON a.session_id = m.thesis_session_id

            JOIN supervisor_meeting_groups smg
                ON smg.meeting_id = m.meeting_id

            JOIN thesis_groups tg
                ON tg.group_id = smg.group_id
                AND tg.thesis_session_id = smg.thesis_session_id

            JOIN thesis_group_members tgm
                ON tgm.group_id = tg.group_id
                AND tgm.thesis_session_id = tg.thesis_session_id

            JOIN thesis_enrollments te
                ON te.enrollment_id = tgm.enrollment_id
                AND te.thesis_session_id = tgm.thesis_session_id

            JOIN students s
                ON s.student_id = te.student_id

            JOIN user_accounts creator
                ON creator.user_id = m.created_by_user_id

            LEFT JOIN teachers creator_teacher
                ON creator_teacher.user_id = creator.user_id

            LEFT JOIN thesis_submissions ts
                ON ts.student_user_id = s.user_id::TEXT
                AND ts.submission_type = 'proposal'
                AND ts.review_status = 'Approved'
                AND ts.academic_session_id = m.thesis_session_id

            WHERE s.user_id = $1
                AND LOWER(TRIM(m.status)) <> 'cancelled'

            GROUP BY
                m.meeting_id,
                a.session_name,
                creator.full_name,
                creator_teacher.teacher_id

            ORDER BY
                m.meeting_date ASC,
                m.meeting_time ASC
            `,
            [userId]
        );

        return res.status(200).json({
            success: true,
            meetings: result.rows,
        });

    } catch (error) {
        console.error("Get Student Meetings Error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to retrieve meetings.",
        });
    }
};

module.exports = {
    getStudentMeetings,
};
