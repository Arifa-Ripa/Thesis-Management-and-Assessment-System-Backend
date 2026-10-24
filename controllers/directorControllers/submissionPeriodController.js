
const pool = require("../../db");


const listAvailableSessions = async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT session_name AS session
      FROM academic_sessions
      ORDER BY
        CAST(SPLIT_PART(session_name, '-', 1) AS INTEGER) DESC,
        session_name DESC
    `);

    res.status(200).json(result.rows);
  } catch (error) {
    console.error("Error fetching academic sessions:", error);

    res.status(500).json({
      message: "Failed to fetch academic sessions",
      error: error.message
    });
  }
};

const getSubmissionPeriods = async (req, res) => {
    try {
        const result = await pool.query(`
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
            ORDER BY id DESC
        `);

        res.status(200).json(result.rows);
    } catch (error) {
        console.error("Fetch submission periods error:", error);
        res.status(500).json({
            message: "Failed to fetch submission periods."
        });
    }
};

// POST /api/submission-periods
// Create a period or reopen/update the same session + type.
const openSubmissionPeriod = async (req, res) => {
    try {
        const {
            session,
            type,
            description,
            startDate,
            endDate
        } = req.body;

        if (
            typeof session !== "string" ||
            !session.trim() ||
            typeof type !== "string" ||
            !type.trim() ||
            !startDate ||
            !endDate
        ) {
            return res.status(400).json({
                message:
                    "Session, type, start date, and end date are required."
            });
        }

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

        if (!isValidDate(startDate) || !isValidDate(endDate)) {
            return res.status(400).json({
                message: "Please provide valid dates."
            });
        }

        if (endDate < startDate) {
            return res.status(400).json({
                message: "End date cannot be before start date."
            });
        }

        // Only allow sessions that exist in academic_sessions.
        const sessionResult = await pool.query(
            `SELECT session_id FROM academic_sessions WHERE session_name = $1`,
            [session.trim()]
        );

        if (sessionResult.rows.length === 0) {
            return res.status(400).json({
                message: "The selected academic session does not exist."
            });
        }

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
                session.trim(),
                type.trim(),
                typeof description === "string" ? description.trim() : "",
                startDate,
                endDate,
                req.user?.user_id || req.user?.id || null
            ]
        );

        res.status(201).json({
            message: "Submission period opened successfully.",
            submissionPeriod: result.rows[0]
        });
    } catch (error) {
        console.error("Open submission period error:", error);

        res.status(500).json({
            message: "Failed to open submission period."
        });
    }
};

// PATCH /api/submission-periods/:id/close
const closeSubmissionPeriod = async (req, res) => {
    try {
        const { id } = req.params;

        if (!/^\d+$/.test(id)) {
            return res.status(400).json({
                message: "Invalid submission period ID."
            });
        }

        const result = await pool.query(
            `
            UPDATE submission_periods
            SET status = FALSE,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $1
            RETURNING id, session, type, status
            `,
            [Number(id)]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: "Submission period not found."
            });
        }

        res.status(200).json({
            message: "Submission period closed successfully.",
            submissionPeriod: result.rows[0]
        });
    } catch (error) {
        console.error("Close submission period error:", error);
        res.status(500).json({
            message: "Failed to close submission period."
        });
    }
};

module.exports = {
    listAvailableSessions,
    getSubmissionPeriods,
    openSubmissionPeriod,
    closeSubmissionPeriod
};
