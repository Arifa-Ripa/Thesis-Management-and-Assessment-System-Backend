const pool = require("../../db");

// SAVE OR UPDATE FEEDBACK
async function saveSubmissionFeedback(req, res) {
    try {
        const teacherId = req.teacher?.teacher_id;
        const submissionId = Number(req.params.submissionId);
        const { feedbackText } = req.body;

        // Validate teacher
        if (!teacherId) {
            return res.status(403).json({
                success: false,
                message: "Teacher access required.",
            });
        }

        // Validate submission ID
        if (
            !Number.isInteger(submissionId) ||
            submissionId <= 0
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid submission ID.",
            });
        }

        // Validate feedback
        if (
            typeof feedbackText !== "string" ||
            !feedbackText.trim()
        ) {
            return res.status(400).json({
                success: false,
                message: "Please write your feedback.",
            });
        }

        const cleanFeedback = feedbackText.trim();

        if (cleanFeedback.length > 5000) {
            return res.status(400).json({
                success: false,
                message: "Feedback cannot exceed 5000 characters.",
            });
        }

        /*
          Only the teacher who created the draft request
          can save or update its feedback.
        */

        const result = await pool.query(
            `
            INSERT INTO supervisor_submission_feedback (
                submission_id,
                teacher_id,
                feedback_text
            )
            SELECT
                sgs.submission_id,
                t.teacher_id,
                $2
            FROM supervisor_group_submissions sgs

            INNER JOIN supervisor_submission_posts p
                ON p.post_id = sgs.post_id

            INNER JOIN teachers t
                ON t.teacher_id = p.supervisor_teacher_id

            WHERE sgs.submission_id = $1
              AND sgs.submitted_at IS NOT NULL
              AND t.teacher_id = $3

            ON CONFLICT (submission_id)
            DO UPDATE SET
                feedback_text = EXCLUDED.feedback_text,
                updated_at = CURRENT_TIMESTAMP

            WHERE supervisor_submission_feedback.teacher_id = EXCLUDED.teacher_id

            RETURNING
                feedback_id AS "feedbackId",
                submission_id AS "submissionId",
                feedback_text AS "feedbackText",
                created_at AS "createdAt",
                updated_at AS "updatedAt"
            `,
            [
                submissionId,
                cleanFeedback,
                teacherId,
            ]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({
                success: false,
                message:
                    "Submitted draft not found, or you are not the teacher who created this request.",
            });
        }

        return res.status(200).json({
            success: true,
            message: "Feedback saved successfully.",
            feedback: result.rows[0],
        });

    } catch (error) {
        console.error(
            "Save submission feedback error:",
            error
        );

        return res.status(500).json({
            success: false,
            message: "Failed to save feedback.",
        });
    }
}

module.exports = {
    saveSubmissionFeedback,
};