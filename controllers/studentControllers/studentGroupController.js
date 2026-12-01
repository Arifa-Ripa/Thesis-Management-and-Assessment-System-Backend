
const pool = require("../../db");

const MEMBER_LIMIT = 10;

// HELPERS

function getAuthenticatedUserId(req) {
  return (
    req.user?.user_id ??
    req.user?.userId ??
    req.user?.id ??
    null
  );
}

function cleanText(value) {
  return typeof value === "string" ? value.trim() : "";
}

function parseId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function parseIdArray(value) {
  if (!Array.isArray(value)) return null;

  const ids = value.map(parseId);

  if (ids.some((id) => id === null)) return null;
  if (new Set(ids).size !== ids.length) return null;

  return ids;
}

function sendError(res, error, message) {
  console.error(message, error);

  return res.status(error.status || 500).json({
    message: error.message || message,
  });
}

function createHttpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}



// GET CURRENT STUDENT'S THESIS ENROLLMENT

async function getCurrentEnrollment(client, userId) {
  const result = await client.query(
    `
    SELECT
        te.enrollment_id,
        te.student_id,
        te.thesis_session_id,
        te.enrollment_type,
        te.status,
        te.created_at AS enrollment_created_at,

        s.registration_no,

        ua.user_id,
        ua.full_name,
        ua.email,

        ac.session_name

    FROM thesis_enrollments te

    INNER JOIN students s
        ON s.student_id = te.student_id

    INNER JOIN user_accounts ua
        ON ua.user_id = s.user_id

    INNER JOIN academic_sessions ac
        ON ac.session_id = te.thesis_session_id

    WHERE ua.user_id::text = $1
      AND te.status = 'Enrolled'

    ORDER BY te.created_at DESC, te.enrollment_id DESC

    LIMIT 1
    `,
    [String(userId)]
  );

  return result.rows[0] || null;
}


// GET PREVIOUS GROUP HISTORY
// FOR DROP STUDENTS


async function getPreviousGroupHistory(
  client,
  studentId,
  currentEnrollmentId
) {
  const result = await client.query(
    `
    SELECT
        -- PREVIOUS GROUP
        tg.group_id,
        tg.group_name,
        tg.thesis_session_id,
        tg.created_at AS group_created_at,

        -- THESIS SESSION
        ac.session_name,

        -- STUDENT'S PREVIOUS ENROLLMENT
        previous_te.enrollment_id AS previous_enrollment_id,
        previous_te.enrollment_type AS previous_enrollment_type,
        previous_te.status AS previous_enrollment_status,

        -- STUDENT'S ROLE IN THAT GROUP
        previous_member.member_role,
        previous_member.joined_at,

        -- GROUP LEADER
        leader_ua.full_name AS group_leader_name,
        leader_s.registration_no AS group_leader_registration,

        -- PROPOSAL
        ts.submission_id,
        ts.thesis_title,
        ts.research_area,
        ts.document_link AS thesis_proposal_link,
        ts.review_status,
        ts.submitted_at AS proposal_submitted_at,

        -- ASSIGNED SUPERVISOR
        ts.supervisor_teacher_id,
        supervisor_ua.full_name AS supervisor_name,
        supervisor_t.designation AS supervisor_designation,

        -- ASSIGNED CO-SUPERVISOR
        ts.co_supervisor_teacher_id,
        cosupervisor_ua.full_name AS co_supervisor_name,
        cosupervisor_t.designation AS co_supervisor_designation,

        -- ALL GROUP MEMBERS
        COALESCE(
            (
                SELECT json_agg(
                    json_build_object(
                        'enrollment_id', member_te.enrollment_id,
                        'member_role', member.member_role,
                        'full_name', member_ua.full_name,
                        'registration_no', member_s.registration_no,
                        'joined_at', member.joined_at
                    )
                    ORDER BY
                        CASE
                            WHEN member.member_role = 'Group Leader'
                            THEN 0
                            ELSE 1
                        END,
                        member.joined_at ASC
                )

                FROM thesis_group_members member

                INNER JOIN thesis_enrollments member_te
                    ON member_te.enrollment_id = member.enrollment_id
                    AND member_te.thesis_session_id = member.thesis_session_id

                INNER JOIN students member_s
                    ON member_s.student_id = member_te.student_id

                INNER JOIN user_accounts member_ua
                    ON member_ua.user_id = member_s.user_id

                WHERE member.group_id = tg.group_id
                  AND member.thesis_session_id = tg.thesis_session_id
            ),
            '[]'::json
        ) AS members

    FROM thesis_group_members previous_member

    INNER JOIN thesis_enrollments previous_te
        ON previous_te.enrollment_id = previous_member.enrollment_id
        AND previous_te.thesis_session_id = previous_member.thesis_session_id

    INNER JOIN thesis_groups tg
        ON tg.group_id = previous_member.group_id
        AND tg.thesis_session_id = previous_member.thesis_session_id

    INNER JOIN academic_sessions ac
        ON ac.session_id = tg.thesis_session_id

    -- GROUP LEADER
    INNER JOIN thesis_enrollments leader_te
        ON leader_te.enrollment_id = tg.leader_enrollment_id
        AND leader_te.thesis_session_id = tg.thesis_session_id

    INNER JOIN students leader_s
        ON leader_s.student_id = leader_te.student_id

    INNER JOIN user_accounts leader_ua
        ON leader_ua.user_id = leader_s.user_id

    -- GROUP LEADER'S PROPOSAL
    LEFT JOIN thesis_submissions ts
        ON ts.student_user_id = leader_s.user_id::text
        AND ts.academic_session_id = tg.thesis_session_id
        AND ts.submission_type = 'proposal'

    -- ASSIGNED SUPERVISOR
    LEFT JOIN teachers supervisor_t
        ON supervisor_t.teacher_id = ts.supervisor_teacher_id

    LEFT JOIN user_accounts supervisor_ua
        ON supervisor_ua.user_id = supervisor_t.user_id

    -- ASSIGNED CO-SUPERVISOR
    LEFT JOIN teachers cosupervisor_t
        ON cosupervisor_t.teacher_id = ts.co_supervisor_teacher_id

    LEFT JOIN user_accounts cosupervisor_ua
        ON cosupervisor_ua.user_id = cosupervisor_t.user_id

    WHERE previous_te.student_id = $1
      AND previous_te.enrollment_id <> $2

      -- Only enrollments created before the current enrollment
      AND (previous_te.created_at, previous_te.enrollment_id) < (
          SELECT current_te.created_at, current_te.enrollment_id
          FROM thesis_enrollments current_te
          WHERE current_te.enrollment_id = $2
      )

    ORDER BY
        previous_te.created_at DESC,
        previous_te.enrollment_id DESC,
        tg.created_at DESC
    `,
    [studentId, currentEnrollmentId]
  );

  return result.rows;
}



// GET MY GROUP
// GET /api/student-groups/me


async function getMyGroup(req, res) {
  try {
    const userId = getAuthenticatedUserId(req);

    if (userId === null || userId === undefined || userId === "") {
      return res.status(401).json({
        message: "Please log in again.",
      });
    }

    // Get the student's current thesis enrollment.
    const enrollment = await getCurrentEnrollment(pool, userId);


    // PREVIOUS GROUP HISTORY

    let previousGroupHistory = [];

    if (enrollment?.enrollment_type === "Drop") {
      previousGroupHistory = await getPreviousGroupHistory(
        pool,
        enrollment.student_id,
        enrollment.enrollment_id
      );
    }

    // No current enrollment.
    if (!enrollment) {
      return res.status(200).json({
        enrollment: null,
        group: null,
        members: [],
        sentInvitations: [],
        proposal: null,
        previousGroupHistory: [],
      });
    }

   
    // GET CURRENT GROUP AND THESIS DETAILS


    const groupResult = await pool.query(
      `
      SELECT
          -- GROUP
          tg.group_id,
          tg.group_name,
          tg.thesis_session_id,
          tg.leader_enrollment_id,
          tg.created_at,
          tg.updated_at,

          -- THESIS SESSION
          ac.session_name,

          -- LEADER
          leader_ua.full_name AS group_leader_name,
          leader_s.registration_no AS group_leader_registration,

          -- PROPOSAL
          ts.submission_id,
          ts.thesis_title,
          ts.research_area,
          ts.document_link AS thesis_proposal_link,
          ts.review_status,
          ts.submitted_at AS proposal_submitted_at,

          -- ASSIGNED SUPERVISOR
          ts.supervisor_teacher_id,
          supervisor_ua.full_name AS supervisor_name,
          supervisor_t.designation AS supervisor_designation,

          -- ASSIGNED CO-SUPERVISOR
          ts.co_supervisor_teacher_id,
          cosupervisor_ua.full_name AS co_supervisor_name,
          cosupervisor_t.designation AS co_supervisor_designation

      FROM thesis_group_members current_member

      INNER JOIN thesis_groups tg
          ON tg.group_id = current_member.group_id
          AND tg.thesis_session_id = current_member.thesis_session_id

      INNER JOIN academic_sessions ac
          ON ac.session_id = tg.thesis_session_id

      -- GROUP LEADER'S ENROLLMENT
      INNER JOIN thesis_enrollments leader_te
          ON leader_te.enrollment_id = tg.leader_enrollment_id
          AND leader_te.thesis_session_id = tg.thesis_session_id

      INNER JOIN students leader_s
          ON leader_s.student_id = leader_te.student_id

      INNER JOIN user_accounts leader_ua
          ON leader_ua.user_id = leader_s.user_id

      -- GROUP LEADER'S PROPOSAL
      LEFT JOIN thesis_submissions ts
          ON ts.student_user_id = leader_s.user_id::text
          AND ts.academic_session_id = tg.thesis_session_id
          AND ts.submission_type = 'proposal'

      -- ASSIGNED SUPERVISOR
      LEFT JOIN teachers supervisor_t
          ON supervisor_t.teacher_id = ts.supervisor_teacher_id

      LEFT JOIN user_accounts supervisor_ua
          ON supervisor_ua.user_id = supervisor_t.user_id

      -- ASSIGNED CO-SUPERVISOR
      LEFT JOIN teachers cosupervisor_t
          ON cosupervisor_t.teacher_id = ts.co_supervisor_teacher_id

      LEFT JOIN user_accounts cosupervisor_ua
          ON cosupervisor_ua.user_id = cosupervisor_t.user_id

      WHERE current_member.enrollment_id = $1

      LIMIT 1
      `,
      [enrollment.enrollment_id]
    );

    // Student has no group in the current thesis session.
    if (groupResult.rowCount === 0) {
      return res.status(200).json({
        enrollment,
        group: null,
        members: [],
        sentInvitations: [],
        proposal: null,
        previousGroupHistory,
      });
    }

    const row = groupResult.rows[0];


    // FORMAT CURRENT GROUP


    const group = {
      group_id: row.group_id,
      group_name: row.group_name,
      thesis_session_id: row.thesis_session_id,
      session_name: row.session_name,
      leader_enrollment_id: row.leader_enrollment_id,
      group_leader_name: row.group_leader_name,
      group_leader_registration: row.group_leader_registration,
      created_at: row.created_at,
      updated_at: row.updated_at,

      is_group_leader:
        Number(row.leader_enrollment_id) ===
        Number(enrollment.enrollment_id),
    };

    // FORMAT CURRENT PROPOSAL

    const proposal = row.submission_id
      ? {
          id: row.submission_id,
          type: "proposal",
          academicSessionId: row.thesis_session_id,

          thesisTitle: row.thesis_title,
          researchArea: row.research_area || "",
          documentLink: row.thesis_proposal_link,

          reviewStatus: row.review_status,
          submittedAt: row.proposal_submitted_at,

          supervisorTeacherId: row.supervisor_teacher_id,
          supervisorName: row.supervisor_name || null,
          supervisorDesignation:
            row.supervisor_designation || null,

          coSupervisorTeacherId: row.co_supervisor_teacher_id,
          coSupervisorName: row.co_supervisor_name || null,
          coSupervisorDesignation:
            row.co_supervisor_designation || null,
        }
      : null;

  
    // GET CURRENT GROUP MEMBERS

    const membersResult = await pool.query(
      `
      SELECT
          tgm.member_id,
          tgm.enrollment_id,
          tgm.member_role,
          tgm.joined_at,

          te.thesis_session_id,

          s.registration_no,

          ua.full_name,
          ua.email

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

      ORDER BY
          CASE
              WHEN tgm.member_role = 'Group Leader' THEN 0
              ELSE 1
          END,
          tgm.joined_at ASC
      `,
      [group.group_id, group.thesis_session_id]
    );

 
    // GET SENT INVITATIONS

    const invitationsResult = await pool.query(
      `
      SELECT
          i.invitation_id,
          i.invitee_enrollment_id,
          i.invitation_status,
          i.created_at,

          ua.full_name AS invitee_name,
          s.registration_no

      FROM thesis_group_invitations i

      INNER JOIN thesis_enrollments te
          ON te.enrollment_id = i.invitee_enrollment_id
          AND te.thesis_session_id = i.thesis_session_id

      INNER JOIN students s
          ON s.student_id = te.student_id

      INNER JOIN user_accounts ua
          ON ua.user_id = s.user_id

      WHERE i.group_id = $1
        AND i.sender_enrollment_id = $2

      ORDER BY i.created_at DESC
      `,
      [group.group_id, enrollment.enrollment_id]
    );

    return res.status(200).json({
      enrollment,
      group,
      members: membersResult.rows,
      sentInvitations: invitationsResult.rows,
      proposal,
      previousGroupHistory,
    });

  } catch (error) {
    return sendError(
      res,
      error,
      "Could not load your group information."
    );
  }
}



// SEARCH AVAILABLE STUDENTS
// GET /api/student-groups/students?search=

async function searchStudents(req, res) {
  try {
    const userId = getAuthenticatedUserId(req);

    if (userId === null || userId === undefined || userId === "") {
      return res.status(401).json({
        message: "Please log in again.",
      });
    }

    const search = cleanText(req.query.search);

    if (search.length < 2) {
      return res.status(200).json([]);
    }

    const enrollment = await getCurrentEnrollment(pool, userId);

    if (!enrollment) {
      return res.status(200).json([]);
    }

    const result = await pool.query(
      `
      SELECT
          te.enrollment_id,
          ua.full_name,
          ua.email,
          s.registration_no

      FROM thesis_enrollments te

      INNER JOIN students s
          ON s.student_id = te.student_id

      INNER JOIN user_accounts ua
          ON ua.user_id = s.user_id

      WHERE te.thesis_session_id = $1
        AND te.status = 'Enrolled'
        AND ua.is_active = TRUE
        AND te.enrollment_id <> $2

        AND (
            ua.full_name ILIKE $3
            OR s.registration_no ILIKE $3
        )

        AND NOT EXISTS (
            SELECT 1
            FROM thesis_group_members tgm
            WHERE tgm.enrollment_id = te.enrollment_id
        )

      ORDER BY ua.full_name
      LIMIT 20
      `,
      [
        enrollment.thesis_session_id,
        enrollment.enrollment_id,
        `%${search}%`,
      ]
    );

    return res.status(200).json(result.rows);

  } catch (error) {
    return sendError(res, error, "Could not search students.");
  }
}



// CREATE GROUP
// POST /api/student-groups

async function createGroup(req, res) {
  const groupName = cleanText(req.body?.groupName);

  const memberEnrollmentIds = parseIdArray(
    req.body?.memberEnrollmentIds ?? []
  );

  if (!groupName || groupName.length > 100) {
    return res.status(400).json({
      message: "Group name is required and must be within 100 characters.",
    });
  }

  if (!memberEnrollmentIds) {
    return res.status(400).json({
      message: "Invalid member selection.",
    });
  }

  if (memberEnrollmentIds.length + 1 > MEMBER_LIMIT) {
    return res.status(400).json({
      message: `A group can contain at most ${MEMBER_LIMIT} students.`,
    });
  }

  const userId = getAuthenticatedUserId(req);

  if (userId === null || userId === undefined || userId === "") {
    return res.status(401).json({
      message: "Please log in again.",
    });
  }

  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    const enrollment = await getCurrentEnrollment(client, userId);

    if (!enrollment) {
      throw createHttpError(
        "You are not currently enrolled in a thesis session."
      );
    }

    const existingGroup = await client.query(
      `
      SELECT 1
      FROM thesis_group_members
      WHERE enrollment_id = $1
      `,
      [enrollment.enrollment_id]
    );

    if (existingGroup.rowCount > 0) {
      throw createHttpError(
        "You already belong to a thesis group.",
        409
      );
    }

    if (memberEnrollmentIds.length > 0) {
      const selectedMembers = await client.query(
        `
        SELECT te.enrollment_id

        FROM thesis_enrollments te

        INNER JOIN students s
            ON s.student_id = te.student_id

        INNER JOIN user_accounts ua
            ON ua.user_id = s.user_id

        WHERE te.enrollment_id = ANY($1::integer[])
          AND te.thesis_session_id = $2
          AND te.status = 'Enrolled'
          AND ua.is_active = TRUE

          AND NOT EXISTS (
              SELECT 1
              FROM thesis_group_members tgm
              WHERE tgm.enrollment_id = te.enrollment_id
          )
        `,
        [
          memberEnrollmentIds,
          enrollment.thesis_session_id,
        ]
      );

      if (selectedMembers.rowCount !== memberEnrollmentIds.length) {
        throw createHttpError(
          "One or more selected students are unavailable, already in a group, or not enrolled in your thesis session."
        );
      }
    }

    const groupResult = await client.query(
      `
      INSERT INTO thesis_groups (
          group_name,
          thesis_session_id,
          leader_enrollment_id
      )
      VALUES ($1, $2, $3)
      RETURNING *
      `,
      [
        groupName,
        enrollment.thesis_session_id,
        enrollment.enrollment_id,
      ]
    );

    const group = groupResult.rows[0];

    await client.query(
      `
      INSERT INTO thesis_group_members (
          group_id,
          enrollment_id,
          thesis_session_id,
          member_role
      )
      VALUES ($1, $2, $3, 'Group Leader')
      `,
      [
        group.group_id,
        enrollment.enrollment_id,
        enrollment.thesis_session_id,
      ]
    );

    for (const memberEnrollmentId of memberEnrollmentIds) {
      await client.query(
        `
        INSERT INTO thesis_group_members (
            group_id,
            enrollment_id,
            thesis_session_id,
            member_role
        )
        VALUES ($1, $2, $3, 'Member')
        `,
        [
          group.group_id,
          memberEnrollmentId,
          enrollment.thesis_session_id,
        ]
      );
    }

    await client.query("COMMIT");
    transactionStarted = false;

    return res.status(201).json({
      message: "Group created successfully.",
      group,
    });

  } catch (error) {
    if (transactionStarted) {
      await client.query("ROLLBACK");
    }

    if (error.code === "23505") {
      return res.status(409).json({
        message:
          "A group with this name already exists in this thesis session, or one of the students already belongs to a group.",
      });
    }

    return sendError(res, error, "Could not create group.");

  } finally {
    client.release();
  }
}



// SEND GROUP INVITATIONS
// POST /api/student-groups/:groupId/invitations

async function sendInvitations(req, res) {
  const groupId = parseId(req.params.groupId);

  const inviteeEnrollmentIds = parseIdArray(
    req.body?.inviteeEnrollmentIds
  );

  if (!groupId) {
    return res.status(400).json({
      message: "Invalid group ID.",
    });
  }

  if (!inviteeEnrollmentIds || inviteeEnrollmentIds.length === 0) {
    return res.status(400).json({
      message: "Select at least one student to invite.",
    });
  }

  const userId = getAuthenticatedUserId(req);

  if (userId === null || userId === undefined || userId === "") {
    return res.status(401).json({
      message: "Please log in again.",
    });
  }

  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    const enrollment = await getCurrentEnrollment(client, userId);

    if (!enrollment) {
      throw createHttpError(
        "You are not currently enrolled in a thesis session."
      );
    }

    const groupResult = await client.query(
      `
      SELECT *
      FROM thesis_groups
      WHERE group_id = $1
      FOR UPDATE
      `,
      [groupId]
    );

    if (groupResult.rowCount === 0) {
      throw createHttpError("Group not found.", 404);
    }

    const group = groupResult.rows[0];

    if (
      Number(group.leader_enrollment_id) !==
      Number(enrollment.enrollment_id)
    ) {
      throw createHttpError(
        "Only the group leader can send invitations.",
        403
      );
    }

    if (
      Number(group.thesis_session_id) !==
      Number(enrollment.thesis_session_id)
    ) {
      throw createHttpError(
        "This group does not belong to your current thesis session.",
        403
      );
    }

    const inviteesResult = await client.query(
      `
      SELECT te.enrollment_id

      FROM thesis_enrollments te

      INNER JOIN students s
          ON s.student_id = te.student_id

      INNER JOIN user_accounts ua
          ON ua.user_id = s.user_id

      WHERE te.enrollment_id = ANY($1::integer[])
        AND te.thesis_session_id = $2
        AND te.status = 'Enrolled'
        AND ua.is_active = TRUE
        AND te.enrollment_id <> $3

        AND NOT EXISTS (
            SELECT 1
            FROM thesis_group_members tgm
            WHERE tgm.enrollment_id = te.enrollment_id
        )
      `,
      [
        inviteeEnrollmentIds,
        group.thesis_session_id,
        enrollment.enrollment_id,
      ]
    );

    if (inviteesResult.rowCount !== inviteeEnrollmentIds.length) {
      throw createHttpError(
        "One or more selected students are unavailable or already belong to a group."
      );
    }

    const countResult = await client.query(
      `
      SELECT
          (
              SELECT COUNT(*)
              FROM thesis_group_members
              WHERE group_id = $1
          ) AS member_count,

          (
              SELECT COUNT(*)
              FROM thesis_group_invitations
              WHERE group_id = $1
                AND invitation_status = 'Pending'
          ) AS pending_count
      `,
      [groupId]
    );

    const memberCount = Number(countResult.rows[0].member_count);
    const pendingCount = Number(countResult.rows[0].pending_count);

    if (
      memberCount + pendingCount + inviteeEnrollmentIds.length >
      MEMBER_LIMIT
    ) {
      throw createHttpError(
        `The group can contain at most ${MEMBER_LIMIT} students, including pending invitations.`
      );
    }

    const invitations = [];

    for (const inviteeEnrollmentId of inviteeEnrollmentIds) {
      const result = await client.query(
        `
        INSERT INTO thesis_group_invitations (
            group_id,
            thesis_session_id,
            sender_enrollment_id,
            invitee_enrollment_id,
            invitation_status
        )
        VALUES ($1, $2, $3, $4, 'Pending')

        ON CONFLICT DO NOTHING

        RETURNING *
        `,
        [
          groupId,
          group.thesis_session_id,
          enrollment.enrollment_id,
          inviteeEnrollmentId,
        ]
      );

      if (result.rowCount > 0) {
        invitations.push(result.rows[0]);
      }
    }

    await client.query("COMMIT");
    transactionStarted = false;

    return res.status(201).json({
      message:
        invitations.length > 0
          ? "Invitations sent successfully."
          : "These students already have pending invitations.",
      invitations,
    });

  } catch (error) {
    if (transactionStarted) {
      await client.query("ROLLBACK");
    }

    return sendError(res, error, "Could not send invitations.");

  } finally {
    client.release();
  }
}



// GET RECEIVED INVITATIONS
// GET /api/student-groups/invitations

async function getMyInvitations(req, res) {
  try {
    const userId = getAuthenticatedUserId(req);

    if (userId === null || userId === undefined || userId === "") {
      return res.status(401).json({
        message: "Please log in again.",
      });
    }

    const enrollment = await getCurrentEnrollment(pool, userId);

    if (!enrollment) {
      return res.status(200).json([]);
    }

    const result = await pool.query(
      `
      SELECT
          i.invitation_id,
          i.group_id,
          i.invitation_status,
          i.created_at,

          tg.group_name,
          tg.thesis_session_id,

          ac.session_name AS thesis_session,

          sender_ua.full_name AS sender_name,
          sender_s.registration_no AS sender_registration,

          (
              SELECT COUNT(*)
              FROM thesis_group_members tgm
              WHERE tgm.group_id = tg.group_id
          ) AS group_member_count

      FROM thesis_group_invitations i

      INNER JOIN thesis_groups tg
          ON tg.group_id = i.group_id

      INNER JOIN academic_sessions ac
          ON ac.session_id = tg.thesis_session_id

      INNER JOIN thesis_enrollments sender_te
          ON sender_te.enrollment_id = i.sender_enrollment_id

      INNER JOIN students sender_s
          ON sender_s.student_id = sender_te.student_id

      INNER JOIN user_accounts sender_ua
          ON sender_ua.user_id = sender_s.user_id

      WHERE i.invitee_enrollment_id = $1
        AND i.invitation_status = 'Pending'

      ORDER BY i.created_at DESC
      `,
      [enrollment.enrollment_id]
    );

    return res.status(200).json(result.rows);

  } catch (error) {
    return sendError(res, error, "Could not load your invitations.");
  }
}



// ACCEPT OR REJECT INVITATION
// PATCH /api/student-groups/invitations/:invitationId

async function respondToInvitation(req, res) {
  const invitationId = parseId(req.params.invitationId);
  const action = cleanText(req.body?.action).toLowerCase();

  if (!invitationId) {
    return res.status(400).json({
      message: "Invalid invitation ID.",
    });
  }

  if (!["accept", "reject"].includes(action)) {
    return res.status(400).json({
      message: "Action must be accept or reject.",
    });
  }

  const userId = getAuthenticatedUserId(req);

  if (userId === null || userId === undefined || userId === "") {
    return res.status(401).json({
      message: "Please log in again.",
    });
  }

  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    const enrollment = await getCurrentEnrollment(client, userId);

    if (!enrollment) {
      throw createHttpError(
        "You are not currently enrolled in a thesis session."
      );
    }

    const invitationResult = await client.query(
      `
      SELECT
          i.*,
          tg.group_name,
          tg.thesis_session_id

      FROM thesis_group_invitations i

      INNER JOIN thesis_groups tg
          ON tg.group_id = i.group_id

      WHERE i.invitation_id = $1
        AND i.invitee_enrollment_id = $2
        AND i.invitation_status = 'Pending'

      FOR UPDATE OF i, tg
      `,
      [invitationId, enrollment.enrollment_id]
    );

    if (invitationResult.rowCount === 0) {
      throw createHttpError(
        "Invitation not found or it has already been handled.",
        404
      );
    }

    const invitation = invitationResult.rows[0];

    if (
      Number(invitation.thesis_session_id) !==
      Number(enrollment.thesis_session_id)
    ) {
      throw createHttpError(
        "This invitation does not belong to your current thesis session."
      );
    }

    if (action === "accept") {
      const existingGroup = await client.query(
        `
        SELECT 1
        FROM thesis_group_members
        WHERE enrollment_id = $1
        `,
        [enrollment.enrollment_id]
      );

      if (existingGroup.rowCount > 0) {
        throw createHttpError(
          "You already belong to a thesis group.",
          409
        );
      }

      const countResult = await client.query(
        `
        SELECT COUNT(*) AS member_count
        FROM thesis_group_members
        WHERE group_id = $1
        `,
        [invitation.group_id]
      );

      if (Number(countResult.rows[0].member_count) >= MEMBER_LIMIT) {
        throw createHttpError(
          "This group has already reached its maximum member limit."
        );
      }

      await client.query(
        `
        INSERT INTO thesis_group_members (
            group_id,
            enrollment_id,
            thesis_session_id,
            member_role
        )
        VALUES ($1, $2, $3, 'Member')
        `,
        [
          invitation.group_id,
          enrollment.enrollment_id,
          invitation.thesis_session_id,
        ]
      );

      await client.query(
        `
        UPDATE thesis_group_invitations
        SET
            invitation_status = 'Accepted',
            updated_at = NOW()
        WHERE invitation_id = $1
        `,
        [invitationId]
      );

    } else {
      await client.query(
        `
        UPDATE thesis_group_invitations
        SET
            invitation_status = 'Rejected',
            updated_at = NOW()
        WHERE invitation_id = $1
        `,
        [invitationId]
      );
    }

    await client.query("COMMIT");
    transactionStarted = false;

    return res.status(200).json({
      message:
        action === "accept"
          ? "Invitation accepted successfully."
          : "Invitation rejected successfully.",
    });

  } catch (error) {
    if (transactionStarted) {
      await client.query("ROLLBACK");
    }

    if (error.code === "23505") {
      return res.status(409).json({
        message: "You already belong to a thesis group.",
      });
    }

    return sendError(res, error, "Could not respond to invitation.");

  } finally {
    client.release();
  }
}



// CANCEL INVITATION
// DELETE /api/student-groups/invitations/:invitationId

async function cancelInvitation(req, res) {
  const invitationId = parseId(req.params.invitationId);

  if (!invitationId) {
    return res.status(400).json({
      message: "Invalid invitation ID.",
    });
  }

  const userId = getAuthenticatedUserId(req);

  if (userId === null || userId === undefined || userId === "") {
    return res.status(401).json({
      message: "Please log in again.",
    });
  }

  try {
    const enrollment = await getCurrentEnrollment(pool, userId);

    if (!enrollment) {
      return res.status(400).json({
        message: "You are not currently enrolled in a thesis session.",
      });
    }

    const result = await pool.query(
      `
      UPDATE thesis_group_invitations

      SET
          invitation_status = 'Cancelled',
          updated_at = NOW()

      WHERE invitation_id = $1
        AND invitation_status = 'Pending'
        AND (
            sender_enrollment_id = $2
            OR invitee_enrollment_id = $2
        )

      RETURNING invitation_id
      `,
      [invitationId, enrollment.enrollment_id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        message:
          "Pending invitation not found or you are not allowed to cancel it.",
      });
    }

    return res.status(200).json({
      message: "Invitation cancelled successfully.",
    });

  } catch (error) {
    return sendError(res, error, "Could not cancel invitation.");
  }
}



// REMOVE GROUP MEMBER
// DELETE /api/student-groups/:groupId/members/:enrollmentId

async function removeMember(req, res) {
  const groupId = parseId(req.params.groupId);
  const targetEnrollmentId = parseId(req.params.enrollmentId);

  if (!groupId || !targetEnrollmentId) {
    return res.status(400).json({
      message: "Invalid group or enrollment ID.",
    });
  }

  const userId = getAuthenticatedUserId(req);

  if (userId === null || userId === undefined || userId === "") {
    return res.status(401).json({
      message: "Please log in again.",
    });
  }

  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    const enrollment = await getCurrentEnrollment(client, userId);

    if (!enrollment) {
      throw createHttpError(
        "You are not currently enrolled in a thesis session."
      );
    }

    const groupResult = await client.query(
      `
      SELECT *
      FROM thesis_groups
      WHERE group_id = $1
      FOR UPDATE
      `,
      [groupId]
    );

    if (groupResult.rowCount === 0) {
      throw createHttpError("Group not found.", 404);
    }

    const group = groupResult.rows[0];

    if (
      Number(group.leader_enrollment_id) !==
      Number(enrollment.enrollment_id)
    ) {
      throw createHttpError(
        "Only the group leader can remove members.",
        403
      );
    }

    if (
      Number(targetEnrollmentId) ===
      Number(group.leader_enrollment_id)
    ) {
      throw createHttpError(
        "The group leader cannot be removed."
      );
    }

    const result = await client.query(
      `
      DELETE FROM thesis_group_members

      WHERE group_id = $1
        AND enrollment_id = $2
        AND thesis_session_id = $3

      RETURNING member_id
      `,
      [
        groupId,
        targetEnrollmentId,
        group.thesis_session_id,
      ]
    );

    if (result.rowCount === 0) {
      throw createHttpError("Group member not found.", 404);
    }

    await client.query("COMMIT");
    transactionStarted = false;

    return res.status(200).json({
      message: "Group member removed successfully.",
    });

  } catch (error) {
    if (transactionStarted) {
      await client.query("ROLLBACK");
    }

    return sendError(res, error, "Could not remove group member.");

  } finally {
    client.release();
  }
}



// DELETE GROUP
// DELETE /api/student-groups/:groupId


async function deleteGroup(req, res) {
  const groupId = parseId(req.params.groupId);

  if (!groupId) {
    return res.status(400).json({
      message: "Invalid group ID.",
    });
  }

  const userId = getAuthenticatedUserId(req);

  if (userId === null || userId === undefined || userId === "") {
    return res.status(401).json({
      message: "Please log in again.",
    });
  }

  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    const enrollment = await getCurrentEnrollment(client, userId);

    if (!enrollment) {
      throw createHttpError(
        "You are not currently enrolled in a thesis session."
      );
    }

    const groupResult = await client.query(
      `
      SELECT *
      FROM thesis_groups
      WHERE group_id = $1
      FOR UPDATE
      `,
      [groupId]
    );

    if (groupResult.rowCount === 0) {
      throw createHttpError("Group not found.", 404);
    }

    const group = groupResult.rows[0];

    if (
      Number(group.leader_enrollment_id) !==
      Number(enrollment.enrollment_id)
    ) {
      throw createHttpError(
        "Only the group leader can delete the group.",
        403
      );
    }

    await client.query(
      `
      DELETE FROM thesis_groups
      WHERE group_id = $1
      `,
      [groupId]
    );

    // Members and invitations are deleted automatically
    // through ON DELETE CASCADE.

    await client.query("COMMIT");
    transactionStarted = false;

    return res.status(200).json({
      message: "Group deleted successfully.",
    });

  } catch (error) {
    if (transactionStarted) {
      await client.query("ROLLBACK");
    }

    return sendError(res, error, "Could not delete group.");

  } finally {
    client.release();
  }
}

// EXPORT

module.exports = {
  getMyGroup,
  searchStudents,
  createGroup,
  sendInvitations,
  getMyInvitations,
  respondToInvitation,
  cancelInvitation,
  removeMember,
  deleteGroup,
};
