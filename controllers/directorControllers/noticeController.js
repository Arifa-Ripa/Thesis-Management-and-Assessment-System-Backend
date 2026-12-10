
const pool = require("../../db");

// =========================================
// GET ALL NOTICES
// =========================================
const getAllNotices = async (req, res) => {
    try {
        const result = await pool.query(`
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
                ON n.thesis_session_id = a.session_id
            ORDER BY n.created_at DESC
        `);

        res.status(200).json(result.rows);

    } catch (error) {
        console.error("Get notices error:", error);
        res.status(500).json({
            message: "Failed to fetch notices."
        });
    }
};


// =========================================
// CREATE NOTICE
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
            "All Users",
            "Thesis Committee Members",
            "Students"
        ];

        if (
            !title?.trim() ||
            !description?.trim() ||
            !allowedAudiences.includes(audience)
        ) {
            return res.status(400).json({
                message: "Please provide valid notice information."
            });
        }

        let thesisSessionId = null;

        if (audience !== "All Users") {
            const parsedSessionId = Number(session_id);

            if (
                !Number.isInteger(parsedSessionId) ||
                parsedSessionId <= 0
            ) {
                return res.status(400).json({
                    message: "Please select a valid thesis session."
                });
            }

            const sessionResult = await pool.query(
                `SELECT session_id
                 FROM academic_sessions
                 WHERE session_id = $1`,
                [parsedSessionId]
            );

            if (sessionResult.rows.length === 0) {
                return res.status(400).json({
                    message: "Selected thesis session does not exist."
                });
            }

            thesisSessionId = parsedSessionId;

        } else if (session_id) {
            return res.status(400).json({
                message: "All Users notices must not have a thesis session."
            });
        }

        const result = await pool.query(
            `INSERT INTO notices (
                title,
                description,
                audience_category,
                thesis_session_id,
                created_by_user_id
            )
            VALUES ($1, $2, $3, $4, $5)
            RETURNING *`,
            [
                title.trim(),
                description.trim(),
                audience,
                thesisSessionId,
                req.user.user_id
            ]
        );

        res.status(201).json({
            message: "Notice created successfully.",
            notice: result.rows[0]
        });

    } catch (error) {
        console.error("Create notice error:", error);
        res.status(500).json({
            message: "Failed to create notice."
        });
    }
};


// =========================================
// UPDATE NOTICE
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

        const allowedAudiences = [
            "All Users",
            "Thesis Committee Members",
            "Students"
        ];

        if (
            !title?.trim() ||
            !description?.trim() ||
            !allowedAudiences.includes(audience)
        ) {
            return res.status(400).json({
                message: "Please provide valid notice information."
            });
        }

        let thesisSessionId = null;

        if (audience !== "All Users") {
            const parsedSessionId = Number(session_id);

            if (
                !Number.isInteger(parsedSessionId) ||
                parsedSessionId <= 0
            ) {
                return res.status(400).json({
                    message: "Please select a valid thesis session."
                });
            }

            const sessionResult = await pool.query(
                `SELECT session_id
                 FROM academic_sessions
                 WHERE session_id = $1`,
                [parsedSessionId]
            );

            if (sessionResult.rows.length === 0) {
                return res.status(400).json({
                    message: "Selected thesis session does not exist."
                });
            }

            thesisSessionId = parsedSessionId;

        } else if (session_id) {
            return res.status(400).json({
                message: "All Users notices must not have a thesis session."
            });
        }

        const result = await pool.query(
            `UPDATE notices
             SET
                title = $1,
                description = $2,
                audience_category = $3,
                thesis_session_id = $4,
                updated_at = CURRENT_TIMESTAMP
             WHERE notice_id = $5
             RETURNING *`,
            [
                title.trim(),
                description.trim(),
                audience,
                thesisSessionId,
                noticeId
            ]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "Notice not found."
            });
        }

        res.status(200).json({
            message: "Notice updated successfully.",
            notice: result.rows[0]
        });

    } catch (error) {
        console.error("Update notice error:", error);
        res.status(500).json({
            message: "Failed to update notice."
        });
    }
};


// =========================================
// DELETE NOTICE
// =========================================
const deleteNotice = async (req, res) => {
    try {
        const { noticeId } = req.params;

        const result = await pool.query(
            `DELETE FROM notices
             WHERE notice_id = $1
             RETURNING notice_id`,
            [noticeId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "Notice not found."
            });
        }

        res.status(200).json({
            message: "Notice deleted successfully."
        });

    } catch (error) {
        console.error("Delete notice error:", error);
        res.status(500).json({
            message: "Failed to delete notice."
        });
    }
};


// =========================================
// GET NOTICES FOR LOGGED-IN USER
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
                  AND te.status <> 'Withdrawn'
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

        res.status(200).json(result.rows);

    } catch (error) {
        console.error("Get my notices error:", error);
        res.status(500).json({
            message: "Failed to fetch your notices."
        });
    }
};


module.exports = {
    getAllNotices,
    createNotice,
    updateNotice,
    deleteNotice,
    getMyNotices
};
