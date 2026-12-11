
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
                COUNT(ts.submission_id)::INTEGER AS group_count
            FROM academic_sessions a
            LEFT JOIN thesis_submissions ts
                ON ts.academic_session_id = a.session_id
                AND ts.submission_type = 'proposal'
            GROUP BY a.session_id, a.session_name
            ORDER BY a.session_name DESC, a.session_id DESC
        `);

        return res.status(200).json({
            sessions: result.rows.map(row => ({
                id: row.session_id,
                name: row.session_name,
                groupCount: row.group_count
            }))
        });

    } catch (error) {
        console.error("getSessions:", error);

        return res.status(500).json({
            message: "Failed to load academic sessions."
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
            WHERE
                u.account_type = 'teacher'
                AND u.is_active = TRUE
            ORDER BY u.full_name ASC
        `);

        return res.status(200).json({
            teachers: result.rows.map(row => ({
                id: row.teacher_id,
                name: row.full_name
            }))
        });

    } catch (error) {
        console.error("getTeachers:", error);

        return res.status(500).json({
            message: "Failed to load teachers."
        });
    }
};


// =====================================================
// HELPER: MAP PROPOSAL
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
        "Rejected": "Rejected"
    };

    return {
        id: row.submission_id,

        groupId: row.group_name || (
            row.group_id
                ? String(row.group_id)
                : String(row.submission_id).padStart(2, "0")
        ),

        actualGroupId: row.group_id,

        members: members.map(member => ({
            name: member.name || member.fullName || "",
            registration:
                member.registration ||
                member.registrationNo ||
                member.registration_no ||
                "",
            cgpa: member.cgpa ?? null
        })),

        title: row.thesis_title || "",
        researchArea: row.research_area || "",
        proposalDocument: row.document_link || "",

        proposalStatus:
            statusMap[row.review_status] || "Pending",

        preferredSupervisor:
            row.preferred_supervisor || "",

        supervisorId: row.supervisor_teacher_id
            ? String(row.supervisor_teacher_id)
            : "",

        coSupervisorId: row.co_supervisor_teacher_id
            ? String(row.co_supervisor_teacher_id)
            : "",

        supervisor: row.supervisor_name || "",
        coSupervisor: row.co_supervisor_name || "",

        feedback: row.review_feedback || "",

        proposalSubmitted: row.submitted_at,
        decidedAt: row.decided_at,

        session: row.session_name,
        sessionId: row.academic_session_id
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
                message: "Invalid academic session."
            });
        }

        const result = await pool.query(
            `
            SELECT
                ts.submission_id,
                ts.academic_session_id,
                ts.group_id,

                tg.group_name,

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
                co_supervisor.full_name AS co_supervisor_name

            FROM thesis_submissions ts

            INNER JOIN academic_sessions a
                ON a.session_id = ts.academic_session_id

            LEFT JOIN thesis_groups tg
                ON tg.group_id = ts.group_id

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

        return res.status(200).json({
            groups: result.rows.map(mapProposal)
        });

    } catch (error) {
        console.error("getProposals:", error);

        return res.status(500).json({
            message: "Failed to load thesis proposals."
        });
    }
};


// =====================================================
// PATCH /api/director/proposals/:id
//
// SAVE OR UPDATE A PROPOSAL DECISION DIRECTLY
// NO DRAFT
// =====================================================

const updateProposal = async (req, res) => {
    const submissionId = Number(req.params.id);

    const {
        decision,
        supervisorId,
        coSupervisorId,
        feedback = ""
    } = req.body;

    // -------------------------------------
    // VALIDATE PROPOSAL ID
    // -------------------------------------

    if (
        !Number.isInteger(submissionId) ||
        submissionId <= 0
    ) {
        return res.status(400).json({
            message: "Invalid proposal ID."
        });
    }

    // -------------------------------------
    // VALIDATE DECISION
    // -------------------------------------

    if (!["Approved", "Rejected"].includes(decision)) {
        return res.status(400).json({
            message: "Select a valid decision."
        });
    }

    if (typeof feedback !== "string") {
        return res.status(400).json({
            message: "Feedback must be text."
        });
    }

    const cleanFeedback = feedback.trim();

    let supervisor = null;
    let coSupervisor = null;

    // -------------------------------------
    // APPROVAL VALIDATION
    // -------------------------------------

    if (decision === "Approved") {
        supervisor =
            supervisorId === "" || supervisorId == null
                ? null
                : Number(supervisorId);

        coSupervisor =
            coSupervisorId === "" || coSupervisorId == null
                ? null
                : Number(coSupervisorId);

        if (
            !Number.isInteger(supervisor) ||
            supervisor <= 0 ||
            !Number.isInteger(coSupervisor) ||
            coSupervisor <= 0
        ) {
            return res.status(400).json({
                message:
                    "Select both a supervisor and a co-supervisor."
            });
        }

        if (supervisor === coSupervisor) {
            return res.status(400).json({
                message:
                    "Supervisor and Co-Supervisor must be different."
            });
        }
    }

    // -------------------------------------
    // REJECTION VALIDATION
    // -------------------------------------

    if (decision === "Rejected" && !cleanFeedback) {
        return res.status(400).json({
            message: "Please provide rejection feedback."
        });
    }

    const client = await pool.connect();

    let transactionStarted = false;

    try {
        await client.query("BEGIN");
        transactionStarted = true;

        // -------------------------------------
        // CHECK AND LOCK PROPOSAL
        // -------------------------------------

        const proposalResult = await client.query(
            `
            SELECT
                submission_id,
                academic_session_id
            FROM thesis_submissions
            WHERE submission_id = $1
              AND submission_type = 'proposal'
            FOR UPDATE
            `,
            [submissionId]
        );

        if (proposalResult.rowCount === 0) {
            await client.query("ROLLBACK");
            transactionStarted = false;

            return res.status(404).json({
                message: "Proposal not found."
            });
        }

        // -------------------------------------
        // VALIDATE SELECTED TEACHERS
        // -------------------------------------

        if (decision === "Approved") {
            const teacherResult = await client.query(
                `
                SELECT t.teacher_id

                FROM teachers t

                INNER JOIN user_accounts u
                    ON u.user_id = t.user_id

                WHERE
                    t.teacher_id = ANY($1::INTEGER[])
                    AND u.account_type = 'teacher'
                    AND u.is_active = TRUE
                `,
                [[supervisor, coSupervisor]]
            );

            if (teacherResult.rowCount !== 2) {
                await client.query("ROLLBACK");
                transactionStarted = false;

                return res.status(400).json({
                    message:
                        "One or both selected teachers are invalid or inactive."
                });
            }
        }

        // -------------------------------------
        // SAVE ACTUAL DECISION
        // NO DRAFT FIELDS
        // -------------------------------------

        const updateResult = await client.query(
            `
            UPDATE thesis_submissions

            SET
                review_status = $2,

                supervisor_teacher_id = $3,

                co_supervisor_teacher_id = $4,

                review_feedback = $5,

                decided_at = CURRENT_TIMESTAMP,

                updated_at = CURRENT_TIMESTAMP

            WHERE submission_id = $1
              AND submission_type = 'proposal'

            RETURNING
                submission_id,
                review_status,
                supervisor_teacher_id,
                co_supervisor_teacher_id,
                review_feedback,
                decided_at
            `,
            [
                submissionId,
                decision,
                decision === "Approved" ? supervisor : null,
                decision === "Approved" ? coSupervisor : null,
                decision === "Rejected" ? cleanFeedback : null
            ]
        );

        await client.query("COMMIT");
        transactionStarted = false;

        return res.status(200).json({
            success: true,
            message: "Proposal decision saved successfully.",
            proposal: updateResult.rows[0]
        });

    } catch (error) {
        if (transactionStarted) {
            await client.query("ROLLBACK").catch(() => {});
        }

        console.error("updateProposal:", error);

        return res.status(500).json({
            message: "Failed to save proposal decision."
        });

    } finally {
        client.release();
    }
};


// =====================================================
// EXPORTS
// =====================================================

module.exports = {
    getSessions,
    getTeachers,
    getProposals,
    updateProposal
};
