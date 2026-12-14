const db = require("../../db");

const isValidGoogleDocsLink = (value) => {
  try {
    const url = new URL(value);

    return (
      url.protocol === "https:" &&
      url.hostname === "docs.google.com" &&
      /^\/document\/(?:u\/\d+\/)?d\/[a-zA-Z0-9_-]+(?:\/|$)/.test(
        url.pathname
      )
    );
  } catch {
    return false;
  }
};


// GET STUDENT'S ASSIGNED DRAFT POSTS

const getDraftPosts = async (req, res) => {
  try {
    const studentUserId = req.user.user_id;

    const query = `
      SELECT
        p.post_id AS "postId",
        p.title,
        p.instructions,

        TO_CHAR(p.deadline, 'YYYY-MM-DD') AS deadline,

        p.created_at AS "createdAt",

        post_owner.full_name AS "postedBy",

        CASE
          WHEN p.status = 'Open'
            AND p.deadline >= CURRENT_DATE
          THEN 'Open'
          ELSE 'Closed'
        END AS status,

        tg.group_id AS "groupId",
        tg.group_name AS "groupName",

        sgs.submission_id AS "submissionId",
        sgs.thesis_title AS "thesisTitle",
        sgs.document_link AS "documentLink",
        sgs.submitted_at AS "submittedAt",

        -- Supervisor feedback
        sf.feedback_id AS "feedbackId",
        sf.feedback_text AS "feedbackText",
        sf.created_at AS "feedbackCreatedAt",
        sf.updated_at AS "feedbackUpdatedAt",
        feedback_owner.full_name AS "feedbackBy"

      FROM students s

      JOIN thesis_enrollments te
        ON te.student_id = s.student_id
        AND te.status = 'Enrolled'

      JOIN thesis_group_members tgm
        ON tgm.enrollment_id = te.enrollment_id
        AND tgm.thesis_session_id = te.thesis_session_id

      JOIN thesis_groups tg
        ON tg.group_id = tgm.group_id
        AND tg.thesis_session_id = tgm.thesis_session_id

      JOIN supervisor_post_groups spg
        ON spg.group_id = tg.group_id
        AND spg.thesis_session_id = tg.thesis_session_id

      JOIN supervisor_submission_posts p
        ON p.post_id = spg.post_id

      JOIN teachers post_teacher
        ON post_teacher.teacher_id = p.supervisor_teacher_id

      JOIN user_accounts post_owner
        ON post_owner.user_id = post_teacher.user_id

      LEFT JOIN supervisor_group_submissions sgs
        ON sgs.post_id = p.post_id
        AND sgs.group_id = tg.group_id
        AND sgs.thesis_session_id = tg.thesis_session_id

      -- Get feedback for the group's submitted draft
      LEFT JOIN supervisor_submission_feedback sf
        ON sf.submission_id = sgs.submission_id

      LEFT JOIN teachers feedback_teacher
        ON feedback_teacher.teacher_id = sf.teacher_id

      LEFT JOIN user_accounts feedback_owner
        ON feedback_owner.user_id = feedback_teacher.user_id

      WHERE s.user_id = $1

      ORDER BY p.created_at DESC;
    `;

    const result = await db.query(query, [studentUserId]);

    const posts = result.rows.map((post) => ({
      postId: post.postId,
      title: post.title,
      instructions: post.instructions,
      deadline: post.deadline,
      createdAt: post.createdAt,
      postedBy: post.postedBy,
      status: post.status,
      groupId: post.groupId,
      groupName: post.groupName,

      submission: post.submissionId
        ? {
            submissionId: post.submissionId,
            thesisTitle: post.thesisTitle,
            documentLink: post.documentLink,
            submittedAt: post.submittedAt,

            feedback: post.feedbackId
              ? {
                  feedbackId: post.feedbackId,
                  feedbackText: post.feedbackText,
                  feedbackBy: post.feedbackBy,
                  createdAt: post.feedbackCreatedAt,
                  updatedAt: post.feedbackUpdatedAt,
                }
              : null,
          }
        : null,
    }));

    return res.status(200).json({
      success: true,
      posts,
    });

  } catch (error) {
    console.error("Get draft posts error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve draft submission posts.",
    });
  }
};


// SUBMIT GOOGLE DOCS LINK

const submitDraft = async (req, res) => {
  try {
    const studentUserId = req.user.user_id;
    const postId = Number(req.params.postId);
    const { documentLink } = req.body;

    // Validate post ID
    if (!Number.isInteger(postId) || postId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid post ID.",
      });
    }

    // Validate Google Docs link
    if (
      typeof documentLink !== "string" ||
      !isValidGoogleDocsLink(documentLink.trim())
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid Google Docs document link.",
      });
    }

    const cleanLink = documentLink.trim();

    // Find the student's assigned group
    const assignmentQuery = `
      SELECT
        p.post_id,
        p.title AS "postTitle",
        spg.group_id AS "groupId",
        spg.thesis_session_id AS "thesisSessionId",

        (
          SELECT ts.thesis_title

          FROM thesis_group_members member

          JOIN thesis_enrollments enrollment
            ON enrollment.enrollment_id = member.enrollment_id
            AND enrollment.thesis_session_id = member.thesis_session_id

          JOIN students student
            ON student.student_id = enrollment.student_id

          JOIN thesis_submissions ts
            ON ts.student_user_id = student.user_id::TEXT
            AND ts.submission_type = 'proposal'

          WHERE member.group_id = spg.group_id
            AND member.thesis_session_id = spg.thesis_session_id

          ORDER BY ts.submitted_at DESC
          LIMIT 1
        ) AS "thesisTitle"

      FROM supervisor_post_groups spg

      JOIN supervisor_submission_posts p
        ON p.post_id = spg.post_id

      JOIN thesis_group_members tgm
        ON tgm.group_id = spg.group_id
        AND tgm.thesis_session_id = spg.thesis_session_id

      JOIN thesis_enrollments te
        ON te.enrollment_id = tgm.enrollment_id
        AND te.thesis_session_id = tgm.thesis_session_id

      JOIN students s
        ON s.student_id = te.student_id

      WHERE p.post_id = $1
        AND s.user_id = $2
        AND te.status = 'Enrolled'
        AND p.status = 'Open'
        AND p.deadline >= CURRENT_DATE

      LIMIT 1;
    `;

    const assignmentResult = await db.query(
      assignmentQuery,
      [postId, studentUserId]
    );

    if (assignmentResult.rows.length === 0) {
      return res.status(403).json({
        success: false,
        message:
          "This post is not assigned to your group, or it is closed or past its deadline.",
      });
    }

    const assignment = assignmentResult.rows[0];

    // Check proposal title
    if (!assignment.thesisTitle) {
      return res.status(400).json({
        success: false,
        message:
          "Your group does not have a proposal submission yet. Please submit your proposal first.",
      });
    }

    // Save the Google Docs link
    const insertQuery = `
      INSERT INTO supervisor_group_submissions (
        post_id,
        group_id,
        thesis_session_id,
        thesis_title,
        document_link,
        submitted_by_user_id,
        submitted_at
      )

      VALUES (
        $1,
        $2,
        $3,
        $4,
        $5,
        $6,
        CURRENT_TIMESTAMP
      )

      ON CONFLICT (post_id, group_id)

      DO UPDATE SET
        thesis_title = EXCLUDED.thesis_title,
        document_link = EXCLUDED.document_link,
        submitted_by_user_id = EXCLUDED.submitted_by_user_id,
        submitted_at = CURRENT_TIMESTAMP

      WHERE supervisor_group_submissions.submitted_at IS NULL

      RETURNING
        submission_id AS "submissionId",
        post_id AS "postId",
        group_id AS "groupId",
        thesis_session_id AS "thesisSessionId",
        thesis_title AS "thesisTitle",
        document_link AS "documentLink",
        submitted_by_user_id AS "submittedByUserId",
        submitted_at AS "submittedAt";
    `;

    const submissionResult = await db.query(insertQuery, [
      postId,
      assignment.groupId,
      assignment.thesisSessionId,
      assignment.thesisTitle,
      cleanLink,
      studentUserId,
    ]);

    if (submissionResult.rows.length === 0) {
      return res.status(409).json({
        success: false,
        message: "Your group has already submitted this draft.",
      });
    }

    return res.status(201).json({
      success: true,
      message: "Draft submitted successfully.",
      submission: submissionResult.rows[0],
    });

  } catch (error) {
    console.error("Submit draft error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to submit the draft.",
    });
  }
};


module.exports = {
  getDraftPosts,
  submitDraft,
};