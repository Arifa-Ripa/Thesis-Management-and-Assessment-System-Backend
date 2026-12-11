
const pool = require("../../db");

// =====================================================
// GET /api/director/result-archive/sessions
// Get academic sessions and evaluation completion.
// =====================================================

const getArchivedSessions = async (req, res) => {
    try {
        const result = await pool.query(`
            WITH session_students AS (
                SELECT DISTINCT
                    te.thesis_session_id,
                    te.enrollment_id
                FROM thesis_enrollments te

                INNER JOIN thesis_group_members tgm
                    ON tgm.enrollment_id = te.enrollment_id
                    AND tgm.thesis_session_id = te.thesis_session_id

                INNER JOIN thesis_groups tg
                    ON tg.group_id = tgm.group_id
                    AND tg.thesis_session_id = tgm.thesis_session_id

                INNER JOIN thesis_submissions ts
                    ON ts.group_id = tg.group_id
                    AND ts.academic_session_id = te.thesis_session_id
                    AND ts.submission_type = 'final'

                WHERE LOWER(COALESCE(te.status, '')) <> 'withdrawn'
            ),

            student_categories AS (
                SELECT
                    ss.thesis_session_id,
                    ss.enrollment_id,

                    BOOL_OR(se.evaluation_type = 'supervisor')
                        AS has_supervisor,

                    BOOL_OR(se.evaluation_type = 'final_report')
                        AS has_final_report,

                    BOOL_OR(se.evaluation_type = 'presentation')
                        AS has_presentation

                FROM session_students ss

                LEFT JOIN student_evaluations se
                    ON se.enrollment_id = ss.enrollment_id
                    AND se.thesis_session_id = ss.thesis_session_id

                GROUP BY
                    ss.thesis_session_id,
                    ss.enrollment_id
            ),

            session_counts AS (
                SELECT
                    thesis_session_id,
                    COUNT(*)::INTEGER AS student_count,

                    COUNT(*) FILTER (
                        WHERE has_supervisor
                        AND has_final_report
                        AND has_presentation
                    )::INTEGER AS completed_count

                FROM student_categories
                GROUP BY thesis_session_id
            ),

            session_departments AS (
                SELECT
                    academic_session_id,

                    STRING_AGG(
                        DISTINCT department,
                        ', ' ORDER BY department
                    ) AS department

                FROM thesis_committees
                GROUP BY academic_session_id
            )

            SELECT
                a.session_id,
                a.session_name,

                COALESCE(sc.student_count, 0) AS students,
                COALESCE(sc.completed_count, 0) AS completed,

                COALESCE(
                    sd.department,
                    'Not specified'
                ) AS department,

                CASE
                    WHEN COALESCE(sc.student_count, 0) = 0
                        THEN 'No Results'

                    WHEN sc.completed_count = sc.student_count
                        THEN 'Completed'

                    ELSE 'In Progress'
                END AS status

            FROM academic_sessions a

            LEFT JOIN session_counts sc
                ON sc.thesis_session_id = a.session_id

            LEFT JOIN session_departments sd
                ON sd.academic_session_id = a.session_id

            ORDER BY
                a.created_at DESC,
                a.session_id DESC
        `);

        const sessions = result.rows.map((row) => ({
            id: row.session_id,
            sessionId: row.session_id,
            session: row.session_name,
            academicYear: row.session_name,
            department: row.department,
            students: Number(row.students),
            completed: Number(row.completed),
            status: row.status,
        }));

        return res.status(200).json({
            success: true,
            sessions,
        });

    } catch (error) {
        console.error("Get archived sessions error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to load archived sessions.",
        });
    }
};


// =====================================================
// GET /api/director/result-archive/sessions/:sessionId/results
// Get students and their evaluation data.
// =====================================================

const getSessionResults = async (req, res) => {
    try {
        const sessionId = Number(req.params.sessionId);

        if (
            !Number.isInteger(sessionId) ||
            sessionId <= 0
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid academic session ID.",
            });
        }

        // -------------------------------------
        // 1. CHECK SESSION
        // -------------------------------------

        const sessionResult = await pool.query(
            `
            SELECT
                session_id,
                session_name
            FROM academic_sessions
            WHERE session_id = $1
            `,
            [sessionId]
        );

        if (sessionResult.rowCount === 0) {
            return res.status(404).json({
                success: false,
                message: "Academic session not found.",
            });
        }

        const session = sessionResult.rows[0];


        // -------------------------------------
        // 2. GET STUDENTS AND EXPECTED EVALUATORS
        // -------------------------------------

        const studentsResult = await pool.query(
            `
            SELECT
                te.enrollment_id,
                te.student_id,
                te.thesis_session_id,

                s.registration_no,

                student_user.full_name AS student_name,

                tg.group_id,
                tg.group_name,

                ts.submission_id AS report_submission_id,
                ts.thesis_title,

                COALESCE(
                    ts.supervisor_teacher_id,
                    approved_proposal.supervisor_teacher_id
                ) AS supervisor_id,

                supervisor_user.full_name AS supervisor_name,

                COALESCE(
                    ts.co_supervisor_teacher_id,
                    approved_proposal.co_supervisor_teacher_id
                ) AS co_supervisor_id,

                co_supervisor_user.full_name AS co_supervisor_name,

                COALESCE(
                    (
                        SELECT json_agg(
                            json_build_object(
                                'teacherId', eam.teacher_id,
                                'name', examiner_user.full_name
                            )
                            ORDER BY eam.slot_number
                        )

                        FROM examiner_assignments ea

                        INNER JOIN examiner_assignment_members eam
                            ON eam.assignment_id = ea.assignment_id

                        INNER JOIN teachers examiner
                            ON examiner.teacher_id = eam.teacher_id

                        INNER JOIN user_accounts examiner_user
                            ON examiner_user.user_id = examiner.user_id

                        WHERE
                            ea.group_id = tg.group_id
                            AND ea.assignment_status = 'Finalized'
                    ),
                    '[]'::json
                ) AS examiners

            FROM thesis_group_members tgm

            INNER JOIN thesis_groups tg
                ON tg.group_id = tgm.group_id
                AND tg.thesis_session_id = tgm.thesis_session_id

            INNER JOIN thesis_enrollments te
                ON te.enrollment_id = tgm.enrollment_id
                AND te.thesis_session_id = tgm.thesis_session_id

            INNER JOIN students s
                ON s.student_id = te.student_id

            INNER JOIN user_accounts student_user
                ON student_user.user_id = s.user_id

            INNER JOIN thesis_submissions ts
                ON ts.group_id = tg.group_id
                AND ts.academic_session_id = te.thesis_session_id
                AND ts.submission_type = 'final'

            LEFT JOIN LATERAL (
                SELECT
                    p.supervisor_teacher_id,
                    p.co_supervisor_teacher_id

                FROM thesis_submissions p

                WHERE
                    p.group_id = tg.group_id
                    AND p.academic_session_id = te.thesis_session_id
                    AND p.submission_type = 'proposal'
                    AND p.review_status = 'Approved'
                    AND p.decided_at IS NOT NULL

                ORDER BY p.decided_at DESC
                LIMIT 1
            ) approved_proposal ON TRUE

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

            WHERE
                te.thesis_session_id = $1
                AND LOWER(COALESCE(te.status, '')) <> 'withdrawn'

            ORDER BY
                tg.group_name,
                s.registration_no
            `,
            [sessionId]
        );


        // -------------------------------------
        // 3. GET ALL EVALUATIONS
        // -------------------------------------

        const evaluationsResult = await pool.query(
            `
            SELECT
                se.evaluation_id,
                se.enrollment_id,
                se.student_id,
                se.group_id,
                se.thesis_session_id,
                se.evaluator_teacher_id,
                se.evaluation_type,
                se.marks,
                se.max_marks,

                evaluator_user.full_name AS evaluator_name

            FROM student_evaluations se

            INNER JOIN teachers evaluator
                ON evaluator.teacher_id = se.evaluator_teacher_id

            INNER JOIN user_accounts evaluator_user
                ON evaluator_user.user_id = evaluator.user_id

            WHERE
                se.thesis_session_id = $1
                AND se.evaluation_type IN (
                    'supervisor',
                    'presentation',
                    'final_report'
                )

            ORDER BY evaluator_user.full_name
            `,
            [sessionId]
        );


        // -------------------------------------
        // 4. GROUP EVALUATIONS BY ENROLLMENT
        // -------------------------------------

        const evaluationsByEnrollment = {};

        for (const evaluation of evaluationsResult.rows) {
            const enrollmentId = evaluation.enrollment_id;

            if (!evaluationsByEnrollment[enrollmentId]) {
                evaluationsByEnrollment[enrollmentId] = [];
            }

            evaluationsByEnrollment[enrollmentId].push({
                evaluationId: evaluation.evaluation_id,

                evaluatorId: evaluation.evaluator_teacher_id,
                evaluatorName: evaluation.evaluator_name,

                type: evaluation.evaluation_type,

                mark: Number(evaluation.marks),
                maxMark: Number(evaluation.max_marks),
            });
        }


        // -------------------------------------
        // 5. PREPARE STUDENT DATA
        // -------------------------------------

        const students = studentsResult.rows.map((student) => ({
            id: student.enrollment_id,
            enrollmentId: student.enrollment_id,
            studentId: student.student_id,

            registration: student.registration_no,
            name: student.student_name,

            groupId: student.group_id,
            group: student.group_name,

            sessionId: session.session_id,
            session: session.session_name,

            thesisTitle: student.thesis_title,
            reportSubmissionId: student.report_submission_id,

            supervisors: [
                student.supervisor_id
                    ? {
                        teacherId: student.supervisor_id,
                        name: student.supervisor_name,
                    }
                    : null,

                student.co_supervisor_id
                    ? {
                        teacherId: student.co_supervisor_id,
                        name: student.co_supervisor_name,
                    }
                    : null,
            ].filter(Boolean),

            examiners: student.examiners || [],

            evaluations:
                evaluationsByEnrollment[student.enrollment_id] || [],
        }));

        return res.status(200).json({
            success: true,

            session: {
                sessionId: session.session_id,
                session: session.session_name,
            },

            students,
        });

    } catch (error) {
        console.error("Get session results error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to load results for this session.",
        });
    }
};


module.exports = {
    getArchivedSessions,
    getSessionResults,
};
