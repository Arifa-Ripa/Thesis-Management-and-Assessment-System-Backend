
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

    if (
        cleanedIds.some(
            (id) => !id || id === "undefined" || id === "null"
        )
    ) {
        return "Invalid examiner selection.";
    }

    if (new Set(cleanedIds).size !== cleanedIds.length) {
        return "The same examiner cannot be assigned more than once.";
    }

    return null;
}

// =========================================
// HELPER: APPROVED PROPOSAL JOIN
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
// HELPER: GET GROUP SUPERVISORS
// =========================================

function getExcludedTeacherIds(group) {
    return [
        group.supervisor_teacher_id,
        group.co_supervisor_teacher_id,
    ]
        .filter((id) => id !== null && id !== undefined)
        .map(Number);
}

// =========================================
// GET GROUPS, SESSIONS AND ACTIVE TEACHERS
// =========================================

const getExaminerAssignmentGroups = async (req, res) => {
    try {
        // Get all academic sessions.
        const sessionsResult = await pool.query(`
            SELECT
                session_id,
                session_name,
                created_at
            FROM academic_sessions
            ORDER BY created_at DESC, session_id DESC
        `);

        const sessions = sessionsResult.rows;

        const currentSession =
            sessions.length > 0 ? sessions[0] : null;

        // Get thesis groups with final submissions.
        const groupsResult = await pool.query(`
            SELECT
                tg.group_id AS id,
                tg.group_id,
                tg.group_name,

                ts.thesis_title,
                ts.research_area,
                ts.document_link,
                ts.submitted_at,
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
                a.created_at DESC,
                a.session_id DESC,
                tg.group_name ASC
        `);

        // Get ALL active teachers.
        // Committee membership is NOT required.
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

        // Format groups for frontend.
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

            assignmentId: group.assignment_id,

            assignmentStatus:
                group.assignment_status || "Pending",

            requiredExaminers:
                group.required_examiners || MIN_EXAMINERS,

            examiners: group.examiners || [],
        }));

        // Format teachers for frontend.
        const teachers = teachersResult.rows.map((teacher) => ({
            teacherId: teacher.teacher_id,
            name: teacher.full_name,
            category: teacher.teacher_category,
            designation: teacher.designation,
            department: teacher.department,
        }));

        return res.json({
            success: true,
            sessions,
            currentSession,
            groups,
            teachers,
        });

    } catch (error) {
        console.error(
            "Get examiner assignment groups error:",
            error
        );

        return res.status(500).json({
            success: false,
            message: "Unable to load examiner assignment data.",
        });
    }
};

// =========================================
// SAVE OR UPDATE ONE GROUP'S ASSIGNMENT
// =========================================

const saveExaminerAssignmentDraft = async (req, res) => {
    const client = await pool.connect();

    let transactionStarted = false;

    try {
        const { groupId } = req.params;
        const { examiners, requiredExaminers } = req.body;

        const directorId = getDirectorId(req);

        // Validate group ID.
        if (!groupId || !String(groupId).trim()) {
            return res.status(400).json({
                success: false,
                message: "Group ID is required.",
            });
        }

        // Validate director.
        if (!directorId) {
            return res.status(401).json({
                success: false,
                message: "Director authentication is required.",
            });
        }

        // Validate examiner count and array.
        const required = Number(requiredExaminers);

        const validationError = validateExaminerInput(
            examiners,
            required
        );

        if (validationError) {
            return res.status(400).json({
                success: false,
                message: validationError,
            });
        }

        // Convert IDs to numbers.
        const examinerIds = examiners.map((id) => Number(id));

        if (
            examinerIds.some(
                (id) => !Number.isInteger(id) || id <= 0
            )
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid examiner ID.",
            });
        }

        await client.query("BEGIN");
        transactionStarted = true;

        // -------------------------------------
        // GET GROUP AND ITS SUPERVISORS
        // -------------------------------------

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
            transactionStarted = false;

            return res.status(404).json({
                success: false,
                message: "Group or submitted final report not found.",
            });
        }

        const group = groupResult.rows[0];

        // -------------------------------------
        // EXCLUDE SUPERVISOR AND CO-SUPERVISOR
        // -------------------------------------

        const excludedIds = getExcludedTeacherIds(group);

        if (
            examinerIds.some((id) => excludedIds.includes(id))
        ) {
            await client.query("ROLLBACK");
            transactionStarted = false;

            return res.status(400).json({
                success: false,
                message:
                    "A supervisor or co-supervisor cannot be assigned as an examiner for their own group.",
            });
        }

        // -------------------------------------
        // VALIDATE SELECTED ACTIVE TEACHERS
        // -------------------------------------
        //
        // IMPORTANT:
        // Any active teacher can be an examiner.
        // Committee membership is NOT required.
        //
        // Only check the teacher IDs selected by the director.
        // Do not retrieve all teachers and compare their total count.
        // -------------------------------------

        const teachersResult = await client.query(
            `
            SELECT
                t.teacher_id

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
            transactionStarted = false;

            return res.status(400).json({
                success: false,
                message:
                    "One or more selected examiners are invalid or inactive.",
            });
        }

        // -------------------------------------
        // CREATE OR UPDATE ASSIGNMENT
        // -------------------------------------
        //
        // New assignment:
        // assignment_status = Draft
        //
        // Existing Draft:
        // remains Draft
        //
        // Existing Finalized:
        // remains Finalized
        //
        // This allows editing finalized assignments
        // without changing their visibility/status.
        // -------------------------------------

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

            VALUES (
                $1,
                $2,
                'Draft',
                $3,
                NOW(),
                NOW()
            )

            ON CONFLICT (group_id)

            DO UPDATE SET
                required_examiners = EXCLUDED.required_examiners,
                assigned_by = EXCLUDED.assigned_by,
                updated_at = NOW()

            RETURNING
                assignment_id,
                assignment_status
            `,
            [groupId, required, directorId]
        );

        const assignmentId =
            assignmentResult.rows[0].assignment_id;

        const assignmentStatus =
            assignmentResult.rows[0].assignment_status;

        // -------------------------------------
        // DELETE OLD EXAMINER ASSIGNMENTS
        // -------------------------------------

        await client.query(
            `
            DELETE FROM examiner_assignment_members
            WHERE assignment_id = $1
            `,
            [assignmentId]
        );

        // -------------------------------------
        // INSERT NEW EXAMINER ASSIGNMENTS
        // -------------------------------------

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
                [
                    assignmentId,
                    examinerIds[i],
                    i + 1,
                ]
            );
        }

        // -------------------------------------
        // COMMIT
        // -------------------------------------

        await client.query("COMMIT");
        transactionStarted = false;

        return res.json({
            success: true,

            message:
                assignmentStatus === "Finalized"
                    ? "Finalized examiner assignment updated successfully."
                    : "Examiner assignment saved successfully.",

            groupId,
            assignmentId,
            assignmentStatus,
        });

    } catch (error) {
        if (transactionStarted) {
            await client.query("ROLLBACK").catch(() => {});
        }

        console.error(
            "Save examiner assignment error:",
            error
        );

        return res.status(500).json({
            success: false,
            message: "Unable to save examiner assignment.",
        });

    } finally {
        client.release();
    }
};

// =========================================
// FINALIZE PENDING ASSIGNMENTS IN A SESSION
// =========================================

const finalizeExaminerAssignments = async (req, res) => {
    const client = await pool.connect();

    let transactionStarted = false;

    try {
        const directorId = getDirectorId(req);
        const sessionId = Number(req.body.sessionId);

        if (!directorId) {
            return res.status(401).json({
                success: false,
                message: "Director authentication is required.",
            });
        }

        if (
            !Number.isInteger(sessionId) ||
            sessionId <= 0
        ) {
            return res.status(400).json({
                success: false,
                message: "A valid academic session ID is required.",
            });
        }

        await client.query("BEGIN");
        transactionStarted = true;

        // -------------------------------------
        // GET GROUPS IN SELECTED SESSION
        // -------------------------------------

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
            [sessionId]
        );

        const groups = groupsResult.rows;

        if (groups.length === 0) {
            await client.query("ROLLBACK");
            transactionStarted = false;

            return res.status(400).json({
                success: false,
                message:
                    "No final submissions found in this academic session.",
            });
        }

        // -------------------------------------
        // FIND DRAFT ASSIGNMENTS
        // -------------------------------------

        const pendingGroups = groups.filter(
            (group) =>
                String(group.assignment_status || "").toLowerCase() ===
                "draft"
        );

        if (pendingGroups.length === 0) {
            await client.query("ROLLBACK");
            transactionStarted = false;

            return res.status(409).json({
                success: false,
                message:
                    "There are no saved Draft assignments to finalize in this session.",
            });
        }

        // -------------------------------------
        // VALIDATE EVERY PENDING ASSIGNMENT
        // -------------------------------------

        for (const group of pendingGroups) {
            if (!group.assignment_id) {
                throw new Error(
                    `Group ${group.group_id} does not have an examiner assignment.`
                );
            }

            // Get assigned examiners.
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

            // Validate examiner count.
            if (
                !Number.isInteger(required) ||
                required < MIN_EXAMINERS ||
                required > MAX_EXAMINERS ||
                membersResult.rowCount !== required
            ) {
                throw new Error(
                    `Group ${group.group_id} does not have exactly ${required} examiners.`
                );
            }

            const examinerIds = membersResult.rows.map(
                (member) => Number(member.teacher_id)
            );

            // Validate duplicate examiners.
            if (
                new Set(examinerIds).size !== examinerIds.length
            ) {
                throw new Error(
                    `Group ${group.group_id} contains duplicate examiners.`
                );
            }

            // ---------------------------------
            // EXCLUDE SUPERVISOR AND CO-SUPERVISOR
            // ---------------------------------

            const excludedIds = getExcludedTeacherIds(group);

            if (
                examinerIds.some((id) => excludedIds.includes(id))
            ) {
                throw new Error(
                    `Group ${group.group_id} has a supervisor assigned as an examiner.`
                );
            }

            // ---------------------------------
            // VERIFY ACTIVE TEACHERS
            // ---------------------------------
            //
            // Any active teacher is acceptable.
            // Committee membership is not checked.
            // ---------------------------------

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
                throw new Error(
                    `Group ${group.group_id} contains an invalid or inactive examiner.`
                );
            }
        }

        // -------------------------------------
        // FINALIZE ONLY DRAFT ASSIGNMENTS
        // -------------------------------------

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
            throw new Error(
                "Some assignments changed during finalization. Please reload and try again."
            );
        }

        // -------------------------------------
        // COMMIT
        // -------------------------------------

        await client.query("COMMIT");
        transactionStarted = false;

        return res.json({
            success: true,

            message:
                `Examiner assignments for ${pendingGroups.length} group(s) finalized successfully.`,

            sessionId,
            finalizedGroups: pendingGroups.length,
        });

    } catch (error) {
        if (transactionStarted) {
            await client.query("ROLLBACK").catch(() => {});
        }

        console.error(
            "Finalize examiner assignments error:",
            error
        );

        return res.status(400).json({
            success: false,
            message:
                error.message ||
                "Unable to finalize examiner assignments.",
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
