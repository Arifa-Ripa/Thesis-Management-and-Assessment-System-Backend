
const pool = require("../../db");

// ==========================================
// HELPER: GET ASSIGNED GROUPS
// Uses the group leader's approved proposal
// to identify the thesis title and supervisors.
// ==========================================

const getAssignedGroupsQuery = `
    SELECT DISTINCT
        g.group_id,
        g.thesis_session_id,
        a.session_name,
        ts.thesis_title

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

    WHERE t.user_id = $1
      AND ts.submission_type = 'proposal'
      AND ts.review_status = 'Approved'
      AND ts.group_id IS NOT NULL

    ORDER BY
        a.session_name DESC,
        ts.thesis_title ASC
`;

// ==========================================
// GET ASSIGNED GROUPS
// GET /api/supervisor/meetings/groups
// ==========================================

const getAssignedGroups = async (req, res) => {
    try {
        const userId = req.user.user_id;

        const result = await pool.query(
            getAssignedGroupsQuery,
            [userId]
        );

        res.status(200).json({
            success: true,
            groups: result.rows,
        });

    } catch (error) {
        console.error("Get assigned meeting groups error:", error);

        res.status(500).json({
            success: false,
            message: "Failed to load assigned groups.",
        });
    }
};


// ==========================================
// GET MEETINGS
// GET /api/supervisor/meetings
// ==========================================


const getMeetings = async (req, res) => {
    try {
        const userId = req.user.user_id;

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
                m.status,

                m.created_by_user_id,
                creator.full_name AS created_by_name,

                COALESCE(
                    ARRAY_AGG(DISTINCT ts.thesis_title)
                        FILTER (WHERE ts.thesis_title IS NOT NULL),
                    ARRAY[]::TEXT[]
                ) AS thesis_titles,

                COALESCE(
                    ARRAY_AGG(DISTINCT g.group_id)
                        FILTER (WHERE g.group_id IS NOT NULL),
                    ARRAY[]::INTEGER[]
                ) AS group_ids

            FROM supervisor_meetings m

            JOIN academic_sessions a
                ON a.session_id = m.thesis_session_id

            JOIN user_accounts creator
                ON creator.user_id = m.created_by_user_id

            JOIN supervisor_meeting_groups mg
                ON mg.meeting_id = m.meeting_id

            JOIN thesis_groups g
                ON g.group_id = mg.group_id
               AND g.thesis_session_id = mg.thesis_session_id

            JOIN thesis_submissions ts
                ON ts.group_id = g.group_id
               AND ts.academic_session_id = g.thesis_session_id
               AND ts.submission_type = 'proposal'
               AND ts.review_status = 'Approved'

            WHERE m.created_by_user_id = $1

            GROUP BY
                m.meeting_id,
                a.session_name,
                creator.full_name

            ORDER BY
                m.meeting_date DESC,
                m.meeting_time DESC
            `,
            [userId]
        );

        res.status(200).json({
            success: true,
            meetings: result.rows,
        });

    } catch (error) {
        console.error("Get meetings error:", error);

        res.status(500).json({
            success: false,
            message: "Failed to load meetings.",
        });
    }
};


// ==========================================
// CANCEL MEETING
// PATCH /api/supervisor/meetings/:meetingId/cancel
// Only the meeting creator can cancel.
// ==========================================

const cancelMeeting = async (req, res) => {
    try {
        const userId = req.user.user_id;
        const { meetingId } = req.params;

        if (!Number.isInteger(Number(meetingId)) || Number(meetingId) <= 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid meeting ID.",
            });
        }

        const result = await pool.query(
            `
            UPDATE supervisor_meetings

            SET
                status = 'Cancelled',
                updated_at = CURRENT_TIMESTAMP

            WHERE meeting_id = $1
              AND created_by_user_id = $2
              AND status = 'Upcoming'

            RETURNING meeting_id, status
            `,
            [meetingId, userId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Meeting not found, already cancelled, or you do not have permission to cancel it.",
            });
        }

        res.status(200).json({
            success: true,
            message: "Meeting cancelled successfully.",
            meeting: result.rows[0],
        });

    } catch (error) {
        console.error("Cancel meeting error:", error);

        res.status(500).json({
            success: false,
            message: "Failed to cancel meeting.",
        });
    }
};



// ==========================================
// CREATE MEETING
// POST /api/supervisor/meetings
// ==========================================

const createMeeting = async (req, res) => {
    const client = await pool.connect();

    try {
        const userId = req.user.user_id;

        const {
            groups,
            date,
            time,
            type,
            location,
            notes,
        } = req.body;

        // ------------------------------
        // BASIC VALIDATION
        // ------------------------------

        if (
            !Array.isArray(groups) ||
            groups.length === 0 ||
            !date ||
            !time ||
            !type ||
            !location
        ) {
            return res.status(400).json({
                success: false,
                message: "Please provide all required meeting information.",
            });
        }

        const groupIds = [
            ...new Set(
                groups.map(Number).filter(Number.isInteger)
            ),
        ];

        if (
            groupIds.length !== groups.length ||
            groupIds.some((id) => id <= 0)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid group selection.",
            });
        }

        if (!["Online", "In Person"].includes(type)) {
            return res.status(400).json({
                success: false,
                message: "Invalid meeting type.",
            });
        }

        const meetingDetails = location.trim();

        if (!meetingDetails) {
            return res.status(400).json({
                success: false,
                message: "Meeting link or location is required.",
            });
        }

        if (
            type === "Online" &&
            !/^https?:\/\/\S+$/i.test(meetingDetails)
        ) {
            return res.status(400).json({
                success: false,
                message: "Please provide a valid online meeting URL.",
            });
        }

        // ------------------------------
        // VERIFY GROUP ASSIGNMENTS
        // ------------------------------

        await client.query("BEGIN");

        const assignedResult = await client.query(
    `
    SELECT DISTINCT
        g.group_id,
        g.thesis_session_id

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
      AND g.group_id = ANY($2::INTEGER[])
      AND ts.submission_type = 'proposal'
      AND ts.review_status = 'Approved'
      AND ts.group_id IS NOT NULL
    `,
    [userId, groupIds]
);
        if (assignedResult.rows.length !== groupIds.length) {
            await client.query("ROLLBACK");

            return res.status(403).json({
                success: false,
                message: "You are not assigned to one or more selected groups.",
            });
        }

        const thesisSessionId =
            assignedResult.rows[0].thesis_session_id;

        const sameSession = assignedResult.rows.every(
            (group) =>
                group.thesis_session_id === thesisSessionId
        );

        if (!sameSession) {
            await client.query("ROLLBACK");

            return res.status(400).json({
                success: false,
                message: "All selected groups must belong to the same thesis session.",
            });
        }

        // ------------------------------
        // INSERT MEETING
        // ------------------------------

        const meetingResult = await client.query(
            `
            INSERT INTO supervisor_meetings (
                created_by_user_id,
                thesis_session_id,
                meeting_date,
                meeting_time,
                meeting_type,
                meeting_link,
                meeting_location,
                notes
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            RETURNING *
            `,
            [
                userId,
                thesisSessionId,
                date,
                time,
                type,
                type === "Online" ? meetingDetails : null,
                type === "In Person" ? meetingDetails : null,
                notes?.trim() || null,
            ]
        );

        const meeting = meetingResult.rows[0];

        // ------------------------------
        // CONNECT SELECTED GROUPS
        // ------------------------------

        for (const groupId of groupIds) {
            await client.query(
                `
                INSERT INTO supervisor_meeting_groups (
                    meeting_id,
                    group_id,
                    thesis_session_id
                )
                VALUES ($1, $2, $3)
                `,
                [
                    meeting.meeting_id,
                    groupId,
                    thesisSessionId,
                ]
            );
        }

        await client.query("COMMIT");

        res.status(201).json({
            success: true,
            message: "Meeting scheduled successfully.",
            meeting,
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("Create meeting error:", error);

        res.status(500).json({
            success: false,
            message: "Failed to schedule meeting.",
        });

    } finally {
        client.release();
    }
};




module.exports = {
    getAssignedGroups,
    getMeetings,
    createMeeting,
    cancelMeeting,
};