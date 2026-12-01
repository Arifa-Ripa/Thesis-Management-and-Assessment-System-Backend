
const pool = require("../../db");

// =====================================================
// GET /api/director/proposals/sessions
// =====================================================

const getSessions = async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT
                a.session_id,
                a.session_name,
                COUNT(ts.submission_id)::INTEGER AS group_count,
                BOOL_OR(
                    ts.decided_at IS NOT NULL
                    AND ts.review_status IN ('Approved', 'Rejected')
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
                finalized: row.finalized || false,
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

    const finalStatusMap = {
        "Pending Committee Review": "Pending",
        "Under Review": "Pending",
        "Approved": "Approved",
        "Rejected": "Rejected",
    };

    const finalStatus =
        finalStatusMap[row.review_status] || "Pending";

    const isFinalized = row.finalized === true;

    const isDraftApproved =
        row.draft_decision === "Approved";

    const isDraftRejected =
        row.draft_decision === "Rejected";

    const proposalStatus = isFinalized
        ? finalStatus
        : (row.draft_decision || finalStatus);

    const supervisorId = isFinalized
        ? row.supervisor_teacher_id
        : (
            isDraftApproved
                ? row.draft_supervisor_teacher_id
                : null
        );

    const coSupervisorId = isFinalized
        ? row.co_supervisor_teacher_id
        : (
            isDraftApproved
                ? row.draft_co_supervisor_teacher_id
                : null
        );

    const supervisorName = isFinalized
        ? row.supervisor_name
        : (
            isDraftApproved
                ? row.draft_supervisor_name
                : ""
        );

    const coSupervisorName = isFinalized
        ? row.co_supervisor_name
        : (
            isDraftApproved
                ? row.draft_co_supervisor_name
                : ""
        );

    const feedback = isFinalized
        ? (row.review_feedback || "")
        : (
            isDraftRejected
                ? (row.draft_review_feedback || "")
                : ""
        );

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

        proposalStatus,

        draftDecision: isFinalized
            ? null
            : (row.draft_decision || null),

        preferredSupervisor: row.preferred_supervisor || "",

        supervisorId: supervisorId
            ? String(supervisorId)
            : "",

        coSupervisorId: coSupervisorId
            ? String(coSupervisorId)
            : "",

        supervisor: supervisorName || "",
        coSupervisor: coSupervisorName || "",
        feedback,

        proposalSubmitted: row.submitted_at,

        approvedDate:
            isFinalized && row.review_status === "Approved"
                ? row.decided_at
                : null,

        session: row.session_name,
        sessionId: row.academic_session_id,

        // Finalization is tracked per proposal, not per session.
        finalized: isFinalized,
    };
};


// =====================================================
// GET /api/director/proposals
// Optional query: ?sessionId=1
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
                ts.draft_decision,
                ts.draft_supervisor_teacher_id,
                ts.draft_co_supervisor_teacher_id,
                ts.draft_review_feedback,
                ts.submitted_at,
                ts.decided_at,
                a.session_name,

                supervisor.full_name AS supervisor_name,
                co_supervisor.full_name AS co_supervisor_name,

                draft_supervisor.full_name AS draft_supervisor_name,
                draft_co_supervisor.full_name AS draft_co_supervisor_name,

                (
                    ts.decided_at IS NOT NULL
                    AND ts.review_status IN ('Approved', 'Rejected')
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

            LEFT JOIN teachers dst
                ON dst.teacher_id = ts.draft_supervisor_teacher_id

            LEFT JOIN user_accounts draft_supervisor
                ON draft_supervisor.user_id = dst.user_id

            LEFT JOIN teachers dcst
                ON dcst.teacher_id = ts.draft_co_supervisor_teacher_id

            LEFT JOIN user_accounts draft_co_supervisor
                ON draft_co_supervisor.user_id = dcst.user_id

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

        // Kept for compatibility with any existing frontend code.
        // Do not use this list to lock an entire academic session.
        const finalizedResult = await pool.query(`
            SELECT DISTINCT academic_session_id
            FROM thesis_submissions
            WHERE submission_type = 'proposal'
              AND decided_at IS NOT NULL
              AND review_status IN ('Approved', 'Rejected')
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
// Save a draft decision for an individual proposal.
// =====================================================

const updateProposal = async (req, res) => {
    const submissionId = Number(req.params.id);

    const {
        draftDecision,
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

    if (!["Approved", "Rejected"].includes(draftDecision)) {
        return res.status(400).json({
            message: "Select a valid draft decision.",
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

    const cleanFeedback = feedback.trim();

    if (draftDecision === "Approved") {
        if (
            !Number.isInteger(supervisor) ||
            supervisor <= 0 ||
            !Number.isInteger(coSupervisor) ||
            coSupervisor <= 0
        ) {
            return res.status(400).json({
                message:
                    "Select both a supervisor and a co-supervisor.",
            });
        }

        if (supervisor === coSupervisor) {
            return res.status(400).json({
                message:
                    "Supervisor and Co-Supervisor must be different.",
            });
        }

        if (cleanFeedback) {
            return res.status(400).json({
                message:
                    "Approval drafts cannot contain rejection feedback.",
            });
        }
    }

    if (draftDecision === "Rejected" && !cleanFeedback) {
        return res.status(400).json({
            message: "Please provide rejection feedback.",
        });
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        // First, get the session ID without locking the proposal.
        const proposalInfo = await client.query(
            `
            SELECT academic_session_id
            FROM thesis_submissions
            WHERE submission_id = $1
              AND submission_type = 'proposal'
            `,
            [submissionId]
        );

        if (proposalInfo.rowCount === 0) {
            await client.query("ROLLBACK");

            return res.status(404).json({
                message: "Proposal not found.",
            });
        }

        const sessionId =
            proposalInfo.rows[0].academic_session_id;

        // Lock the session first.
        // This uses the same lock order as finalizeProposals.
        await client.query(
            `
            SELECT session_id
            FROM academic_sessions
            WHERE session_id = $1
            FOR UPDATE
            `,
            [sessionId]
        );

        // Now lock the individual proposal.
        const proposalResult = await client.query(
            `
            SELECT
                submission_id,
                academic_session_id,
                decided_at,
                review_status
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

        const proposal = proposalResult.rows[0];

        // Prevent editing an already finalized proposal.
        if (
            proposal.decided_at !== null &&
            ["Approved", "Rejected"].includes(
                proposal.review_status
            )
        ) {
            await client.query("ROLLBACK");

            return res.status(409).json({
                message: "This proposal has already been finalized.",
            });
        }

        const updateResult = await client.query(
            `
            UPDATE thesis_submissions
            SET
                draft_decision = $2,
                draft_supervisor_teacher_id = $3,
                draft_co_supervisor_teacher_id = $4,
                draft_review_feedback = $5,
                updated_at = CURRENT_TIMESTAMP
            WHERE submission_id = $1
              AND submission_type = 'proposal'
              AND decided_at IS NULL
            `,
            [
                submissionId,
                draftDecision,
                draftDecision === "Approved" ? supervisor : null,
                draftDecision === "Approved" ? coSupervisor : null,
                draftDecision === "Rejected" ? cleanFeedback : null,
            ]
        );

        if (updateResult.rowCount === 0) {
            await client.query("ROLLBACK");

            return res.status(409).json({
                message: "This proposal can no longer be edited.",
            });
        }

        await client.query("COMMIT");

        return res.status(200).json({
            message: "Draft decision saved successfully.",
            submissionId,
            draftDecision,
        });
    } catch (error) {
        await client.query("ROLLBACK");

        console.error("updateProposal:", error);

        return res.status(500).json({
            message: "Failed to save draft decision.",
        });
    } finally {
        client.release();
    }
};


// =====================================================
// POST /api/director/proposals/sessions/:sessionId/finalize
// Finalize ONLY proposals that have not been finalized yet.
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

        // Lock the academic session first.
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

        // Select only proposals that have not been finalized.
        const proposalResult = await client.query(
            `
            SELECT
                submission_id,
                draft_decision,
                draft_supervisor_teacher_id,
                draft_co_supervisor_teacher_id,
                draft_review_feedback
            FROM thesis_submissions
            WHERE academic_session_id = $1
              AND submission_type = 'proposal'
              AND decided_at IS NULL
            ORDER BY submission_id
            FOR UPDATE
            `,
            [sessionId]
        );

        if (proposalResult.rowCount === 0) {
            await client.query("ROLLBACK");

            return res.status(400).json({
                message: "There are no new proposals to finalize.",
            });
        }

        // Check that every new proposal has a complete draft.
        const incompleteDrafts = proposalResult.rows.filter(
            (proposal) => {
                if (
                    !["Approved", "Rejected"].includes(
                        proposal.draft_decision
                    )
                ) {
                    return true;
                }

                if (proposal.draft_decision === "Approved") {
                    return (
                        !proposal.draft_supervisor_teacher_id ||
                        !proposal.draft_co_supervisor_teacher_id ||
                        proposal.draft_supervisor_teacher_id ===
                            proposal.draft_co_supervisor_teacher_id
                    );
                }

                if (proposal.draft_decision === "Rejected") {
                    return !proposal.draft_review_feedback?.trim();
                }

                return true;
            }
        );

        if (incompleteDrafts.length > 0) {
            await client.query("ROLLBACK");

            return res.status(400).json({
                message:
                    "Complete every new proposal decision before finalizing.",
                incompleteCount: incompleteDrafts.length,
            });
        }

        const submissionIds = proposalResult.rows.map(
            (proposal) => proposal.submission_id
        );

        // Finalize only these new proposals.
        const updateResult = await client.query(
            `
            UPDATE thesis_submissions
            SET
                review_status = draft_decision,

                supervisor_teacher_id = CASE
                    WHEN draft_decision = 'Approved'
                    THEN draft_supervisor_teacher_id
                    ELSE NULL
                END,

                co_supervisor_teacher_id = CASE
                    WHEN draft_decision = 'Approved'
                    THEN draft_co_supervisor_teacher_id
                    ELSE NULL
                END,

                review_feedback = CASE
                    WHEN draft_decision = 'Rejected'
                    THEN draft_review_feedback
                    ELSE NULL
                END,

                decided_at = CURRENT_TIMESTAMP,

                draft_decision = NULL,
                draft_supervisor_teacher_id = NULL,
                draft_co_supervisor_teacher_id = NULL,
                draft_review_feedback = NULL,

                updated_at = CURRENT_TIMESTAMP

            WHERE submission_id = ANY($1::INTEGER[])
              AND decided_at IS NULL

            RETURNING submission_id
            `,
            [submissionIds]
        );

        // Keep the session's latest finalization record updated.
        // This record is informational; it does not lock the session.
        const existingFinalization = await client.query(
            `
            UPDATE proposal_finalizations
            SET
                finalized_by = $2,
                finalized_at = CURRENT_TIMESTAMP
            WHERE academic_session_id = $1
            `,
            [sessionId, req.user.user_id]
        );

        if (existingFinalization.rowCount === 0) {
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
        }

        await client.query("COMMIT");

        return res.status(200).json({
            message: "New proposal decisions finalized successfully.",
            finalized: true,
            sessionId,
            finalizedCount: updateResult.rowCount,
            submissionIds: updateResult.rows.map(
                (row) => row.submission_id
            ),
        });
    } catch (error) {
        await client.query("ROLLBACK");

        console.error("finalizeProposals:", error);

        return res.status(500).json({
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
