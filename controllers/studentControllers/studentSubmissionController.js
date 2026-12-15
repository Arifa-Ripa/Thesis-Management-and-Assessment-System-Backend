
const pool = require("../../db");

const MEMBER_LIMIT = 10;

// =========================================
// HELPERS
// =========================================

function cleanText(value) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeMembers(value, requireCgpa = false) {
  if (!Array.isArray(value)) return null;
  if (value.length < 1 || value.length > MEMBER_LIMIT) return null;

  const members = value.map((member) => {
    const rawCgpa = member?.cgpa;

    const hasCgpa =
      rawCgpa !== "" &&
      rawCgpa !== undefined &&
      rawCgpa !== null;

    return {
      name: cleanText(member?.name),

      registration: cleanText(
        member?.registration ?? member?.registrationNo
      ),

      ...(requireCgpa || hasCgpa
        ? { cgpa: hasCgpa ? Number(rawCgpa) : NaN }
        : {}),
    };
  });

  if (members.some((member) => !member.name || !member.registration)) {
    return null;
  }

  if (
    members.some(
      (member) =>
        member.name.length > 150 ||
        member.registration.length > 50
    )
  ) {
    return null;
  }

  if (
    members.some(
      (member) =>
        Object.hasOwn(member, "cgpa") &&
        (!Number.isFinite(member.cgpa) ||
          member.cgpa < 0 ||
          member.cgpa > 4)
    )
  ) {
    return null;
  }

  const registrations = members.map((member) =>
    member.registration.toLowerCase()
  );

  if (new Set(registrations).size !== registrations.length) {
    return null;
  }

  return members;
}

function validHttpUrl(value) {
  try {
    const url = new URL(value);

    return (
      url.protocol === "http:" ||
      url.protocol === "https:"
    );
  } catch {
    return false;
  }
}

function toApiSubmission(row) {
  return {
    id: row.submission_id,
    type: row.submission_type,
    groupId: row.group_id,
    academicSessionId: row.academic_session_id,
    thesisTitle: row.thesis_title,
    researchArea: row.research_area || "",
    preferredSupervisor: row.preferred_supervisor || "",
    cgpa: row.cgpa === null ? null : Number(row.cgpa),
    teamMembers: row.team_members || [],
    documentLink: row.document_link,
    reviewStatus: row.review_status,
    reviewFeedback: row.review_feedback || "",
    submittedAt: row.submitted_at,
    updatedAt: row.updated_at,
  };
}

function getAuthenticatedUserId(req) {
  return (
    req.user?.user_id ??
    req.user?.userId ??
    req.user?.id ??
    null
  );
}

// =========================================
// CHECK STUDENT ACCOUNT
// =========================================

async function ensureStudentAccount(userId) {
  const result = await pool.query(
    `
    SELECT
        user_id::text AS user_id,
        account_type
    FROM user_accounts
    WHERE user_id::text = $1
    LIMIT 1
    `,
    [String(userId)]
  );

  if (!result.rowCount) {
    const error = new Error(
      "The logged-in account was not found. Please log out and log in again."
    );

    error.status = 401;
    throw error;
  }

  const accountType = String(
    result.rows[0].account_type || ""
  ).toLowerCase();

  if (!accountType.includes("student")) {
    const error = new Error(
      "Only student accounts can submit thesis documents."
    );

    error.status = 403;
    throw error;
  }
}

// =========================================
// GET STUDENT SUBMISSIONS
// =========================================

async function getStudentSubmissions(req, res) {
  try {
    const userId = getAuthenticatedUserId(req);

    if (userId === null || userId === "") {
      return res.status(401).json({
        message: "User ID is missing from the login token.",
      });
    }

    await ensureStudentAccount(userId);

    const result = await pool.query(
      `
      WITH current_group AS (
          SELECT
              tgm.group_id
          FROM students s

          INNER JOIN thesis_enrollments te
              ON te.student_id = s.student_id

          INNER JOIN thesis_group_members tgm
              ON tgm.enrollment_id = te.enrollment_id
              AND tgm.thesis_session_id = te.thesis_session_id

          WHERE s.user_id::text = $1
            AND te.status = 'Enrolled'

          ORDER BY
              te.created_at DESC,
              te.enrollment_id DESC

          LIMIT 1
      )

      SELECT
          ts.submission_id,
          ts.group_id,
          ts.academic_session_id,
          ts.submission_type,
          ts.thesis_title,
          ts.research_area,
          ts.preferred_supervisor,
          ts.cgpa,
          ts.team_members,
          ts.document_link,
          ts.review_status,
          ts.review_feedback,
          ts.submitted_at,
          ts.updated_at

      FROM thesis_submissions ts

      WHERE
          ts.student_user_id::text = $1

          OR

          ts.group_id = (
              SELECT group_id
              FROM current_group
          )

      ORDER BY ts.submitted_at DESC
      `,
      [String(userId)]
    );

    return res.status(200).json({
      submissions: result.rows.map(toApiSubmission),
    });

  } catch (error) {
    console.error("Get student submissions failed:", error);

    return res.status(error.status || 500).json({
      message: error.message || "Could not load submissions.",
    });
  }
}

// =========================================
// GET AVAILABLE SUPERVISORS
// =========================================

const getAvailableSupervisors = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req);

    if (userId === null || userId === "") {
      return res.status(401).json({
        message: "Please log in again.",
      });
    }

    const result = await pool.query(
      `
      WITH student_session AS (
        SELECT
          s.academic_session_id
        FROM students s
        WHERE s.user_id::text = $1
      ),

      committee_teachers AS (

        SELECT
          tcm.teacher_id
        FROM thesis_committees tc

        INNER JOIN thesis_committee_members tcm
          ON tcm.committee_id = tc.committee_id

        WHERE tc.academic_session_id = (
          SELECT academic_session_id
          FROM student_session
        )

        UNION

        SELECT
          tc.chairman_teacher_id AS teacher_id
        FROM thesis_committees tc

        WHERE tc.academic_session_id = (
          SELECT academic_session_id
          FROM student_session
        )
        AND tc.chairman_teacher_id IS NOT NULL

        UNION

        SELECT
          tc.external_examiner_teacher_id AS teacher_id
        FROM thesis_committees tc

        WHERE tc.academic_session_id = (
          SELECT academic_session_id
          FROM student_session
        )
        AND tc.external_examiner_teacher_id IS NOT NULL
      )

      SELECT DISTINCT
        t.teacher_id,
        ua.full_name,
        t.designation

      FROM committee_teachers ct

      INNER JOIN teachers t
        ON t.teacher_id = ct.teacher_id

      INNER JOIN user_accounts ua
        ON ua.user_id = t.user_id

      WHERE ua.is_active = TRUE

      ORDER BY ua.full_name ASC
      `,
      [String(userId)]
    );

    return res.status(200).json({
      message: "Committee teachers retrieved successfully.",
      supervisors: result.rows,
    });

  } catch (error) {
    console.error("Get committee teachers error:", error);

    return res.status(500).json({
      message: "Failed to retrieve committee teachers.",
    });
  }
};

// =========================================
// SAVE STUDENT SUBMISSION
// =========================================

async function saveStudentSubmission(req, res) {
  const body = req.body || {};

  const type = cleanText(body.type).toLowerCase();

  const thesisTitle = cleanText(body.thesisTitle);
  const documentLink = cleanText(body.documentLink);
  const researchArea = cleanText(body.researchArea);
  const preferredSupervisor = cleanText(body.preferredSupervisor);

  const cgpaProvided =
    body.cgpa !== undefined &&
    body.cgpa !== null &&
    body.cgpa !== "";

  const cgpa = cgpaProvided ? Number(body.cgpa) : null;

  const members =
    type === "proposal"
      ? normalizeMembers(body.teamMembers, true)
      : null;

  if (!["proposal", "final"].includes(type)) {
    return res.status(400).json({
      message: "Submission type must be proposal or final.",
    });
  }

  if (!thesisTitle || thesisTitle.length > 300) {
    return res.status(400).json({
      message: "Thesis title is required and must be 300 characters or fewer.",
    });
  }

  if (
    !validHttpUrl(documentLink) ||
    documentLink.length > 3000
  ) {
    return res.status(400).json({
      message: "Please provide a valid HTTP or HTTPS document link.",
    });
  }

  // Proposal-specific validation.
  if (type === "proposal") {
    if (!members) {
      return res.status(400).json({
        message: "Please provide valid thesis team members.",
      });
    }

    if (!researchArea || researchArea.length > 200) {
      return res.status(400).json({
        message: "Research area is required.",
      });
    }

    if (
      !preferredSupervisor ||
      preferredSupervisor.length > 200
    ) {
      return res.status(400).json({
        message: "Preferred supervisor is required.",
      });
    }

    if (
      !Number.isFinite(cgpa) ||
      cgpa < 0 ||
      cgpa > 4
    ) {
      return res.status(400).json({
        message: "CGPA must be between 0.00 and 4.00.",
      });
    }
  }

  const userId = getAuthenticatedUserId(req);

  if (userId === null || userId === "") {
    return res.status(401).json({
      message: "Please log in again.",
    });
  }

  let client;
  let transactionStarted = false;

  try {
    await ensureStudentAccount(userId);

    client = await pool.connect();

    await client.query("BEGIN");
    transactionStarted = true;

    // =========================================
    // GET STUDENT INFORMATION
    // =========================================

    const studentResult = await client.query(
      `
      SELECT
          s.student_id,
          s.academic_session_id

      FROM students s

      WHERE s.user_id::text = $1

      LIMIT 1
      `,
      [String(userId)]
    );

    if (studentResult.rowCount === 0) {
      return await rollbackAndRespond(
        client,
        res,
        400,
        "Your student account does not have a valid academic session."
      );
    }

    const studentId = studentResult.rows[0].student_id;

    const academicSessionId = Number(
      studentResult.rows[0].academic_session_id
    );

    if (
      !Number.isInteger(academicSessionId) ||
      academicSessionId <= 0
    ) {
      return await rollbackAndRespond(
        client,
        res,
        400,
        "Your academic session is not properly configured."
      );
    }

    // =========================================
    // GET CURRENT THESIS GROUP
    // =========================================

    const groupResult = await client.query(
      `
      SELECT
          tg.group_id,
          tg.thesis_session_id

      FROM thesis_enrollments te

      INNER JOIN thesis_group_members tgm
          ON tgm.enrollment_id = te.enrollment_id
          AND tgm.thesis_session_id = te.thesis_session_id

      INNER JOIN thesis_groups tg
          ON tg.group_id = tgm.group_id
          AND tg.thesis_session_id = tgm.thesis_session_id

      WHERE te.student_id = $1
        AND te.status = 'Enrolled'

      ORDER BY
          te.created_at DESC,
          te.enrollment_id DESC

      LIMIT 1

      FOR UPDATE OF tg
      `,
      [studentId]
    );

    if (groupResult.rowCount === 0) {
      return await rollbackAndRespond(
        client,
        res,
        403,
        "You must create a thesis group or join an existing group before submitting your thesis document."
      );
    }

    const groupId = groupResult.rows[0].group_id;
    const thesisSessionId = groupResult.rows[0].thesis_session_id;

    // =========================================
    // CHECK SUPERVISOR ASSIGNMENT BEFORE FINAL
    // =========================================

    if (type === "final") {
      const proposalResult = await client.query(
        `
        SELECT
            review_status,
            supervisor_teacher_id,
            co_supervisor_teacher_id

        FROM thesis_submissions

        WHERE group_id = $1
          AND submission_type = 'proposal'

        LIMIT 1

        FOR UPDATE
        `,
        [groupId]
      );

      if (proposalResult.rowCount === 0) {
        return await rollbackAndRespond(
          client,
          res,
          403,
          "Your group must submit a thesis proposal before submitting the final thesis report."
        );
      }

      const proposal = proposalResult.rows[0];

      if (
        proposal.review_status !== "Approved" ||
        !proposal.supervisor_teacher_id ||
        !proposal.co_supervisor_teacher_id
      ) {
        return await rollbackAndRespond(
          client,
          res,
          403,
          "Your thesis proposal must be approved, and both a supervisor and co-supervisor must be assigned by the Chairman before submitting the final thesis report."
        );
      }
    }

    // =========================================
    // VERIFY GROUP MEMBERS
    // =========================================

    const groupMembersResult = await client.query(
      `
      SELECT
          ua.full_name AS name,
          s.registration_no AS registration

      FROM thesis_group_members tgm

      INNER JOIN thesis_enrollments te
          ON te.enrollment_id = tgm.enrollment_id
          AND te.thesis_session_id = tgm.thesis_session_id

      INNER JOIN students s
          ON s.student_id = te.student_id

      INNER JOIN user_accounts ua
          ON ua.user_id = s.user_id

      WHERE tgm.group_id = $1
        AND tgm.thesis_session_id = $2
        AND te.status = 'Enrolled'

      ORDER BY
          CASE
              WHEN tgm.member_role = 'Group Leader' THEN 0
              ELSE 1
          END,
          tgm.joined_at ASC
      `,
      [groupId, thesisSessionId]
    );

    if (
      groupMembersResult.rowCount === 0 ||
      groupMembersResult.rowCount > MEMBER_LIMIT
    ) {
      return await rollbackAndRespond(
        client,
        res,
        400,
        "Your thesis group does not have a valid number of active members."
      );
    }

    // Final submission members come from the database.
    const finalTeamMembers = groupMembersResult.rows.map(
      (member) => ({
        name: member.name,
        registration: member.registration,
      })
    );

    const submissionMembers =
      type === "proposal" ? members : finalTeamMembers;

    // =========================================
    // CHECK SUBMISSION PERIOD
    // =========================================

    const keyword =
      type === "proposal" ? "%proposal%" : "%final%";

    const periodResult = await client.query(
      `
      SELECT 1

      FROM submission_periods

      WHERE LOWER(type) LIKE $1
        AND status IS TRUE
        AND CURRENT_DATE BETWEEN
            start_date::date AND end_date::date

      ORDER BY start_date DESC

      LIMIT 1
      `,
      [keyword]
    );

    if (periodResult.rowCount === 0) {
      return await rollbackAndRespond(
        client,
        res,
        403,
        "This submission period is not currently open."
      );
    }

    // =========================================
    // CHECK EXISTING GROUP SUBMISSION
    // =========================================

    const existingResult = await client.query(
      `
      SELECT
          submission_id,
          submission_type,
          review_status

      FROM thesis_submissions

      WHERE group_id = $1
        AND submission_type = $2

      LIMIT 1

      FOR UPDATE
      `,
      [groupId, type]
    );

    let resubmissionId = null;

    if (existingResult.rowCount > 0) {
      const existingSubmission = existingResult.rows[0];

      // Only rejected proposals can be resubmitted.
      if (
        type === "proposal" &&
        existingSubmission.review_status === "Rejected"
      ) {
        resubmissionId = existingSubmission.submission_id;
      } else {
        return await rollbackAndRespond(
          client,
          res,
          409,
          type === "final"
            ? "Your group has already submitted its final thesis report."
            : "Your group has already submitted a thesis proposal. Resubmission is allowed only after rejection."
        );
      }
    }

    // =========================================
    // INSERT OR UPDATE SUBMISSION
    // =========================================

    let result;

    if (resubmissionId !== null) {
      // -----------------------------------------
      // RESUBMIT PREVIOUSLY REJECTED PROPOSAL
      // -----------------------------------------

      // IMPORTANT:
      // Preserve the original student_user_id.
      // This avoids conflicts with the unique constraint
      // on (student_user_id, submission_type).

      result = await client.query(
        `
        UPDATE thesis_submissions

        SET
            academic_session_id = $2,
            thesis_title = $3,
            research_area = $4,
            preferred_supervisor = $5,
            cgpa = $6,
            team_members = $7::jsonb,
            document_link = $8,

            review_status = 'Pending Committee Review',

            supervisor_teacher_id = NULL,
            co_supervisor_teacher_id = NULL,

            review_feedback = NULL,
            decided_at = NULL,

            submitted_at = NOW(),
            updated_at = NOW()

        WHERE submission_id = $1
          AND group_id = $9
          AND submission_type = 'proposal'

        RETURNING
            submission_id,
            group_id,
            academic_session_id,
            submission_type,
            thesis_title,
            research_area,
            preferred_supervisor,
            cgpa,
            team_members,
            document_link,
            review_status,
            review_feedback,
            submitted_at,
            updated_at
        `,
        [
          resubmissionId,
          academicSessionId,
          thesisTitle,
          researchArea,
          preferredSupervisor,
          cgpa,
          JSON.stringify(submissionMembers),
          documentLink,
          groupId,
        ]
      );

      if (result.rowCount === 0) {
        return await rollbackAndRespond(
          client,
          res,
          409,
          "The rejected proposal could not be found for resubmission. Please refresh and try again."
        );
      }

    } else {
      // -----------------------------------------
      // FIRST-TIME SUBMISSION
      // -----------------------------------------

      result = await client.query(
        `
        INSERT INTO thesis_submissions (
            student_user_id,
            academic_session_id,
            group_id,
            submission_type,
            thesis_title,
            research_area,
            preferred_supervisor,
            cgpa,
            team_members,
            document_link,
            review_status,
            submitted_at,
            updated_at
        )

        VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10,
            'Pending Committee Review',
            NOW(),
            NOW()
        )

        RETURNING
            submission_id,
            group_id,
            academic_session_id,
            submission_type,
            thesis_title,
            research_area,
            preferred_supervisor,
            cgpa,
            team_members,
            document_link,
            review_status,
            review_feedback,
            submitted_at,
            updated_at
        `,
        [
          userId,
          academicSessionId,
          groupId,
          type,
          thesisTitle,
          type === "proposal" ? researchArea : null,
          type === "proposal" ? preferredSupervisor : null,
          type === "proposal" ? cgpa : null,
          JSON.stringify(submissionMembers),
          documentLink,
        ]
      );
    }

    // =========================================
    // COMMIT
    // =========================================

    await client.query("COMMIT");
    transactionStarted = false;

    return res.status(201).json({
      message:
        type === "proposal"
          ? resubmissionId !== null
            ? "Thesis proposal resubmitted successfully."
            : "Thesis proposal submitted successfully."
          : "Final thesis report submitted successfully for your entire group.",

      submission: toApiSubmission(result.rows[0]),
    });

  } catch (error) {
    if (transactionStarted && client) {
      await client.query("ROLLBACK");
      transactionStarted = false;
    }

    console.error("Save student submission failed:", error);

    // Final report duplicate protection.
    if (
      error.code === "23505" &&
      error.constraint === "uq_one_final_per_group"
    ) {
      return res.status(409).json({
        message:
          "Your group has already submitted its final thesis report. Other group members cannot submit another report.",
      });
    }

    // Proposal duplicate protection.
    if (
      error.code === "23505" &&
      error.constraint === "uq_one_proposal_per_group"
    ) {
      return res.status(409).json({
        message:
          "Your group has already submitted a thesis proposal.",
      });
    }

    if (error.code === "23505") {
      return res.status(409).json({
        message:
          "A submission already exists for this student or group.",
      });
    }

    return res.status(error.status || 500).json({
      message:
        error.message || "Could not save the thesis submission.",
    });

  } finally {
    if (client) {
      client.release();
    }
  }
}

// =========================================
// ROLLBACK HELPER
// =========================================

async function rollbackAndRespond(
  client,
  res,
  status,
  message
) {
  await client.query("ROLLBACK");

  return res.status(status).json({
    message,
  });
}

// =========================================
// EXPORT
// =========================================

module.exports = {
  getStudentSubmissions,
  saveStudentSubmission,
  getAvailableSupervisors,
};
