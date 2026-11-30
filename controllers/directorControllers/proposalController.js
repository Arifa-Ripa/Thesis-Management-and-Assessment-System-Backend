
const pool = require("../../db");


const getSessions = async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT
                a.session_id,
                a.session_name,
                COUNT(ts.submission_id)::INTEGER AS group_count,
                EXISTS (
                    SELECT 1
                    FROM proposal_finalizations pf
                    WHERE pf.academic_session_id = a.session_id
                ) AS finalized
            FROM academic_sessions a
            LEFT JOIN thesis_submissions ts
                ON ts.academic_session_id = a.session_id
                AND ts.submission_type = 'proposal'
            GROUP BY a.session_id, a.session_name
            ORDER BY a.session_name DESC
        `);

        res.status(200).json({
            sessions: result.rows.map((row) => ({
                id: row.session_id,
                name: row.session_name,
                groupCount: row.group_count,
                finalized: row.finalized,
            })),
        });
    } catch (error) {
        console.error("getSessions:", error);
        res.status(500).json({
            message: "Failed to load academic sessions.",
        });
    }
};


// =====================================================
// GET /api/director/proposals/teachers
// Load teachers for supervisor selection
// =====================================================

const getTeachers = async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT
                t.teacher_id,
                u.full_name
            FROM teachers t
            INNER JOIN user_accounts u
                ON u.user_id = t.user_id
            ORDER BY u.full_name ASC
        `);

        res.status(200).json({
            teachers: result.rows.map((row) => ({
                id: row.teacher_id,
                name: row.full_name,
            })),
        });
    } catch (error) {
        console.error("getTeachers:", error);
        res.status(500).json({
            message: "Failed to load teachers.",
        });
    }
};


// =====================================================
// Helper: map database row to frontend group
// =====================================================

const mapProposal = (row) => {
    let members = row.team_members || [];

    if (typeof members === "string") {
        try {
            members = JSON.parse(members);
        } catch {
            members = [];
        }
    }

    if (!Array.isArray(members)) {
        members = [];
    }

    const statusMap = {
        "Pending Committee Review": "Pending",
        "Under Review": "Pending",
        "Approved": "Approved",
        "Rejected": "Rejected",
    };

    return {
        id: row.submission_id,
        groupId: String(row.submission_id).padStart(2, "0"),

        members: members.map((member) => ({
            name: member.name || member.fullName || "",
            registration:
                member.registration ||
                member.registrationNo ||
                member.registration_no ||
                "",
            cgpa: member.cgpa ?? null,
        })),

        title: row.thesis_title || "",
        researchArea: row.research_area || "",
        proposalDocument: row.document_link || "",

        proposalStatus:
            statusMap[row.review_status] || "Pending",

        preferredSupervisor: row.preferred_supervisor || "",

        // IDs are used as select values in React.
        supervisorId: row.supervisor_teacher_id
            ? String(row.supervisor_teacher_id)
            : "",

        coSupervisorId: row.co_supervisor_teacher_id
            ? String(row.co_supervisor_teacher_id)
            : "",

        // Names are used for display.
        supervisor: row.supervisor_name || "",
        coSupervisor: row.co_supervisor_name || "",

        feedback: row.review_feedback || "",

        proposalSubmitted: row.submitted_at,
        approvedDate:
            row.review_status === "Approved"
                ? row.decided_at
                : null,

        session: row.session_name,
        sessionId: row.academic_session_id,

        finalized: row.finalized,
    };
};


// =====================================================
// GET /api/director/proposals
// Optional query: ?sessionId=1
// Load proposals for all sessions or one session
// =====================================================

const getProposals = async (req, res) => {
    try {
        const sessionId = req.query.sessionId
            ? Number(req.query.sessionId)
            : null;

        if (
            sessionId !== null &&
            (!Number.isInteger(sessionId) || sessionId <= 0)
        ) {
            return res.status(400).json({
                message: "Invalid academic session.",
            });
        }

        const result = await pool.query(
            `
            SELECT
                ts.submission_id,
                ts.student_user_id,
                ts.academic_session_id,
                ts.thesis_title,
                ts.research_area,
                ts.preferred_supervisor,
                ts.team_members,
                ts.document_link,
                ts.review_status,
                ts.supervisor_teacher_id,
                ts.co_supervisor_teacher_id,
                ts.review_feedback,
                ts.submitted_at,
                ts.decided_at,
                a.session_name,

                supervisor.full_name AS supervisor_name,
                co_supervisor.full_name AS co_supervisor_name,

                EXISTS (
                    SELECT 1
                    FROM proposal_finalizations pf
                    WHERE pf.academic_session_id =
                        ts.academic_session_id
                ) AS finalized

            FROM thesis_submissions ts

            INNER JOIN academic_sessions a
                ON a.session_id = ts.academic_session_id

            LEFT JOIN teachers st
                ON st.teacher_id = ts.supervisor_teacher_id

            LEFT JOIN user_accounts supervisor
                ON supervisor.user_id = st.user_id

            LEFT JOIN teachers cst
                ON cst.teacher_id = ts.co_supervisor_teacher_id

            LEFT JOIN user_accounts co_supervisor
                ON co_supervisor.user_id = cst.user_id

            WHERE ts.submission_type = 'proposal'
              AND (
                    $1::INTEGER IS NULL
                    OR ts.academic_session_id = $1
              )

            ORDER BY
                a.session_name DESC,
                ts.submitted_at DESC,
                ts.submission_id ASC
            `,
            [sessionId]
        );

        const finalizedResult = await pool.query(`
            SELECT academic_session_id
            FROM proposal_finalizations
        `);

        res.status(200).json({
            groups: result.rows.map(mapProposal),

            finalizedSessions: finalizedResult.rows.map(
                (row) => row.academic_session_id
            ),
        });
    } catch (error) {
        console.error("getProposals:", error);
        res.status(500).json({
            message: "Failed to load thesis proposals.",
        });
    }
};


// =====================================================
// PATCH /api/director/proposals/:id
// Save supervisor assignment or rejection feedback
// =====================================================

const updateProposal = async (req, res) => {
    const submissionId = Number(req.params.id);

    const {
        supervisorId,
        coSupervisorId,
        feedback = "",
    } = req.body;

    if (
        !Number.isInteger(submissionId) ||
        submissionId <= 0
    ) {
        return res.status(400).json({
            message: "Invalid proposal ID.",
        });
    }

    if (typeof feedback !== "string") {
        return res.status(400).json({
            message: "Feedback must be text.",
        });
    }

    const supervisor =
        supervisorId === "" || supervisorId == null
            ? null
            : Number(supervisorId);

    const coSupervisor =
        coSupervisorId === "" || coSupervisorId == null
            ? null
            : Number(coSupervisorId);

    if (
        (supervisor !== null &&
            (!Number.isInteger(supervisor) || supervisor <= 0)) ||
        (coSupervisor !== null &&
            (!Number.isInteger(coSupervisor) ||
                coSupervisor <= 0))
    ) {
        return res.status(400).json({
            message: "Invalid teacher selection.",
        });
    }

    if (
        supervisor !== null &&
        supervisor === coSupervisor
    ) {
        return res.status(400).json({
            message:
                "Supervisor and Co-Supervisor must be different.",
        });
    }

    const cleanFeedback = feedback.trim();

    // Current decision rule:
    // Feedback entered = Rejected
    // Both supervisors assigned = Approved
    // Otherwise = Under Review

    let status = "Under Review";

    if (cleanFeedback) {
        status = "Rejected";
    } else if (supervisor && coSupervisor) {
        status = "Approved";
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const proposalResult = await client.query(
            `
            SELECT submission_id, academic_session_id
            FROM thesis_submissions
            WHERE submission_id = $1
              AND submission_type = 'proposal'
            FOR UPDATE
            `,
            [submissionId]
        );

        if (proposalResult.rowCount === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                message: "Proposal not found.",
            });
        }

        const sessionId =
            proposalResult.rows[0].academic_session_id;

        // Lock the session to prevent a decision from racing
        // against finalization.
        await client.query(
            `
            SELECT session_id
            FROM academic_sessions
            WHERE session_id = $1
            FOR UPDATE
            `,
            [sessionId]
        );

        const finalizedResult = await client.query(
            `
            SELECT 1
            FROM proposal_finalizations
            WHERE academic_session_id = $1
            `,
            [sessionId]
        );

        if (finalizedResult.rowCount > 0) {
            await client.query("ROLLBACK");
            return res.status(409).json({
                message:
                    "This session has already been finalized.",
            });
        }

        // Check that selected teachers exist.
        const teacherIds = [supervisor, coSupervisor].filter(
            (id) => id !== null
        );

        if (teacherIds.length > 0) {
            const teacherResult = await client.query(
                `
                SELECT teacher_id
                FROM teachers
                WHERE teacher_id = ANY($1::INTEGER[])
                `,
                [teacherIds]
            );

            if (teacherResult.rowCount !== teacherIds.length) {
                await client.query("ROLLBACK");
                return res.status(400).json({
                    message: "Selected teacher does not exist.",
                });
            }
        }

        const updateResult = await client.query(
            `
            UPDATE thesis_submissions
            SET
                supervisor_teacher_id = $2,
                co_supervisor_teacher_id = $3,
                review_feedback = $4,
                review_status = $5,
                decided_at = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP
            WHERE submission_id = $1
              AND submission_type = 'proposal'
            RETURNING submission_id
            `,
            [
                submissionId,
                supervisor,
                coSupervisor,
                cleanFeedback || null,
                status,
            ]
        );

        await client.query("COMMIT");

        res.status(200).json({
            message: "Proposal updated successfully.",
            status:
                status === "Under Review"
                    ? "Pending"
                    : status,
            submissionId: updateResult.rows[0].submission_id,
        });
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("updateProposal:", error);

        res.status(500).json({
            message: "Failed to update proposal.",
        });
    } finally {
        client.release();
    }
};


// =====================================================
// POST /api/director/proposals/sessions/:sessionId/finalize
// Finalize decisions for one academic session
// =====================================================

const finalizeProposals = async (req, res) => {
    const sessionId = Number(req.params.sessionId);

    if (!Number.isInteger(sessionId) || sessionId <= 0) {
        return res.status(400).json({
            message: "Invalid academic session.",
        });
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const sessionResult = await client.query(
            `
            SELECT session_id
            FROM academic_sessions
            WHERE session_id = $1
            FOR UPDATE
            `,
            [sessionId]
        );

        if (sessionResult.rowCount === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                message: "Academic session not found.",
            });
        }

        const existingResult = await client.query(
            `
            SELECT 1
            FROM proposal_finalizations
            WHERE academic_session_id = $1
            `,
            [sessionId]
        );

        if (existingResult.rowCount > 0) {
            await client.query("ROLLBACK");
            return res.status(409).json({
                message: "This session is already finalized.",
            });
        }

        const proposalResult = await client.query(
            `
            SELECT
                submission_id,
                review_status,
                supervisor_teacher_id,
                co_supervisor_teacher_id,
                review_feedback
            FROM thesis_submissions
            WHERE academic_session_id = $1
              AND submission_type = 'proposal'
            `,
            [sessionId]
        );

        if (proposalResult.rowCount === 0) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                message: "There are no proposals to finalize.",
            });
        }

        const pending = proposalResult.rows.filter(
            (proposal) =>
                !["Approved", "Rejected"].includes(
                    proposal.review_status
                )
        );

        if (pending.length > 0) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                message:
                    "Complete all pending proposals before finalizing.",
                pendingCount: pending.length,
            });
        }

        const invalidApproved = proposalResult.rows.filter(
            (proposal) =>
                proposal.review_status === "Approved" &&
                (
                    !proposal.supervisor_teacher_id ||
                    !proposal.co_supervisor_teacher_id ||
                    proposal.supervisor_teacher_id ===
                        proposal.co_supervisor_teacher_id
                )
        );

        if (invalidApproved.length > 0) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                message:
                    "Every approved proposal must have two different supervisors.",
            });
        }

        const invalidRejected = proposalResult.rows.filter(
            (proposal) =>
                proposal.review_status === "Rejected" &&
                !proposal.review_feedback?.trim()
        );

        if (invalidRejected.length > 0) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                message:
                    "Every rejected proposal must have feedback.",
            });
        }

        await client.query(
            `
            INSERT INTO proposal_finalizations (
                academic_session_id,
                finalized_by,
                finalized_at
            )
            VALUES ($1, $2, CURRENT_TIMESTAMP)
            `,
            [sessionId, req.user.user_id]
        );

        await client.query("COMMIT");

        res.status(200).json({
            message: "Proposal decisions finalized successfully.",
            finalized: true,
            sessionId,
        });
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("finalizeProposals:", error);

        res.status(500).json({
            message: "Failed to finalize proposals.",
        });
    } finally {
        client.release();
    }
};


module.exports = {
    getSessions,
    getTeachers,
    getProposals,
    updateProposal,
    finalizeProposals,
};
