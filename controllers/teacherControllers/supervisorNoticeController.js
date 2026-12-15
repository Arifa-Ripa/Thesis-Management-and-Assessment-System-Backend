
const pool = require("../../db");

// =============================================
// GET ASSIGNED GROUPS
// =============================================
const getAssignedGroups = async (req, res) => {
    try {
        const userId = req.user.user_id;

        const result = await pool.query(
            `
            SELECT
                g.group_id AS id,
                g.group_name,
                g.thesis_session_id AS session_id,
                a.session_name,

                COALESCE(
                    jsonb_agg(DISTINCT ua.full_name)
                    FILTER (WHERE ua.full_name IS NOT NULL),
                    '[]'::jsonb
                ) AS students

            FROM teachers t

            JOIN thesis_submissions ts
                ON (
                    ts.supervisor_teacher_id = t.teacher_id
                    OR ts.co_supervisor_teacher_id = t.teacher_id
                )

            JOIN thesis_groups g
                ON g.group_id = ts.group_id
                AND g.thesis_session_id = ts.academic_session_id

            JOIN academic_sessions a
                ON a.session_id = g.thesis_session_id

            LEFT JOIN thesis_group_members gm
                ON gm.group_id = g.group_id
                AND gm.thesis_session_id = g.thesis_session_id

            LEFT JOIN thesis_enrollments e
                ON e.enrollment_id = gm.enrollment_id

            LEFT JOIN students s
                ON s.student_id = e.student_id

            LEFT JOIN user_accounts ua
                ON ua.user_id = s.user_id

            WHERE t.user_id = $1
              AND ts.submission_type = 'proposal'

            GROUP BY
                g.group_id,
                g.group_name,
                g.thesis_session_id,
                a.session_name

            ORDER BY
                a.session_name DESC,
                g.group_name ASC
            `,
            [userId]
        );

        return res.status(200).json({
            groups: result.rows
        });

    } catch (error) {
        console.error("Get assigned groups error:", error);

        return res.status(500).json({
            message: "Failed to retrieve assigned groups."
        });
    }
};


// =============================================
// GET CHAIRMAN NOTICES
// =============================================
const getDirectorNotices = async (req, res) => {
    try {
        const userId = req.user.user_id;

        const result = await pool.query(
            `
            SELECT
                n.notice_id,
                n.title,
                n.description,
                n.audience_category,
                n.thesis_session_id,
                a.session_name,
                n.created_at,
                creator.full_name AS created_by

            FROM notices n

            JOIN user_accounts creator
                ON creator.user_id = n.created_by_user_id

            LEFT JOIN academic_sessions a
                ON a.session_id = n.thesis_session_id

            WHERE n.audience_category = 'Thesis Committee Members'

              -- The logged-in teacher must be a member
              -- of a committee in this thesis session.
              AND EXISTS (
                  SELECT 1
                  FROM teachers recipient

                  JOIN thesis_committee_members tcm
                      ON tcm.teacher_id = recipient.teacher_id

                  JOIN thesis_committees tc
                      ON tc.committee_id = tcm.committee_id

                  WHERE recipient.user_id = $1
                    AND tc.academic_session_id = n.thesis_session_id
              )

              -- The notice creator must be the Chairman
              -- appointed for this thesis session.
              AND EXISTS (
                  SELECT 1
                  FROM teachers chairman

                  JOIN thesis_committees chairman_tc
                      ON chairman_tc.chairman_teacher_id = chairman.teacher_id

                  WHERE chairman.user_id = n.created_by_user_id
                    AND chairman_tc.academic_session_id = n.thesis_session_id
              )

            ORDER BY n.created_at DESC
            `,
            [userId]
        );

        return res.status(200).json({
            notices: result.rows
        });

    } catch (error) {
        console.error("Get Chairman notices error:", error);

        return res.status(500).json({
            message: "Failed to retrieve Chairman notices."
        });
    }
};


// =============================================
// GET MY NOTICES
// =============================================
const getMyNotices = async (req, res) => {
    try {
        const userId = req.user.user_id;

        const result = await pool.query(
            `
            SELECT
                sn.notice_id,
                sn.title,
                sn.description,
                sn.thesis_session_id,
                a.session_name,
                sn.created_at,

                COALESCE(
                    (
                        SELECT jsonb_agg(
                            jsonb_build_object(
                                'group_id', g.group_id,
                                'group_name', g.group_name
                            )
                            ORDER BY g.group_name
                        )

                        FROM supervisor_notice_groups sng

                        JOIN thesis_groups g
                            ON g.group_id = sng.group_id

                        WHERE sng.notice_id = sn.notice_id
                    ),
                    '[]'::jsonb
                ) AS groups,

                COALESCE(
                    (
                        SELECT jsonb_agg(DISTINCT ua.full_name)

                        FROM supervisor_notice_groups sng

                        JOIN thesis_group_members gm
                            ON gm.group_id = sng.group_id

                        JOIN thesis_enrollments e
                            ON e.enrollment_id = gm.enrollment_id

                        JOIN students s
                            ON s.student_id = e.student_id

                        JOIN user_accounts ua
                            ON ua.user_id = s.user_id

                        WHERE sng.notice_id = sn.notice_id
                    ),
                    '[]'::jsonb
                ) AS students

            FROM supervisor_notices sn

            JOIN academic_sessions a
                ON a.session_id = sn.thesis_session_id

            WHERE sn.created_by_user_id = $1

            ORDER BY sn.created_at DESC
            `,
            [userId]
        );

        return res.status(200).json({
            notices: result.rows
        });

    } catch (error) {
        console.error("Get my notices error:", error);

        return res.status(500).json({
            message: "Failed to retrieve your notices."
        });
    }
};


// =============================================
// CREATE NOTICE
// =============================================
const createNotice = async (req, res) => {
    const client = await pool.connect();

    try {
        const userId = req.user.user_id;

        const {
            session_id,
            groups,
            title,
            description
        } = req.body;

        // Validate required fields
        if (
            !session_id ||
            !Array.isArray(groups) ||
            groups.length === 0 ||
            !title ||
            !description ||
            !title.trim() ||
            !description.trim()
        ) {
            return res.status(400).json({
                message: "Please provide a session, groups, title and description."
            });
        }

        const sessionId = Number(session_id);

        const groupIds = [...new Set(groups.map(Number))];

        if (
            !Number.isInteger(sessionId) ||
            sessionId <= 0 ||
            groupIds.some(
                id => !Number.isInteger(id) || id <= 0
            )
        ) {
            return res.status(400).json({
                message: "Invalid session or group ID."
            });
        }

        // Verify the selected session exists
        const sessionResult = await client.query(
            `
            SELECT session_id
            FROM academic_sessions
            WHERE session_id = $1
            `,
            [sessionId]
        );

        if (sessionResult.rowCount === 0) {
            return res.status(400).json({
                message: "Selected thesis session does not exist."
            });
        }

        await client.query("BEGIN");

        // Verify every selected group is assigned to this supervisor
        const assignedGroupsResult = await client.query(
            `
            SELECT DISTINCT g.group_id

            FROM teachers t

            JOIN thesis_submissions ts
                ON (
                    ts.supervisor_teacher_id = t.teacher_id
                    OR ts.co_supervisor_teacher_id = t.teacher_id
                )

            JOIN thesis_groups g
                ON g.group_id = ts.group_id
                AND g.thesis_session_id = ts.academic_session_id

            WHERE t.user_id = $1
              AND ts.submission_type = 'proposal'
              AND g.thesis_session_id = $2
              AND g.group_id = ANY($3::integer[])
            `,
            [userId, sessionId, groupIds]
        );

        if (assignedGroupsResult.rowCount !== groupIds.length) {
            await client.query("ROLLBACK");

            return res.status(403).json({
                message: "One or more selected groups are not assigned to you in this thesis session."
            });
        }

        // Insert notice
        const noticeResult = await client.query(
            `
            INSERT INTO supervisor_notices (
                created_by_user_id,
                thesis_session_id,
                title,
                description
            )
            VALUES ($1, $2, $3, $4)

            RETURNING
                notice_id,
                title,
                description,
                thesis_session_id,
                created_at
            `,
            [
                userId,
                sessionId,
                title.trim(),
                description.trim()
            ]
        );

        const noticeId = noticeResult.rows[0].notice_id;

        // Insert selected recipient groups
        for (const groupId of groupIds) {
            await client.query(
                `
                INSERT INTO supervisor_notice_groups (
                    notice_id,
                    group_id
                )
                VALUES ($1, $2)
                `,
                [noticeId, groupId]
            );
        }

        await client.query("COMMIT");

        return res.status(201).json({
            message: "Notice created successfully.",
            notice: {
                ...noticeResult.rows[0],
                groups: groupIds
            }
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("Create supervisor notice error:", error);

        return res.status(500).json({
            message: "Failed to create notice."
        });

    } finally {
        client.release();
    }
};


module.exports = {
    getAssignedGroups,
    getDirectorNotices,
    getMyNotices,
    createNotice
};
