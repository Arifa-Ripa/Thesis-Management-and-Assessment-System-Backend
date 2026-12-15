
const pool = require("../../db");

// =====================================================
// HELPER: GET SESSIONS WHERE CURRENT USER IS CHAIRMAN
// Applies equally to Director and Teacher accounts.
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
// HELPER: CHECK CHAIRMAN ACCESS TO A SESSION
// =====================================================

const hasSessionAccess = async (userId, sessionId) => {
    if (!sessionId) return false;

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
// HELPER: VALIDATE NOTICE AUDIENCE AND SESSION
// =====================================================

const validateNoticeData = async (
    userId,
    audience,
    sessionId
) => {
    const allowedAudiences = [
        "All Users",
        "Students",
        "Thesis Committee Members"
    ];

    if (!allowedAudiences.includes(audience)) {
        return {
            valid: false,
            status: 400,
            message: "Invalid notice category."
        };
    }

    // All Users does not require a thesis session.
    if (audience === "All Users") {
        return {
            valid: true,
            sessionId: null
        };
    }

    const parsedSessionId = Number(sessionId);

    if (
        !Number.isInteger(parsedSessionId) ||
        parsedSessionId <= 0
    ) {
        return {
            valid: false,
            status: 400,
            message: "Please select a valid thesis session."
        };
    }

    const sessionResult = await pool.query(
        `
        SELECT session_id
        FROM academic_sessions
        WHERE session_id = $1
        `,
        [parsedSessionId]
    );

    if (sessionResult.rowCount === 0) {
        return {
            valid: false,
            status: 400,
            message: "Selected thesis session does not exist."
        };
    }

    const hasAccess = await hasSessionAccess(
        userId,
        parsedSessionId
    );

    if (!hasAccess) {
        return {
            valid: false,
            status: 403,
            message: "You are not appointed as Chairman for the selected academic session."
        };
    }

    return {
        valid: true,
        sessionId: parsedSessionId
    };
};


// =====================================================
// HELPER: CHECK NOTICE OWNERSHIP
// =====================================================

const getOwnedNotice = async (userId, noticeId) => {
    const result = await pool.query(
        `
        SELECT
            notice_id,
            thesis_session_id,
            audience_category,
            created_by_user_id
        FROM notices
        WHERE notice_id = $1
          AND created_by_user_id = $2
        `,
        [noticeId, userId]
    );

    return result.rows[0] || null;
};


// =========================================
// GET CHAIRMAN'S ACCESSIBLE SESSIONS
// Used by the Create/Edit Notice dropdown.
// =========================================

const getChairmanSessions = async (req, res) => {
    try {
        const userId = req.user.user_id;

        const sessions = await getAccessibleSessions(userId);

        return res.status(200).json({
            sessions
        });

    } catch (error) {
        console.error("Get Chairman sessions error:", error);

        return res.status(500).json({
            message: "Failed to fetch available sessions."
        });
    }
};


// =========================================
// GET NOTICES CREATED BY CURRENT CHAIRMAN
// Includes All Users notices and notices for
// the Chairman's appointed sessions.
// =========================================

const getAllNotices = async (req, res) => {
    try {
        const userId = req.user.user_id;

        const accessibleSessions = await getAccessibleSessions(userId);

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

            LEFT JOIN academic_sessions a
                ON a.session_id = n.thesis_session_id

            WHERE n.created_by_user_id = $1
              AND (
                    n.audience_category = 'All Users'
                    OR n.thesis_session_id = ANY($2::integer[])
              )

            ORDER BY n.created_at DESC
            `,
            [userId, sessionIds]
        );

        return res.status(200).json({
            notices: result.rows
        });

    } catch (error) {
        console.error("Get notices error:", error);

        return res.status(500).json({
            message: "Failed to fetch notices."
        });
    }
};


// =========================================
// CREATE NOTICE
//
// All Users:
//   No session required.
//
// Students:
//   Only a session where the user is Chairman.
//
// Thesis Committee Members:
//   Only a session where the user is Chairman.
// =========================================

const createNotice = async (req, res) => {
    try {
        const {
            title,
            description,
            audience,
            session_id
        } = req.body;

        const userId = req.user.user_id;

        if (
            typeof title !== "string" ||
            typeof description !== "string" ||
            !title.trim() ||
            !description.trim()
        ) {
            return res.status(400).json({
                message: "Please provide a notice title and description."
            });
        }

        const validation = await validateNoticeData(
            userId,
            audience,
            session_id
        );

        if (!validation.valid) {
            return res.status(validation.status).json({
                message: validation.message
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

            RETURNING
                notice_id,
                title,
                description,
                audience_category,
                thesis_session_id,
                created_at
            `,
            [
                title.trim(),
                description.trim(),
                audience,
                validation.sessionId,
                userId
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
// Only the notice creator can update it.
// Session-based notices require Chairman access.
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

        const userId = req.user.user_id;

        if (!/^\d+$/.test(noticeId)) {
            return res.status(400).json({
                message: "Invalid notice ID."
            });
        }

        if (
            typeof title !== "string" ||
            typeof description !== "string" ||
            !title.trim() ||
            !description.trim()
        ) {
            return res.status(400).json({
                message: "Please provide a notice title and description."
            });
        }

        const existingNotice = await getOwnedNotice(
            userId,
            Number(noticeId)
        );

        if (!existingNotice) {
            return res.status(404).json({
                message: "Notice not found or you are not authorized to update it."
            });
        }

        const validation = await validateNoticeData(
            userId,
            audience,
            session_id
        );

        if (!validation.valid) {
            return res.status(validation.status).json({
                message: validation.message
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
              AND created_by_user_id = $6

            RETURNING
                notice_id,
                title,
                description,
                audience_category,
                thesis_session_id,
                created_at,
                updated_at
            `,
            [
                title.trim(),
                description.trim(),
                audience,
                validation.sessionId,
                Number(noticeId),
                userId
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
// Only the notice creator can delete it.
// =========================================

const deleteNotice = async (req, res) => {
    try {
        const { noticeId } = req.params;

        const userId = req.user.user_id;

        if (!/^\d+$/.test(noticeId)) {
            return res.status(400).json({
                message: "Invalid notice ID."
            });
        }

        const existingNotice = await getOwnedNotice(
            userId,
            Number(noticeId)
        );

        if (!existingNotice) {
            return res.status(404).json({
                message: "Notice not found or you are not authorized to delete it."
            });
        }

        // For session-specific notices, verify current Chairman access.
        if (existingNotice.audience_category !== "All Users") {
            const hasAccess = await hasSessionAccess(
                userId,
                existingNotice.thesis_session_id
            );

            if (!hasAccess) {
                return res.status(403).json({
                    message: "You are no longer appointed as Chairman for this academic session."
                });
            }
        }

        await pool.query(
            `
            DELETE FROM notices
            WHERE notice_id = $1
              AND created_by_user_id = $2
            `,
            [Number(noticeId), userId]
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
// Recipient-based visibility:
//   All Users
//   Students in the selected session
//   Committee members in the selected session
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
                -- Committee members
                SELECT DISTINCT
                    tc.academic_session_id AS thesis_session_id
                FROM current_teacher ct
                JOIN thesis_committee_members tcm
                    ON tcm.teacher_id = ct.teacher_id
                JOIN thesis_committees tc
                    ON tc.committee_id = tcm.committee_id

                UNION

                -- Chairman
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
                -- All Users notices are visible to everyone.
                n.audience_category = 'All Users'

                OR

                -- Students can see notices for their own session.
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

                -- Committee members can see notices for
                -- sessions where they belong to a committee.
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

        return res.status(200).json({
            notices: result.rows
        });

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
