
const pool = require("../../db");

// =====================================================
// HELPER: GET SESSIONS ACCESSIBLE TO THE CURRENT USER
//
// Director and Teacher:
// Only sessions where the user is appointed Chairman.
// No automatic access to all sessions.
// =====================================================

const getAccessibleSessions = async (req) => {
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
        [req.user.user_id]
    );

    return result.rows;
};


// =====================================================
// HELPER: CHECK ACCESS TO A PARTICULAR SESSION
// =====================================================

const hasSessionAccess = async (req, sessionName) => {
    const accessibleSessions = await getAccessibleSessions(req);

    return accessibleSessions.some(
        (session) => session.session_name === sessionName
    );
};


// =====================================================
// GET /api/submission-periods/sessions
// Return only sessions where the user is Chairman.
// =====================================================

const listAvailableSessions = async (req, res) => {
    try {
        const accessibleSessions = await getAccessibleSessions(req);

        const sessions = accessibleSessions
            .map((session) => ({
                session: session.session_name
            }))
            .sort((a, b) => {
                const yearA = parseInt(a.session.split("-")[0], 10);
                const yearB = parseInt(b.session.split("-")[0], 10);

                return yearB - yearA ||
                    b.session.localeCompare(a.session);
            });

        return res.status(200).json(sessions);

    } catch (error) {
        console.error(
            "Error fetching accessible academic sessions:",
            error
        );

        return res.status(500).json({
            message: "Failed to fetch academic sessions."
        });
    }
};


// =====================================================
// GET /api/submission-periods
// Return submission periods only for appointed sessions.
// =====================================================

const getSubmissionPeriods = async (req, res) => {
    try {
        const accessibleSessions = await getAccessibleSessions(req);

        const sessionNames = accessibleSessions.map(
            (session) => session.session_name
        );

        const result = await pool.query(
            `
            SELECT
                id,
                session,
                type,
                description,
                status,
                TO_CHAR(start_date, 'YYYY-MM-DD') AS "startDate",
                TO_CHAR(end_date, 'YYYY-MM-DD') AS "endDate",
                created_at AS "createdAt"
            FROM submission_periods
            WHERE session = ANY($1::text[])
            ORDER BY id DESC
            `,
            [sessionNames]
        );

        return res.status(200).json(result.rows);

    } catch (error) {
        console.error("Fetch submission periods error:", error);

        return res.status(500).json({
            message: "Failed to fetch submission periods."
        });
    }
};


// =====================================================
// POST /api/submission-periods
// Create, update, or reopen a submission period.
// Only for appointed Chairman sessions.
// =====================================================

const openSubmissionPeriod = async (req, res) => {
    try {
        const {
            session,
            type,
            description,
            startDate,
            endDate
        } = req.body;

        // Validate required fields.
        if (
            typeof session !== "string" ||
            !session.trim() ||
            typeof type !== "string" ||
            !type.trim() ||
            !startDate ||
            !endDate
        ) {
            return res.status(400).json({
                message: "Session, type, start date, and end date are required."
            });
        }

        const selectedSession = session.trim();

        // Validate date format and actual date values.
        const isValidDate = (value) => {
            if (
                typeof value !== "string" ||
                !/^\d{4}-\d{2}-\d{2}$/.test(value)
            ) {
                return false;
            }

            const date = new Date(`${value}T00:00:00Z`);

            return (
                !Number.isNaN(date.getTime()) &&
                date.toISOString().slice(0, 10) === value
            );
        };

        if (
            !isValidDate(startDate) ||
            !isValidDate(endDate)
        ) {
            return res.status(400).json({
                message: "Please provide valid dates."
            });
        }

        if (endDate < startDate) {
            return res.status(400).json({
                message: "End date cannot be before start date."
            });
        }

        // Verify that the academic session exists.
        const sessionResult = await pool.query(
            `
            SELECT session_id
            FROM academic_sessions
            WHERE session_name = $1
            `,
            [selectedSession]
        );

        if (sessionResult.rowCount === 0) {
            return res.status(400).json({
                message: "The selected academic session does not exist."
            });
        }

        // Verify Chairman appointment for this session.
        const allowed = await hasSessionAccess(
            req,
            selectedSession
        );

        if (!allowed) {
            return res.status(403).json({
                message: "You are not appointed as Chairman for this academic session."
            });
        }

        // Create, update, or reopen the submission period.
        const result = await pool.query(
            `
            INSERT INTO submission_periods (
                session,
                type,
                description,
                start_date,
                end_date,
                status,
                created_by
            )
            VALUES ($1, $2, $3, $4, $5, TRUE, $6)

            ON CONFLICT (session, type)
            DO UPDATE SET
                description = EXCLUDED.description,
                start_date = EXCLUDED.start_date,
                end_date = EXCLUDED.end_date,
                status = TRUE,
                updated_at = CURRENT_TIMESTAMP

            RETURNING
                id,
                session,
                type,
                description,
                status,
                TO_CHAR(start_date, 'YYYY-MM-DD') AS "startDate",
                TO_CHAR(end_date, 'YYYY-MM-DD') AS "endDate",
                created_at AS "createdAt"
            `,
            [
                selectedSession,
                type.trim(),
                typeof description === "string"
                    ? description.trim()
                    : "",
                startDate,
                endDate,
                req.user?.user_id || req.user?.id || null
            ]
        );

        return res.status(201).json({
            message: "Submission period opened successfully.",
            submissionPeriod: result.rows[0]
        });

    } catch (error) {
        console.error("Open submission period error:", error);

        return res.status(500).json({
            message: "Failed to open submission period."
        });
    }
};


// =====================================================
// PATCH /api/submission-periods/:id/close
// Close a submission period.
// Only for appointed Chairman sessions.
// =====================================================

const closeSubmissionPeriod = async (req, res) => {
    try {
        const { id } = req.params;

        // Validate submission period ID.
        if (!/^\d+$/.test(id)) {
            return res.status(400).json({
                message: "Invalid submission period ID."
            });
        }

        // Find the submission period.
        const periodResult = await pool.query(
            `
            SELECT
                id,
                session
            FROM submission_periods
            WHERE id = $1
            `,
            [Number(id)]
        );

        if (periodResult.rowCount === 0) {
            return res.status(404).json({
                message: "Submission period not found."
            });
        }

        const period = periodResult.rows[0];

        // Verify Chairman appointment for this period's session.
        const allowed = await hasSessionAccess(
            req,
            period.session
        );

        if (!allowed) {
            return res.status(403).json({
                message: "You are not appointed as Chairman for this academic session."
            });
        }

        // Close the submission period.
        const result = await pool.query(
            `
            UPDATE submission_periods
            SET
                status = FALSE,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $1
            RETURNING
                id,
                session,
                type,
                status
            `,
            [Number(id)]
        );

        return res.status(200).json({
            message: "Submission period closed successfully.",
            submissionPeriod: result.rows[0]
        });

    } catch (error) {
        console.error("Close submission period error:", error);

        return res.status(500).json({
            message: "Failed to close submission period."
        });
    }
};


// =====================================================
// EXPORTS
// =====================================================

module.exports = {
    listAvailableSessions,
    getSubmissionPeriods,
    openSubmissionPeriod,
    closeSubmissionPeriod
};
