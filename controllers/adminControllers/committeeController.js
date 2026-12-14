
const pool = require("../../db");

// Common error handler
function sendError(res, error) {
  console.error("Committee API error:", error);

  if (error.code === "23503") {
    return res.status(400).json({
      message: "Selected session or teacher does not exist.",
    });
  }

  if (error.code === "23505") {
    return res.status(409).json({
      message:
        "A committee with these details already exists, or a member was duplicated.",
    });
  }

  return res.status(500).json({
    message: "Server error while processing committee.",
  });
}

// Get all academic sessions
const listSessions = async (_req, res) => {
  try {
    const result = await pool.query(`
      SELECT session_id, session_name
      FROM academic_sessions
      ORDER BY session_name DESC
    `);

    return res.status(200).json(result.rows);
  } catch (error) {
    return sendError(res, error);
  }
};

// Get all teachers
const listTeachers = async (_req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        t.teacher_id,
        t.teacher_category,
        t.designation,
        t.department,
        t.university,
        u.full_name,
        u.email
      FROM teachers t
      INNER JOIN user_accounts u
        ON u.user_id = t.user_id
      ORDER BY u.full_name ASC
    `);

    console.log(
      "Teachers fetched:",
      result.rowCount,
      "Categories:",
      [...new Set(result.rows.map(row => row.teacher_category))]
    );

    return res.status(200).json(result.rows);
  } catch (error) {
    return sendError(res, error);
  }
};

// Get all committees
const listCommittees = async (_req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        c.committee_id AS id,
        s.session_name AS session,
        c.academic_year AS "academicYear",
        c.department,

        c.chairman_teacher_id AS "chairmanId",
        chair_u.full_name AS chairman,
        chair.designation AS "chairmanDesignation",
        chair.department AS "chairmanDepartment",

        c.external_examiner_teacher_id AS "externalExaminerId",

        COALESCE(
          ext_u.full_name,
          c.manual_external_name
        ) AS "externalExaminer",

        COALESCE(
          ext.university,
          c.manual_external_university
        ) AS "externalExaminerUniversity",

        COALESCE(
          ext.department,
          c.manual_external_department
        ) AS "externalExaminerDepartment",

        c.group_count AS groups,

        COALESCE(members.members, '[]'::json) AS members

      FROM thesis_committees c

      INNER JOIN academic_sessions s
        ON s.session_id = c.academic_session_id

      LEFT JOIN teachers chair
        ON chair.teacher_id = c.chairman_teacher_id

      LEFT JOIN user_accounts chair_u
        ON chair_u.user_id = chair.user_id

      LEFT JOIN teachers ext
        ON ext.teacher_id = c.external_examiner_teacher_id

      LEFT JOIN user_accounts ext_u
        ON ext_u.user_id = ext.user_id

      LEFT JOIN LATERAL (
        SELECT json_agg(
          json_build_object(
            'id', t.teacher_id,
            'name', u.full_name,
            'designation', COALESCE(t.designation, '—'),
            'department', COALESCE(t.department, '—'),
            'role', 'Member'
          )
          ORDER BY u.full_name
        ) AS members

        FROM thesis_committee_members cm

        INNER JOIN teachers t
          ON t.teacher_id = cm.teacher_id

        INNER JOIN user_accounts u
          ON u.user_id = t.user_id

        WHERE cm.committee_id = c.committee_id
      ) members ON TRUE

      ORDER BY c.created_at DESC, c.committee_id DESC
    `);

    return res.status(200).json(result.rows);
  } catch (error) {
    return sendError(res, error);
  }
};

// Validate committee form
function validatePayload(body) {
  const {
    session,
    academicYear,
    department,
    chairmanId,
    externalExaminerId,
    manualExternalName,
    manualExternalUniversity,
    manualExternalDepartment,
    memberIds,
  } = body;

  const year = Number(academicYear);
  const chairman = Number(chairmanId);

  if (
    !session ||
    !Number.isInteger(year) ||
    year < 2000 ||
    !String(department || "").trim() ||
    chairmanId === null ||
    chairmanId === undefined ||
    chairmanId === "" ||
    !Number.isInteger(chairman) ||
    chairman <= 0
  ) {
    return "Session, valid academic year, department and chairman are required.";
  }

  const hasExisting =
    externalExaminerId !== null &&
    externalExaminerId !== undefined &&
    externalExaminerId !== "";

  const manualFields = [
    manualExternalName,
    manualExternalUniversity,
    manualExternalDepartment,
  ];

  const hasManual = manualFields.every(
    value => typeof value === "string" && value.trim()
  );

  const noManual = manualFields.every(
    value => value === null ||
      value === undefined ||
      value === ""
  );

  if (!((hasExisting && noManual) || (!hasExisting && hasManual))) {
    return "Choose an existing external examiner or provide all three manual external examiner fields.";
  }

  if (
    hasExisting &&
    (!Number.isInteger(Number(externalExaminerId)) ||
      Number(externalExaminerId) <= 0)
  ) {
    return "Invalid external examiner ID.";
  }

  if (
    !Array.isArray(memberIds) ||
    memberIds.length > 20 ||
    memberIds.some(
      id =>
        id === null ||
        id === undefined ||
        id === "" ||
        !Number.isInteger(Number(id)) ||
        Number(id) <= 0
    )
  ) {
    return "memberIds must be an array of up to 20 valid teacher IDs.";
  }

  const ids = memberIds.map(Number);

  if (new Set(ids).size !== ids.length) {
    return "A teacher cannot be selected more than once.";
  }

  if (ids.includes(chairman)) {
    return "The chairman cannot also be a general member.";
  }

  return null;
}

// Create or update committee
async function saveCommittee(req, res, update) {
  const validationError = validatePayload(req.body || {});

  if (validationError) {
    return res.status(400).json({
      message: validationError,
    });
  }

  const {
    session,
    academicYear,
    department,
    chairmanId,
    externalExaminerId,
    manualExternalName,
    manualExternalUniversity,
    manualExternalDepartment,
    memberIds,
  } = req.body;

  let client;

  try {
    client = await pool.connect();

    await client.query("BEGIN");

    // Check academic session
    const sessionResult = await client.query(
      `SELECT session_id
       FROM academic_sessions
       WHERE session_name = $1`,
      [String(session).trim()]
    );

    if (!sessionResult.rowCount) {
      throw Object.assign(
        new Error("Academic session was not found."),
        { httpStatus: 400 }
      );
    }

    // Check chairman
    const chairmanResult = await client.query(
      `SELECT teacher_id
       FROM teachers
       WHERE teacher_id = $1`,
      [Number(chairmanId)]
    );

    if (!chairmanResult.rowCount) {
      throw Object.assign(
        new Error("Selected chairman does not exist."),
        { httpStatus: 400 }
      );
    }

    const hasExternal =
      externalExaminerId !== null &&
      externalExaminerId !== undefined &&
      externalExaminerId !== "";

    // Validate external examiner
    if (hasExternal) {
      const externalResult = await client.query(
        `SELECT teacher_id
         FROM teachers
         WHERE teacher_id = $1
           AND LOWER(TRIM(teacher_category)) = 'external'`,
        [Number(externalExaminerId)]
      );

      if (!externalResult.rowCount) {
        throw Object.assign(
          new Error("Selected examiner must be an external teacher."),
          { httpStatus: 400 }
        );
      }
    }

    // Validate general members
    if (memberIds.length > 0) {
      const memberResult = await client.query(
        `SELECT teacher_id
         FROM teachers
         WHERE teacher_id = ANY($1::int[])`,
        [memberIds.map(Number)]
      );

      if (memberResult.rowCount !== memberIds.length) {
        throw Object.assign(
          new Error("One or more selected members do not exist."),
          { httpStatus: 400 }
        );
      }
    }

    const externalId = hasExternal
      ? Number(externalExaminerId)
      : null;

    const manualName = externalId
      ? null
      : manualExternalName.trim();

    const manualUniversity = externalId
      ? null
      : manualExternalUniversity.trim();

    const manualDepartment = externalId
      ? null
      : manualExternalDepartment.trim();

    let committeeId;

    if (update) {
      const result = await client.query(
        `UPDATE thesis_committees
         SET academic_session_id = $1,
             academic_year = $2,
             department = $3,
             chairman_teacher_id = $4,
             external_examiner_teacher_id = $5,
             manual_external_name = $6,
             manual_external_university = $7,
             manual_external_department = $8
         WHERE committee_id = $9
         RETURNING committee_id`,
        [
          sessionResult.rows[0].session_id,
          Number(academicYear),
          department.trim(),
          Number(chairmanId),
          externalId,
          manualName,
          manualUniversity,
          manualDepartment,
          Number(req.params.id),
        ]
      );

      if (!result.rowCount) {
        throw Object.assign(
          new Error("Committee not found."),
          { httpStatus: 404 }
        );
      }

      committeeId = result.rows[0].committee_id;

      await client.query(
        `DELETE FROM thesis_committee_members
         WHERE committee_id = $1`,
        [committeeId]
      );
    } else {
      const result = await client.query(
        `INSERT INTO thesis_committees (
          academic_session_id,
          academic_year,
          department,
          chairman_teacher_id,
          external_examiner_teacher_id,
          manual_external_name,
          manual_external_university,
          manual_external_department
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        RETURNING committee_id`,
        [
          sessionResult.rows[0].session_id,
          Number(academicYear),
          department.trim(),
          Number(chairmanId),
          externalId,
          manualName,
          manualUniversity,
          manualDepartment,
        ]
      );

      committeeId = result.rows[0].committee_id;
    }

    // Insert general members
    for (const memberId of memberIds.map(Number)) {
      await client.query(
        `INSERT INTO thesis_committee_members
          (committee_id, teacher_id)
         VALUES ($1, $2)`,
        [committeeId, memberId]
      );
    }

    await client.query("COMMIT");

    return res.status(update ? 200 : 201).json({
      message: update
        ? "Committee updated successfully."
        : "Committee created successfully.",
      id: committeeId,
    });

  } catch (error) {
    if (client) {
      await client.query("ROLLBACK").catch(() => {});
    }

    if (error.httpStatus) {
      return res.status(error.httpStatus).json({
        message: error.message,
      });
    }

    return sendError(res, error);
  } finally {
    if (client) {
      client.release();
    }
  }
}

const createCommittee = (req, res) =>
  saveCommittee(req, res, false);

const updateCommittee = (req, res) =>
  saveCommittee(req, res, true);

module.exports = {
  listSessions,
  listTeachers,
  listCommittees,
  createCommittee,
  updateCommittee,
};
