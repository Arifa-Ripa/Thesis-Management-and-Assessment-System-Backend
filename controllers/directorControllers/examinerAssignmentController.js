
const pool = require("../../db");

const MIN_EXAMINERS = 2;
const MAX_EXAMINERS = 4;

// =========================================
// HELPER: GET DIRECTOR ID
// =========================================

function getDirectorId(req) {
    return req.user?.user_id;
}

// =========================================
// HELPER: VALIDATE EXAMINER INPUT
// =========================================

function validateExaminerInput(examiners, requiredExaminers) {
    if (
        !Number.isInteger(requiredExaminers) ||
        requiredExaminers < MIN_EXAMINERS ||
        requiredExaminers > MAX_EXAMINERS
    ) {
        return "Required examiners must be between 2 and 4.";
    }

    if (!Array.isArray(examiners)) {
        return "Examiners must be provided as an array.";
    }

    if (examiners.length !== requiredExaminers) {
        return `Exactly ${requiredExaminers} examiners must be selected.`;
    }

    const cleanedIds = examiners.map((id) => String(id));

    if (cleanedIds.some((id) => !id || id === "undefined" || id === "null")) {
        return "Invalid examiner selection.";
    }

    if (new Set(cleanedIds).size !== cleanedIds.length) {
        return "The same examiner cannot be assigned more than once.";
    }

    return null;
}

// =========================================
// APPROVED PROPOSAL JOIN
// =========================================
// Supervisor IDs are saved in the approved proposal.
// The final submission may not contain those IDs.
//
// This query finds the latest approved proposal
// belonging to the same group.
// =========================================

const APPROVED_PROPOSAL_JOIN = `
    LEFT JOIN LATERAL (
        SELECT
            p.supervisor_teacher_id,
            p.co_supervisor_teacher_id

        FROM thesis_submissions p

        WHERE
            p.group_id = tg.group_id
            AND p.submission_type = 'proposal'
            AND p.review_status = 'Approved'
            AND p.decided_at IS NOT NULL

        ORDER BY p.decided_at DESC
        LIMIT 1
    ) approved_proposal ON TRUE
`;

// =========================================
// GET GROUPS AND ACTIVE TEACHERS
// =========================================

const getExaminerAssignmentGroups = async (req, res) => {
    try {
        const groupsResult = await pool.query(`
            SELECT
                tg.group_id AS id,
                tg.group_id AS group_id,
                tg.group_name,

                ts.thesis_title,
                ts.research_area,
                ts.document_link,
                ts.submitted_at AS submitted_at,
                ts.team_members,

                a.session_id,
                a.session_name,

                supervisor.teacher_id AS supervisor_id,
                supervisor_user.full_name AS supervisor_name,

                co_supervisor.teacher_id AS co_supervisor_id,
                co_supervisor_user.full_name AS co_supervisor_name,

                ea.assignment_id,
                ea.assignment_status,
                ea.required_examiners,

                COALESCE(
                    (
                        SELECT json_agg(
                            json_build_object(
                                'teacherId', eam.teacher_id,
                                'name', examiner_user.full_name,
                                'slotNumber', eam.slot_number
                            )
                            ORDER BY eam.slot_number
                        )
                        FROM examiner_assignment_members eam
                        JOIN teachers examiner
                            ON examiner.teacher_id = eam.teacher_id
                        JOIN user_accounts examiner_user
                            ON examiner_user.user_id = examiner.user_id
                        WHERE eam.assignment_id = ea.assignment_id
                    ),
                    '[]'::json
                ) AS examiners

            FROM thesis_groups tg

            JOIN thesis_submissions ts
                ON ts.group_id = tg.group_id
                AND ts.submission_type = 'final'

            JOIN academic_sessions a
                ON a.session_id = ts.academic_session_id

            ${APPROVED_PROPOSAL_JOIN}

            LEFT JOIN teachers supervisor
                ON supervisor.teacher_id = COALESCE(
                    ts.supervisor_teacher_id,
                    approved_proposal.supervisor_teacher_id
                )

            LEFT JOIN user_accounts supervisor_user
                ON supervisor_user.user_id = supervisor.user_id

            LEFT JOIN teachers co_supervisor
                ON co_supervisor.teacher_id = COALESCE(
                    ts.co_supervisor_teacher_id,
                    approved_proposal.co_supervisor_teacher_id
                )

            LEFT JOIN user_accounts co_supervisor_user
                ON co_supervisor_user.user_id = co_supervisor.user_id

            LEFT JOIN examiner_assignments ea
                ON ea.group_id = tg.group_id

            ORDER BY
                a.session_name DESC,
                tg.group_name ASC
        `);

        const teachersResult = await pool.query(`
            SELECT
                t.teacher_id,
                u.full_name,
                t.teacher_category,
                t.designation,
                t.department

            FROM teachers t

            JOIN user_accounts u
                ON u.user_id = t.user_id

            WHERE
                u.account_type = 'teacher'
                AND u.is_active = TRUE

            ORDER BY u.full_name ASC
        `);

        const groups = groupsResult.rows.map((group) => ({
            id: group.id,
            groupId: group.group_id,
            groupName: group.group_name,

            title: group.thesis_title,
            researchArea: group.research_area,
            finalDocument: group.document_link,
            submittedAt: group.submitted_at,

            members: group.team_members || [],

            session: group.session_name,
            sessionId: group.session_id,

            supervisor: group.supervisor_id
                ? {
                    teacherId: group.supervisor_id,
                    name: group.supervisor_name,
                }
                : null,

            coSupervisor: group.co_supervisor_id
                ? {
                    teacherId: group.co_supervisor_id,
                    name: group.co_supervisor_name,
                }
                : null,

            assignmentStatus: group.assignment_status || "Pending",

            requiredExaminers: group.required_examiners || MIN_EXAMINERS,

            examiners: group.examiners || [],
        }));

        const teachers = teachersResult.rows.map((teacher) => ({
            teacherId: teacher.teacher_id,
            name: teacher.full_name,
            category: teacher.teacher_category,
            designation: teacher.designation,
            department: teacher.department,
        }));

        return res.json({
            success: true,
            groups,
            teachers,
        });

    } catch (error) {
        console.error("Get examiner assignment groups error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to load examiner assignment data.",
        });
    }
};

// =========================================
// SAVE ONE GROUP'S DRAFT
// =========================================

const saveExaminerAssignmentDraft = async (req, res) => {
    const client = await pool.connect();

    try {
        const { groupId } = req.params;
        const { examiners, requiredExaminers } = req.body;

        const directorId = getDirectorId(req);

        if (!groupId) {
            return res.status(400).json({
                message: "Group ID is required.",
            });
        }

        if (!directorId) {
            return res.status(401).json({
                message: "Director authentication is required.",
            });
        }

        const validationError = validateExaminerInput(
            examiners,
            requiredExaminers
        );

        if (validationError) {
            return res.status(400).json({
                message: validationError,
            });
        }

        const examinerIds = examiners.map((id) => String(id));

        await client.query("BEGIN");

        // Lock the group while saving its assignment.
        const groupResult = await client.query(
            `
            SELECT
                tg.group_id,

                COALESCE(
                    ts.supervisor_teacher_id,
                    approved_proposal.supervisor_teacher_id
                ) AS supervisor_teacher_id,

                COALESCE(
                    ts.co_supervisor_teacher_id,
                    approved_proposal.co_supervisor_teacher_id
                ) AS co_supervisor_teacher_id

            FROM thesis_groups tg

            JOIN thesis_submissions ts
                ON ts.group_id = tg.group_id
                AND ts.submission_type = 'final'

            ${APPROVED_PROPOSAL_JOIN}

            WHERE tg.group_id = $1

            FOR UPDATE OF tg
            `,
            [groupId]
        );

        if (groupResult.rowCount === 0) {
            await client.query("ROLLBACK");

            return res.status(404).json({
                message: "Group or submitted final report not found.",
            });
        }

        const group = groupResult.rows[0];

        // A supervisor cannot examine their own group's thesis.
        const excludedIds = [
            group.supervisor_teacher_id,
            group.co_supervisor_teacher_id,
        ]
            .filter(Boolean)
            .map(String);

        if (examinerIds.some((id) => excludedIds.includes(id))) {
            await client.query("ROLLBACK");

            return res.status(400).json({
                message: "A supervisor or co-supervisor cannot be assigned as an examiner.",
            });
        }

        // Verify that all selected examiners are active teachers.
        const teachersResult = await client.query(
            `
            SELECT t.teacher_id

            FROM teachers t

            JOIN user_accounts u
                ON u.user_id = t.user_id

            WHERE
    t.teacher_id = ANY($1::integer[])
    AND u.account_type = 'teacher'
    AND u.is_active = TRUE
            `,
            [examinerIds]
        );

        if (teachersResult.rowCount !== examinerIds.length) {
            await client.query("ROLLBACK");

            return res.status(400).json({
                message: "One or more selected examiners are invalid or inactive.",
            });
        }

        // Create or update the draft.
        // A finalized assignment cannot be edited.
        const assignmentResult = await client.query(
            `
            INSERT INTO examiner_assignments (
                group_id,
                required_examiners,
                assignment_status,
                assigned_by,
                created_at,
                updated_at
            )
            VALUES ($1, $2, 'Draft', $3, NOW(), NOW())

            ON CONFLICT (group_id)
            DO UPDATE SET
                required_examiners = EXCLUDED.required_examiners,
                assigned_by = EXCLUDED.assigned_by,
                updated_at = NOW()

            WHERE examiner_assignments.assignment_status = 'Draft'

            RETURNING assignment_id
            `,
            [groupId, requiredExaminers, directorId]
        );

        if (assignmentResult.rowCount === 0) {
            await client.query("ROLLBACK");

            return res.status(409).json({
                message: "This assignment has already been finalized and cannot be changed.",
            });
        }

        const assignmentId = assignmentResult.rows[0].assignment_id;

        // Replace the existing draft examiners.
        await client.query(
            `
            DELETE FROM examiner_assignment_members
            WHERE assignment_id = $1
            `,
            [assignmentId]
        );

        for (let i = 0; i < examinerIds.length; i++) {
            await client.query(
                `
                INSERT INTO examiner_assignment_members (
                    assignment_id,
                    teacher_id,
                    slot_number
                )
                VALUES ($1, $2, $3)
                `,
                [assignmentId, examinerIds[i], i + 1]
            );
        }

        await client.query("COMMIT");

        return res.json({
            success: true,
            message: "Examiner assignment draft saved successfully.",
            groupId,
            assignmentId,
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("Save examiner assignment draft error:", error);

        return res.status(500).json({
            message: "Unable to save examiner assignment draft.",
        });

    } finally {
        client.release();
    }
};

// =========================================
// FINALIZE ALL GROUP ASSIGNMENTS
// =========================================

const finalizeExaminerAssignments = async (req, res) => {
    const client = await pool.connect();

    try {
        const directorId = getDirectorId(req);
        const { sessionId } = req.body;

        if (!directorId) {
            return res.status(401).json({
                success: false,
                message: "Director authentication is required.",
            });
        }

        if (!sessionId || !Number.isInteger(Number(sessionId))) {
            return res.status(400).json({
                success: false,
                message: "A valid academic session ID is required.",
            });
        }

        await client.query("BEGIN");

        // Find groups with final submissions in this session.
        const groupsResult = await client.query(
            `
            SELECT 
                tg.group_id,

                COALESCE(
                    ts.supervisor_teacher_id,
                    approved_proposal.supervisor_teacher_id
                ) AS supervisor_teacher_id,

                COALESCE(
                    ts.co_supervisor_teacher_id,
                    approved_proposal.co_supervisor_teacher_id
                ) AS co_supervisor_teacher_id,

                ea.assignment_id,
                ea.required_examiners,
                ea.assignment_status

            FROM thesis_groups tg

            JOIN thesis_submissions ts
                ON ts.group_id = tg.group_id
                AND ts.submission_type = 'final'

            JOIN academic_sessions a
                ON a.session_id = ts.academic_session_id

            ${APPROVED_PROPOSAL_JOIN}

            LEFT JOIN examiner_assignments ea
                ON ea.group_id = tg.group_id

            WHERE a.session_id = $1

            ORDER BY tg.group_id

            FOR UPDATE OF tg
            `,
            [Number(sessionId)]
        );

        const groups = groupsResult.rows;

        if (groups.length === 0) {
            await client.query("ROLLBACK");

            return res.status(400).json({
                success: false,
                message: "No final submissions found in this academic session.",
            });
        }

        // Previously finalized groups must remain unchanged.
        const pendingGroups = groups.filter(
            (group) => group.assignment_status !== "Finalized"
        );

        if (pendingGroups.length === 0) {
            await client.query("ROLLBACK");

            return res.status(409).json({
                success: false,
                message: "All examiner assignments in this session are already finalized.",
            });
        }

        // Every pending group must have a saved assignment.
        for (const group of pendingGroups) {

            if (!group.assignment_id) {
                await client.query("ROLLBACK");

                return res.status(400).json({
                    success: false,
                    message: `Group ${group.group_id} does not have an examiner assignment.`,
                });
            }

            if (group.assignment_status !== "Draft") {
                await client.query("ROLLBACK");

                return res.status(400).json({
                    success: false,
                    message: `Group ${group.group_id} does not have a valid draft assignment.`,
                });
            }

            const membersResult = await client.query(
                `
                SELECT teacher_id
                FROM examiner_assignment_members
                WHERE assignment_id = $1
                ORDER BY slot_number
                `,
                [group.assignment_id]
            );

            const required = Number(group.required_examiners);

            if (
                !Number.isInteger(required) ||
                required < MIN_EXAMINERS ||
                required > MAX_EXAMINERS ||
                membersResult.rowCount !== required
            ) {
                await client.query("ROLLBACK");

                return res.status(400).json({
                    success: false,
                    message: `Group ${group.group_id} does not have the required number of examiners.`,
                });
            }

            const examinerIds = membersResult.rows.map(
                (member) => String(member.teacher_id)
            );

            // Check duplicate examiners.
            if (new Set(examinerIds).size !== examinerIds.length) {
                await client.query("ROLLBACK");

                return res.status(400).json({
                    success: false,
                    message: `Group ${group.group_id} has duplicate examiners.`,
                });
            }

            // Supervisors cannot examine their own group's thesis.
            const excludedIds = [
                group.supervisor_teacher_id,
                group.co_supervisor_teacher_id,
            ]
                .filter(Boolean)
                .map(String);

            if (
                examinerIds.some((id) => excludedIds.includes(id))
            ) {
                await client.query("ROLLBACK");

                return res.status(400).json({
                    success: false,
                    message: `Group ${group.group_id} has a supervisor assigned as an examiner.`,
                });
            }

            // Recheck active teachers.
            const activeTeachersResult = await client.query(
                `
                SELECT t.teacher_id
                FROM teachers t
                JOIN user_accounts u
                    ON u.user_id = t.user_id
                WHERE
                    t.teacher_id = ANY($1::integer[])
                    AND u.account_type = 'teacher'
                    AND u.is_active = TRUE
                `,
                [examinerIds]
            );

            if (activeTeachersResult.rowCount !== required) {
                await client.query("ROLLBACK");

                return res.status(400).json({
                    success: false,
                    message: `Group ${group.group_id} contains an invalid or inactive examiner.`,
                });
            }
        }

        // Finalize only pending assignments in this session.
        const assignmentIds = pendingGroups.map(
            (group) => group.assignment_id
        );

        const updateResult = await client.query(
            `
            UPDATE examiner_assignments
            SET
                assignment_status = 'Finalized',
                assigned_by = $1,
                finalized_at = NOW(),
                updated_at = NOW()
            WHERE
                assignment_id = ANY($2::integer[])
                AND assignment_status = 'Draft'
            RETURNING assignment_id
            `,
            [directorId, assignmentIds]
        );

        if (updateResult.rowCount !== pendingGroups.length) {
            await client.query("ROLLBACK");

            return res.status(409).json({
                success: false,
                message: "Some assignments changed during finalization. Please reload and try again.",
            });
        }

        await client.query("COMMIT");

        return res.json({
            success: true,
            message: `Examiner assignments for ${pendingGroups.length} group(s) finalized successfully.`,
            sessionId: Number(sessionId),
            finalizedGroups: pendingGroups.length,
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("Finalize examiner assignments error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to finalize examiner assignments.",
        });

    } finally {
        client.release();
    }
};

// =========================================
// EXPORTS
// =========================================

module.exports = {
    getExaminerAssignmentGroups,
    saveExaminerAssignmentDraft,
    finalizeExaminerAssignments,
};
