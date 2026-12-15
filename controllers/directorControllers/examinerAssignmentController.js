
const pool = require("../../db");

const MIN_EXAMINERS = 2;
const MAX_EXAMINERS = 4;

// =========================================
// HELPER: GET DIRECTOR / USER ID
// =========================================

function getDirectorId(req) {
    return (
        req.user?.user_id ??
        req.user?.userId ??
        req.user?.id ??
        req.user?.director_id ??
        null
    );
}

// =========================================
// HELPER: GET ACCESSIBLE ACADEMIC SESSIONS
// =========================================

async function getAccessibleSessions(userId, db = pool) {
    const result = await db.query(
        `
        SELECT DISTINCT
            a.session_id,
            a.session_name,
            a.created_at
        FROM teachers t

        INNER JOIN thesis_committees tc
            ON tc.chairman_teacher_id = t.teacher_id

        INNER JOIN academic_sessions a
            ON a.session_id = tc.academic_session_id

        WHERE
            t.user_id = $1
            AND t.teacher_category = 'faculty'

        ORDER BY
            a.created_at DESC,
            a.session_id DESC
        `,
        [userId]
    );

    return result.rows;
}

// =========================================
// HELPER: CHECK SESSION ACCESS
// =========================================

async function hasSessionAccess(userId, sessionId, db = pool) {
    const result = await db.query(
        `
        SELECT EXISTS (
            SELECT 1
            FROM teachers t

            INNER JOIN thesis_committees tc
                ON tc.chairman_teacher_id = t.teacher_id

            WHERE
                t.user_id = $1
                AND t.teacher_category = 'faculty'
                AND tc.academic_session_id = $2
        ) AS has_access
        `,
        [userId, sessionId]
    );

    return result.rows[0].has_access;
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
        const directorId = getDirectorId(req);

        if (!directorId) {
            return res.status(401).json({
                success: false,
                message: "Authentication is required.",
            });
        }

        // -------------------------------------
        // GET ONLY CHAIRMAN-APPOINTED SESSIONS
        // -------------------------------------

        const sessions = await getAccessibleSessions(directorId);

        const sessionIds = sessions.map(
            (session) => session.session_id
        );

        const currentSession =
            sessions.length > 0 ? sessions[0] : null;

        // -------------------------------------
        // GET GROUPS ONLY FROM ACCESSIBLE SESSIONS
        // -------------------------------------

        const groupsResult = await pool.query(
            `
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

            WHERE
                ts.academic_session_id = ANY($1::integer[])

            ORDER BY
                a.created_at DESC,
                a.session_id DESC,
                tg.group_name ASC
            `,
            [sessionIds]
        );

        // -------------------------------------
        // GET ALL ACTIVE TEACHERS
        // -------------------------------------
        //
        // Any active teacher can be an examiner.
        // Committee membership is NOT required.
        //
        // Supervisors and co-supervisors are excluded
        // separately when saving an assignment.
        // -------------------------------------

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
                u.account_type IN ('teacher', 'director')
                AND u.is_active = TRUE

            ORDER BY u.full_name ASC
        `);

        // -------------------------------------
        // FORMAT GROUPS FOR FRONTEND
        // -------------------------------------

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

        // -------------------------------------
        // FORMAT TEACHERS FOR FRONTEND
        // -------------------------------------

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

        // -------------------------------------
        // VALIDATE GROUP ID
        // -------------------------------------

        if (!groupId || !String(groupId).trim()) {
            return res.status(400).json({
                success: false,
                message: "Group ID is required.",
            });
        }

        // -------------------------------------
        // VALIDATE USER
        // -------------------------------------

        if (!directorId) {
            return res.status(401).json({
                success: false,
                message: "Authentication is required.",
            });
        }

        // -------------------------------------
        // VALIDATE EXAMINER COUNT AND ARRAY
        // -------------------------------------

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

        // -------------------------------------
        // CONVERT EXAMINER IDS TO NUMBERS
        // -------------------------------------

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

        // -------------------------------------
        // START TRANSACTION
        // -------------------------------------

        await client.query("BEGIN");
        transactionStarted = true;

        // -------------------------------------
        // GET GROUP, SESSION AND SUPERVISORS
        // -------------------------------------

        const groupResult = await client.query(
            `
            SELECT
                tg.group_id,
                ts.academic_session_id,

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
        // CHECK CHAIRMAN SESSION ACCESS
        // -------------------------------------
        //
        // The user can assign examiners only if
        // they are Chairman of this group's session.
        //
        // This check also protects against manually
        // sending an unauthorized groupId.
        // -------------------------------------

        const sessionAccess = await hasSessionAccess(
            directorId,
            group.academic_session_id,
            client
        );

        if (!sessionAccess) {
            await client.query("ROLLBACK");
            transactionStarted = false;

            return res.status(403).json({
                success: false,
                message:
                    "You are not authorized to assign examiners for this academic session.",
            });
        }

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
        // Any active teacher can be an examiner.
        // Committee membership is NOT required.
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
                AND u.account_type IN ('teacher', 'director')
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
        // Preserving your existing SQL behavior:
        // assignment_status = Finalized
        //
        // Existing finalized assignments remain
        // finalized when updated.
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
                'Finalized',
                $3,
                NOW(),
                NOW()
            )

            ON CONFLICT (group_id)

            DO UPDATE SET
                required_examiners = EXCLUDED.required_examiners,
                assignment_status = 'Finalized',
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
        // COMMIT TRANSACTION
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
// EXPORTS
// =========================================

module.exports = {
    getExaminerAssignmentGroups,
    saveExaminerAssignmentDraft,
};
