
const pool = require("../../db");

// =====================================================
// HELPER: GET SESSIONS WHERE CURRENT USER IS CHAIRMAN
// Applies equally to Teacher and Director accounts.
// =====================================================

const getAccessibleSessions = async (userId) => {
    const result = await pool.query(
        `
        SELECT DISTINCT
            a.session_id,
            a.session_name
        FROM teachers t
        INNER JOIN thesis_committees tc
            ON tc.chairman_teacher_id = t.teacher_id
        INNER JOIN academic_sessions a
            ON a.session_id = tc.academic_session_id
        WHERE t.user_id = $1
          AND t.teacher_category = 'faculty'
        ORDER BY a.session_name DESC
        `,
        [userId]
    );

    return result.rows;
};


// =====================================================
// HELPER: CHECK ACCESS TO A SESSION
// =====================================================

const hasSessionAccess = async (userId, sessionId) => {
    const result = await pool.query(
        `
        SELECT EXISTS (
            SELECT 1
            FROM teachers t
            INNER JOIN thesis_committees tc
                ON tc.chairman_teacher_id = t.teacher_id
            WHERE t.user_id = $1
              AND t.teacher_category = 'faculty'
              AND tc.academic_session_id = $2
        ) AS has_access
        `,
        [userId, sessionId]
    );

    return result.rows[0].has_access;
};


// =====================================================
// HELPER: VERIFY NOTICE SESSION ACCESS
// =====================================================

const verifyNoticeSessionAccess = async (userId, sessionId) => {
    if (!sessionId) {
        return false;
    }

    return hasSessionAccess(userId, sessionId);
};


// =========================================
// GET CHAIRMAN'S ACCESSIBLE SESSIONS
// Used to populate Create/Edit Notice session dropdown.
// =========================================

const getChairmanSessions = async (req, res) => {
    try {
        const userId = req.user.user_id;

        const sessions = await getAccessibleSessions(userId);

        return res.status(200).json(sessions);

    } catch (error) {
        console.error("Get Chairman sessions error:", error);

        return res.status(500).json({
            message: "Failed to fetch available sessions."
        });
    }
};


// =========================================
// GET ALL NOTICES
// Only notices for appointed Chairman sessions.
// =========================================

const getAllNotices = async (req, res) => {
    try {
        const accessibleSessions = await getAccessibleSessions(
            req.user.user_id
        );

        const sessionIds = accessibleSessions.map(
            (session) => session.session_id
        );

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
                n.updated_at
            FROM notices n
            INNER JOIN academic_sessions a
                ON n.thesis_session_id = a.session_id
            WHERE n.thesis_session_id = ANY($1::integer[])
            ORDER BY n.created_at DESC
            `,
            [sessionIds]
        );

        return res.status(200).json(result.rows);

    } catch (error) {
        console.error("Get notices error:", error);

        return res.status(500).json({
            message: "Failed to fetch notices."
        });
    }
};


// =========================================
// CREATE NOTICE
// Only for appointed Chairman sessions.
// =========================================

const createNotice = async (req, res) => {
    try {
        const {
            title,
            description,
            audience,
            session_id
        } = req.body;

        const allowedAudiences = [
            "Thesis Committee Members",
            "Students"
        ];

        if (
            !title?.trim() ||
            !description?.trim() ||
            !allowedAudiences.includes(audience)
        ) {
            return res.status(400).json({
                message: "Please provide valid notice information. Chairman notices must target a specific session."
            });
        }

        const parsedSessionId = Number(session_id);

        if (
            !Number.isInteger(parsedSessionId) ||
            parsedSessionId <= 0
        ) {
            return res.status(400).json({
                message: "Please select a valid thesis session."
            });
        }

        // Verify that the session exists.
        const sessionResult = await pool.query(
            `
            SELECT session_id
            FROM academic_sessions
            WHERE session_id = $1
            `,
            [parsedSessionId]
        );

        if (sessionResult.rowCount === 0) {
            return res.status(400).json({
                message: "Selected thesis session does not exist."
            });
        }

        // Verify Chairman appointment for this session.
        const allowed = await verifyNoticeSessionAccess(
            req.user.user_id,
            parsedSessionId
        );

        if (!allowed) {
            return res.status(403).json({
                message: "You are not appointed as Chairman for this academic session."
            });
        }

        const result = await pool.query(
            `
            INSERT INTO notices (
                title,
                description,
                audience_category,
                thesis_session_id,
                created_by_user_id
            )
            VALUES ($1, $2, $3, $4, $5)
            RETURNING *
            `,
            [
                title.trim(),
                description.trim(),
                audience,
                parsedSessionId,
                req.user.user_id
            ]
        );

        return res.status(201).json({
            message: "Notice created successfully.",
            notice: result.rows[0]
        });

    } catch (error) {
        console.error("Create notice error:", error);

        return res.status(500).json({
            message: "Failed to create notice."
        });
    }
};


// =========================================
// UPDATE NOTICE
// Only notices belonging to appointed sessions.
// =========================================

const updateNotice = async (req, res) => {
    try {
        const { noticeId } = req.params;

        const {
            title,
            description,
            audience,
            session_id
        } = req.body;

        if (!/^\d+$/.test(noticeId)) {
            return res.status(400).json({
                message: "Invalid notice ID."
            });
        }

        const allowedAudiences = [
            "Thesis Committee Members",
            "Students"
        ];

        if (
            !title?.trim() ||
            !description?.trim() ||
            !allowedAudiences.includes(audience)
        ) {
            return res.status(400).json({
                message: "Please provide valid notice information. Chairman notices must target a specific session."
            });
        }

        // Find the existing notice.
        const existingNotice = await pool.query(
            `
            SELECT
                notice_id,
                thesis_session_id
            FROM notices
            WHERE notice_id = $1
            `,
            [Number(noticeId)]
        );

        if (existingNotice.rowCount === 0) {
            return res.status(404).json({
                message: "Notice not found."
            });
        }

        // Verify access to the existing notice's session.
        const existingSessionId =
            existingNotice.rows[0].thesis_session_id;

        const existingAccess = await verifyNoticeSessionAccess(
            req.user.user_id,
            existingSessionId
        );

        if (!existingAccess) {
            return res.status(403).json({
                message: "You are not authorized to update this notice."
            });
        }

        const parsedSessionId = Number(session_id);

        if (
            !Number.isInteger(parsedSessionId) ||
            parsedSessionId <= 0
        ) {
            return res.status(400).json({
                message: "Please select a valid thesis session."
            });
        }

        // Verify access to the new session as well.
        const newSessionAccess = await verifyNoticeSessionAccess(
            req.user.user_id,
            parsedSessionId
        );

        if (!newSessionAccess) {
            return res.status(403).json({
                message: "You are not appointed as Chairman for the selected academic session."
            });
        }

        const result = await pool.query(
            `
            UPDATE notices
            SET
                title = $1,
                description = $2,
                audience_category = $3,
                thesis_session_id = $4,
                updated_at = CURRENT_TIMESTAMP
            WHERE notice_id = $5
            RETURNING *
            `,
            [
                title.trim(),
                description.trim(),
                audience,
                parsedSessionId,
                Number(noticeId)
            ]
        );

        return res.status(200).json({
            message: "Notice updated successfully.",
            notice: result.rows[0]
        });

    } catch (error) {
        console.error("Update notice error:", error);

        return res.status(500).json({
            message: "Failed to update notice."
        });
    }
};


// =========================================
// DELETE NOTICE
// Only notices belonging to appointed sessions.
// =========================================

const deleteNotice = async (req, res) => {
    try {
        const { noticeId } = req.params;

        if (!/^\d+$/.test(noticeId)) {
            return res.status(400).json({
                message: "Invalid notice ID."
            });
        }

        // Find the notice and its session.
        const existingNotice = await pool.query(
            `
            SELECT
                notice_id,
                thesis_session_id
            FROM notices
            WHERE notice_id = $1
            `,
            [Number(noticeId)]
        );

        if (existingNotice.rowCount === 0) {
            return res.status(404).json({
                message: "Notice not found."
            });
        }

        const sessionId =
            existingNotice.rows[0].thesis_session_id;

        // Verify Chairman appointment.
        const allowed = await verifyNoticeSessionAccess(
            req.user.user_id,
            sessionId
        );

        if (!allowed) {
            return res.status(403).json({
                message: "You are not authorized to delete this notice."
            });
        }

        await pool.query(
            `
            DELETE FROM notices
            WHERE notice_id = $1
            `,
            [Number(noticeId)]
        );

        return res.status(200).json({
            message: "Notice deleted successfully."
        });

    } catch (error) {
        console.error("Delete notice error:", error);

        return res.status(500).json({
            message: "Failed to delete notice."
        });
    }
};


// =========================================
// GET NOTICES FOR LOGGED-IN USER
// Existing recipient-based notification logic.
// This does not grant notice-management access.
// =========================================

const getMyNotices = async (req, res) => {
    try {
        const userId = req.user.user_id;

        const result = await pool.query(
            `
            WITH student_sessions AS (
                SELECT DISTINCT
                    te.thesis_session_id
                FROM students s
                JOIN thesis_enrollments te
                    ON te.student_id = s.student_id
                WHERE s.user_id = $1
                  AND LOWER(COALESCE(te.status, '')) <> 'withdrawn'
            ),

            current_teacher AS (
                SELECT teacher_id
                FROM teachers
                WHERE user_id = $1
            ),

            teacher_sessions AS (
                -- Regular committee members
                SELECT DISTINCT
                    tc.academic_session_id AS thesis_session_id
                FROM current_teacher ct
                JOIN thesis_committee_members tcm
                    ON tcm.teacher_id = ct.teacher_id
                JOIN thesis_committees tc
                    ON tc.committee_id = tcm.committee_id

                UNION

                -- Committee chairman
                SELECT DISTINCT
                    tc.academic_session_id
                FROM current_teacher ct
                JOIN thesis_committees tc
                    ON tc.chairman_teacher_id = ct.teacher_id

                UNION

                -- External examiner
                SELECT DISTINCT
                    tc.academic_session_id
                FROM current_teacher ct
                JOIN thesis_committees tc
                    ON tc.external_examiner_teacher_id = ct.teacher_id

                UNION

                -- Supervisor
                SELECT DISTINCT
                    ts.academic_session_id
                FROM current_teacher ct
                JOIN thesis_submissions ts
                    ON ts.supervisor_teacher_id = ct.teacher_id

                UNION

                -- Co-supervisor
                SELECT DISTINCT
                    ts.academic_session_id
                FROM current_teacher ct
                JOIN thesis_submissions ts
                    ON ts.co_supervisor_teacher_id = ct.teacher_id
            )

            SELECT
                n.notice_id,
                n.title,
                n.description,
                n.audience_category,
                n.thesis_session_id,
                a.session_name,
                n.created_at
            FROM notices n
            LEFT JOIN academic_sessions a
                ON a.session_id = n.thesis_session_id
            WHERE
                -- General notices
                n.audience_category = 'All Users'

                OR

                -- Notices for students
                (
                    n.audience_category = 'Students'
                    AND EXISTS (
                        SELECT 1
                        FROM student_sessions ss
                        WHERE ss.thesis_session_id =
                              n.thesis_session_id
                    )
                )

                OR

                -- Notices for thesis committee members
                (
                    n.audience_category = 'Thesis Committee Members'
                    AND EXISTS (
                        SELECT 1
                        FROM teacher_sessions ts
                        WHERE ts.thesis_session_id =
                              n.thesis_session_id
                    )
                )

            ORDER BY n.created_at DESC
            `,
            [userId]
        );

        return res.status(200).json(result.rows);

    } catch (error) {
        console.error("Get my notices error:", error);

        return res.status(500).json({
            message: "Failed to fetch your notices."
        });
    }
};


// =========================================
// EXPORTS
// =========================================

module.exports = {
    getAllNotices,
    getChairmanSessions,
    createNotice,
    updateNotice,
    deleteNotice,
    getMyNotices
};
