const pool = require("../../db");

// =========================================
// VALIDATE DATE
// =========================================

const isValidDate = (date) => {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return false;
  }

  const parsedDate = new Date(`${date}T00:00:00.000Z`);

  return (
    !Number.isNaN(parsedDate.getTime()) &&
    parsedDate.toISOString().slice(0, 10) === date
  );
};

// =========================================
// HELPER: GET SUPERVISOR TEACHER ID
// =========================================

const getSupervisorTeacherId = async (userId) => {
  const result = await pool.query(
    `
    SELECT teacher_id
    FROM teachers
    WHERE user_id = $1
    `,
    [userId]
  );

  return result.rows.length > 0
    ? result.rows[0].teacher_id
    : null;
};

// =========================================
// GET ASSIGNED ACADEMIC SESSIONS
// GET /api/supervisor/sessions
// =========================================

const getSupervisorSessions = async (req, res) => {
  try {
    const userId = req.user.user_id;
    const teacherId = await getSupervisorTeacherId(userId);

    if (!teacherId) {
      return res.status(403).json({
        success: false,
        message: "Supervisor account not found.",
      });
    }

    const result = await pool.query(
      `
      SELECT DISTINCT
          ac.session_id,
          ac.session_name

      FROM thesis_submissions ts

      JOIN academic_sessions ac
          ON ac.session_id = ts.academic_session_id

      WHERE ts.submission_type = 'proposal'
        AND ts.review_status = 'Approved'
        AND (
            ts.supervisor_teacher_id = $1
            OR ts.co_supervisor_teacher_id = $1
        )

      ORDER BY ac.session_name DESC
      `,
      [teacherId]
    );

    return res.status(200).json({
      success: true,
      sessions: result.rows,
    });

  } catch (error) {
    console.error("Get supervisor sessions error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to load academic sessions.",
      error: error.message,
    });
  }
};

// =========================================
// GET ASSIGNED GROUPS
// GET /api/supervisor/groups
// =========================================

const getAssignedGroups = async (req, res) => {
  try {
    const userId = req.user.user_id;
    const teacherId = await getSupervisorTeacherId(userId);

    if (!teacherId) {
      return res.status(403).json({
        success: false,
        message: "Supervisor account not found.",
      });
    }

    const result = await pool.query(
      `
      SELECT
          tg.group_id,
          tg.group_name,
          tg.thesis_session_id,
          ac.session_name,
          proposal.thesis_title,

          CASE
              WHEN proposal.supervisor_teacher_id = $1
                  THEN 'Supervisor'
              WHEN proposal.co_supervisor_teacher_id = $1
                  THEN 'Co-Supervisor'
          END AS supervisor_role,

          COALESCE(
              JSON_AGG(
                  DISTINCT JSONB_BUILD_OBJECT(
                      'name', ua.full_name,
                      'registration_no', s.registration_no
                  )
              ) FILTER (
                  WHERE s.student_id IS NOT NULL
              ),
              '[]'::json
          ) AS students

      FROM thesis_groups tg

      JOIN academic_sessions ac
          ON ac.session_id = tg.thesis_session_id

      JOIN thesis_submissions proposal
          ON proposal.group_id = tg.group_id
          AND proposal.submission_type = 'proposal'
          AND proposal.academic_session_id = tg.thesis_session_id
          AND proposal.review_status = 'Approved'
          AND (
              proposal.supervisor_teacher_id = $1
              OR proposal.co_supervisor_teacher_id = $1
          )

      JOIN thesis_group_members tgm
          ON tgm.group_id = tg.group_id
          AND tgm.thesis_session_id = tg.thesis_session_id

      JOIN thesis_enrollments te
          ON te.enrollment_id = tgm.enrollment_id
          AND te.thesis_session_id = tgm.thesis_session_id

      JOIN students s
          ON s.student_id = te.student_id

      JOIN user_accounts ua
          ON ua.user_id = s.user_id

      GROUP BY
          tg.group_id,
          tg.group_name,
          tg.thesis_session_id,
          ac.session_name,
          proposal.thesis_title,
          proposal.supervisor_teacher_id,
          proposal.co_supervisor_teacher_id

      ORDER BY
          ac.session_name DESC,
          tg.group_name
      `,
      [teacherId]
    );

    return res.status(200).json({
      success: true,
      groups: result.rows,
    });

  } catch (error) {
    console.error("Get assigned groups error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to load assigned groups.",
      error: error.message,
    });
  }
};

// =========================================
// GET SUBMISSION POSTS
// GET /api/supervisor/posts
// =========================================


// =========================================
// GET SUBMISSION POSTS
// GET /api/supervisor/posts
// =========================================

const getSubmissionPosts = async (req, res) => {
  try {
    const userId = req.user.user_id;
    const supervisorTeacherId = await getSupervisorTeacherId(userId);

    if (!supervisorTeacherId) {
      return res.status(403).json({
        message: "Supervisor account not found.",
      });
    }

    const result = await pool.query(
      `
      SELECT
          p.post_id,
          p.title,
          p.instructions,
          p.deadline,
          p.status,
          p.created_at,
          p.updated_at,

          CASE
              WHEN COUNT(DISTINCT ac.session_name) = 0
                  THEN 'No Session'
              WHEN COUNT(DISTINCT ac.session_name) = 1
                  THEN MIN(ac.session_name)
              ELSE 'Multiple Sessions'
          END AS session,

          COUNT(DISTINCT tg.group_id)::INTEGER AS total_groups,

          COUNT(DISTINCT tg.group_id)
              FILTER (
                  WHERE gs.submitted_at IS NOT NULL
              )::INTEGER AS submitted_groups,

          COALESCE(
              JSON_AGG(
                  JSON_BUILD_OBJECT(
                      'group_id', tg.group_id,
                      'group_name', tg.group_name,
                      'session', ac.session_name,

                      'students', (
                          SELECT COALESCE(
                              JSON_AGG(
                                  JSON_BUILD_OBJECT(
                                      'name', ua.full_name,
                                      'registration_no', s.registration_no
                                  )
                                  ORDER BY ua.full_name
                              ),
                              '[]'::json
                          )

                          FROM thesis_group_members tgm

                          JOIN thesis_enrollments te
                              ON te.enrollment_id = tgm.enrollment_id
                              AND te.thesis_session_id = tgm.thesis_session_id

                          JOIN students s
                              ON s.student_id = te.student_id

                          JOIN user_accounts ua
                              ON ua.user_id = s.user_id

                          WHERE tgm.group_id = tg.group_id
                            AND tgm.thesis_session_id = tg.thesis_session_id
                      ),

                      'thesis_title', proposal.thesis_title,

                      -- Submission details
                      'submission_id', gs.submission_id,
                      'submitted_at', gs.submitted_at,
                      'document_link', gs.document_link,

                      -- Feedback details
                      'feedback_id', sf.feedback_id,
                      'feedback_text', sf.feedback_text,
                      'feedback_by', feedback_owner.full_name,
                      'feedback_created_at', sf.created_at,
                      'feedback_updated_at', sf.updated_at
                  )
                  ORDER BY tg.group_name
              ) FILTER (WHERE tg.group_id IS NOT NULL),
              '[]'::json
          ) AS submissions

      FROM supervisor_submission_posts p

      LEFT JOIN supervisor_post_groups spg
          ON spg.post_id = p.post_id

      LEFT JOIN thesis_groups tg
          ON tg.group_id = spg.group_id
          AND tg.thesis_session_id = spg.thesis_session_id

      LEFT JOIN academic_sessions ac
          ON ac.session_id = spg.thesis_session_id

      LEFT JOIN thesis_submissions proposal
          ON proposal.group_id = tg.group_id
          AND proposal.submission_type = 'proposal'
          AND proposal.academic_session_id = tg.thesis_session_id
          AND proposal.review_status = 'Approved'
          AND (
              proposal.supervisor_teacher_id = p.supervisor_teacher_id
              OR proposal.co_supervisor_teacher_id = p.supervisor_teacher_id
          )

      LEFT JOIN supervisor_group_submissions gs
          ON gs.post_id = spg.post_id
          AND gs.group_id = spg.group_id
          AND gs.thesis_session_id = spg.thesis_session_id

      -- Join feedback for each submitted draft
      LEFT JOIN supervisor_submission_feedback sf
          ON sf.submission_id = gs.submission_id

      LEFT JOIN teachers feedback_teacher
          ON feedback_teacher.teacher_id = sf.teacher_id

      LEFT JOIN user_accounts feedback_owner
          ON feedback_owner.user_id = feedback_teacher.user_id

      WHERE p.supervisor_teacher_id = $1

      GROUP BY p.post_id

      ORDER BY p.created_at DESC
      `,
      [supervisorTeacherId]
    );

    return res.status(200).json(result.rows);

  } catch (error) {
    console.error("Get submission posts error:", error);

    return res.status(500).json({
      message: "Failed to load submission posts.",
      error: error.message,
    });
  }
};


// =========================================
// CREATE SUBMISSION POST
// POST /api/supervisor/posts
// =========================================

const createSubmissionPost = async (req, res) => {
  const client = await pool.connect();

  try {
    const userId = req.user.user_id;

    const {
      title,
      instructions,
      deadline,
      session,
      groupIds,
    } = req.body;

    if (
      typeof title !== "string" ||
      !title.trim() ||
      title.trim().length > 200
    ) {
      return res.status(400).json({
        message: "Post title is required and must not exceed 200 characters.",
      });
    }

    if (!isValidDate(deadline)) {
      return res.status(400).json({
        message: "Please provide a valid deadline.",
      });
    }

    if (typeof session !== "string" || !session.trim()) {
      return res.status(400).json({
        message: "Please select an academic session.",
      });
    }

    if (
      instructions !== undefined &&
      instructions !== null &&
      typeof instructions !== "string"
    ) {
      return res.status(400).json({
        message: "Instructions must be text.",
      });
    }

    if (!Array.isArray(groupIds) || groupIds.length === 0) {
      return res.status(400).json({
        message: "Please select at least one group.",
      });
    }

    const selectedGroupIds = [
      ...new Set(
        groupIds.map(Number).filter(
          (id) => Number.isInteger(id) && id > 0
        )
      ),
    ];

    if (
      selectedGroupIds.length === 0 ||
      selectedGroupIds.length !== groupIds.length
    ) {
      return res.status(400).json({
        message: "Invalid group selection.",
      });
    }

    const supervisorTeacherId =
      await getSupervisorTeacherId(userId);

    if (!supervisorTeacherId) {
      return res.status(403).json({
        message: "Supervisor account not found.",
      });
    }

    await client.query("BEGIN");

    // Verify that every selected group belongs to this supervisor
    // in the selected academic session.

    const groupResult = await client.query(
      `
      SELECT
          tg.group_id,
          tg.thesis_session_id

      FROM thesis_groups tg

      JOIN academic_sessions ac
          ON ac.session_id = tg.thesis_session_id

      JOIN thesis_submissions ts
          ON ts.group_id = tg.group_id
          AND ts.submission_type = 'proposal'
          AND ts.academic_session_id = tg.thesis_session_id
          AND ts.review_status = 'Approved'
          AND (
              ts.supervisor_teacher_id = $1
              OR ts.co_supervisor_teacher_id = $1
          )

      WHERE tg.group_id = ANY($2::INTEGER[])
        AND ac.session_name = $3
      `,
      [
        supervisorTeacherId,
        selectedGroupIds,
        session.trim(),
      ]
    );

    if (groupResult.rows.length !== selectedGroupIds.length) {
      await client.query("ROLLBACK");

      return res.status(400).json({
        message: "Some selected groups are not assigned to you in this academic session.",
      });
    }

    // Create the submission post.

    const postResult = await client.query(
      `
      INSERT INTO supervisor_submission_posts (
          supervisor_teacher_id,
          title,
          instructions,
          deadline,
          status
      )
      VALUES ($1, $2, $3, $4, 'Open')
      RETURNING *
      `,
      [
        supervisorTeacherId,
        title.trim(),
        typeof instructions === "string"
          ? instructions.trim() || null
          : null,
        deadline,
      ]
    );

    const post = postResult.rows[0];

    // Assign the selected groups to the post.

    for (const group of groupResult.rows) {
      await client.query(
        `
        INSERT INTO supervisor_post_groups (
            post_id,
            group_id,
            thesis_session_id
        )
        VALUES ($1, $2, $3)
        `,
        [
          post.post_id,
          group.group_id,
          group.thesis_session_id,
        ]
      );
    }

    await client.query("COMMIT");

    return res.status(201).json({
      success: true,
      message: "Submission post created successfully.",
      post,
    });

  } catch (error) {
    await client.query("ROLLBACK");

    console.error("Create submission post error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to create submission post.",
      error: error.message,
    });

  } finally {
    client.release();
  }
};

// =========================================
// UPDATE SUBMISSION POST
// PUT /api/supervisor/posts/:postId
// =========================================

const updateSubmissionPost = async (req, res) => {
  try {
    const userId = req.user.user_id;
    const { postId } = req.params;

    const { title, instructions, deadline } = req.body;
    const numericPostId = Number(postId);

    if (!Number.isInteger(numericPostId) || numericPostId <= 0) {
      return res.status(400).json({
        message: "Invalid submission post ID.",
      });
    }

    if (
      typeof title !== "string" ||
      !title.trim() ||
      title.trim().length > 200
    ) {
      return res.status(400).json({
        message: "Post title is required and must not exceed 200 characters.",
      });
    }

    if (!isValidDate(deadline)) {
      return res.status(400).json({
        message: "Please provide a valid deadline.",
      });
    }

    if (
      instructions !== undefined &&
      instructions !== null &&
      typeof instructions !== "string"
    ) {
      return res.status(400).json({
        message: "Instructions must be text.",
      });
    }

    const supervisorTeacherId =
      await getSupervisorTeacherId(userId);

    if (!supervisorTeacherId) {
      return res.status(403).json({
        message: "Supervisor account not found.",
      });
    }

    const result = await pool.query(
      `
      UPDATE supervisor_submission_posts

      SET
          title = $1,
          instructions = $2,
          deadline = $3,
          updated_at = CURRENT_TIMESTAMP

      WHERE post_id = $4
        AND supervisor_teacher_id = $5

      RETURNING *
      `,
      [
        title.trim(),
        typeof instructions === "string"
          ? instructions.trim() || null
          : null,
        deadline,
        numericPostId,
        supervisorTeacherId,
      ]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        message: "Submission post not found.",
      });
    }

    return res.status(200).json({
      message: "Submission post updated successfully.",
      post: result.rows[0],
    });

  } catch (error) {
    console.error("Update submission post error:", error);

    return res.status(500).json({
      message: "Failed to update submission post.",
      error: error.message,
    });
  }
};

// =========================================
// DELETE SUBMISSION POST
// DELETE /api/supervisor/posts/:postId
// =========================================

const deleteSubmissionPost = async (req, res) => {
  try {
    const userId = req.user.user_id;
    const { postId } = req.params;

    const numericPostId = Number(postId);

    if (!Number.isInteger(numericPostId) || numericPostId <= 0) {
      return res.status(400).json({
        message: "Invalid submission post ID.",
      });
    }

    const supervisorTeacherId =
      await getSupervisorTeacherId(userId);

    if (!supervisorTeacherId) {
      return res.status(403).json({
        message: "Supervisor account not found.",
      });
    }

    const result = await pool.query(
      `
      DELETE FROM supervisor_submission_posts

      WHERE post_id = $1
        AND supervisor_teacher_id = $2

      RETURNING post_id
      `,
      [numericPostId, supervisorTeacherId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        message: "Submission post not found.",
      });
    }

    return res.status(200).json({
      message: "Submission post deleted successfully.",
      postId: result.rows[0].post_id,
    });

  } catch (error) {
    console.error("Delete submission post error:", error);

    return res.status(500).json({
      message: "Failed to delete submission post.",
      error: error.message,
    });
  }
};

// =========================================
// TOGGLE SUBMISSION POST STATUS
// PATCH /api/supervisor/posts/:postId/status
// =========================================

const toggleSubmissionPostStatus = async (req, res) => {
  try {
    const userId = req.user.user_id;
    const { postId } = req.params;
    const { status } = req.body;

    if (!["Open", "Closed"].includes(status)) {
      return res.status(400).json({
        message: "Invalid post status. Status must be Open or Closed.",
      });
    }

    const numericPostId = Number(postId);

    if (!Number.isInteger(numericPostId) || numericPostId <= 0) {
      return res.status(400).json({
        message: "Invalid submission post ID.",
      });
    }

    const supervisorTeacherId =
      await getSupervisorTeacherId(userId);

    if (!supervisorTeacherId) {
      return res.status(403).json({
        message: "Supervisor account not found.",
      });
    }

    const result = await pool.query(
      `
      UPDATE supervisor_submission_posts

      SET
          status = $1,
          updated_at = CURRENT_TIMESTAMP

      WHERE post_id = $2
        AND supervisor_teacher_id = $3

      RETURNING *
      `,
      [status, numericPostId, supervisorTeacherId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        message: "Submission post not found.",
      });
    }

    return res.status(200).json({
      message: `Submission post ${status.toLowerCase()} successfully.`,
      post: result.rows[0],
    });

  } catch (error) {
    console.error("Toggle submission post status error:", error);

    return res.status(500).json({
      message: "Failed to update submission post status.",
      error: error.message,
    });
  }
};

// =========================================
// EXPORT CONTROLLERS
// =========================================

module.exports = {
  getSupervisorSessions,
  getAssignedGroups,
  getSubmissionPosts,
  createSubmissionPost,
  updateSubmissionPost,
  deleteSubmissionPost,
  toggleSubmissionPostStatus,
};
