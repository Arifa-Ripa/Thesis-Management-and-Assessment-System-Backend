
const db = require("../../db");

// Get academic sessions where the logged-in teacher is a committee member
const getCommitteeProposalSessions = async (req, res) => {
  try {
    const userId = req.user.user_id;

    const query = `
      SELECT DISTINCT
        ac.session_id AS "sessionId",
        ac.session_name AS "session"
      FROM teachers t
      JOIN thesis_committees tc
        ON tc.chairman_teacher_id = t.teacher_id
        OR tc.external_examiner_teacher_id = t.teacher_id
      JOIN academic_sessions ac
        ON ac.session_id = tc.academic_session_id
      WHERE t.user_id = $1

      UNION

      SELECT DISTINCT
        ac.session_id AS "sessionId",
        ac.session_name AS "session"
      FROM teachers t
      JOIN thesis_committee_members tcm
        ON tcm.teacher_id = t.teacher_id
      JOIN thesis_committees tc
        ON tc.committee_id = tcm.committee_id
      JOIN academic_sessions ac
        ON ac.session_id = tc.academic_session_id
      WHERE t.user_id = $1

      ORDER BY "sessionId" DESC;
    `;

    const result = await db.query(query, [userId]);

    return res.status(200).json({
      success: true,
      sessions: result.rows,
    });
  } catch (error) {
    console.error("Get committee proposal sessions error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve committee sessions.",
    });
  }
};


// Get proposals for a session, only if the teacher belongs to its committee
const getCommitteeThesisProposals = async (req, res) => {
  try {
    const userId = req.user.user_id;
    const sessionId = Number(req.params.sessionId);

    if (!Number.isInteger(sessionId) || sessionId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid academic session.",
      });
    }

    // Verify that the logged-in teacher belongs to this session's committee
    const accessQuery = `
      SELECT 1
      FROM teachers t
      JOIN thesis_committees tc
        ON tc.chairman_teacher_id = t.teacher_id
        OR tc.external_examiner_teacher_id = t.teacher_id
      WHERE t.user_id = $1
        AND tc.academic_session_id = $2

      UNION

      SELECT 1
      FROM teachers t
      JOIN thesis_committee_members tcm
        ON tcm.teacher_id = t.teacher_id
      JOIN thesis_committees tc
        ON tc.committee_id = tcm.committee_id
      WHERE t.user_id = $1
        AND tc.academic_session_id = $2

      LIMIT 1;
    `;

    const accessResult = await db.query(accessQuery, [
      userId,
      sessionId,
    ]);

    if (accessResult.rows.length === 0) {
      return res.status(403).json({
        success: false,
        message: "You are not a member of this session's thesis committee.",
      });
    }

    // Retrieve submitted proposals and all students in each group
    const proposalQuery = `
      SELECT
        ts.submission_id AS "submissionId",
        ts.thesis_title AS "thesisTitle",
        ts.document_link AS "documentLink",
        ts.review_status AS "status",
        ts.submitted_at AS "submittedAt",
        ts.group_id AS "groupId",

        COALESCE(
          (
            SELECT json_agg(
              json_build_object(
                'name', ua.full_name,
                'registrationNo', st.registration_no
              )
              ORDER BY st.registration_no
            )
            FROM thesis_group_members tgm
            JOIN thesis_enrollments te
              ON te.enrollment_id = tgm.enrollment_id
            JOIN students st
              ON st.student_id = te.student_id
            JOIN user_accounts ua
              ON ua.user_id = st.user_id
            WHERE tgm.group_id = ts.group_id
          ),
          (
            SELECT json_agg(
              json_build_object(
                'name', ua.full_name,
                'registrationNo', st.registration_no
              )
            )
            FROM students st
            JOIN user_accounts ua
              ON ua.user_id = st.user_id
            WHERE st.user_id::TEXT = ts.student_user_id
          ),
          '[]'::json
        ) AS students

      FROM thesis_submissions ts
      WHERE ts.academic_session_id = $1
        AND LOWER(ts.submission_type) = 'proposal'
        AND ts.submitted_at IS NOT NULL
      ORDER BY ts.submitted_at DESC;
    `;

    const result = await db.query(proposalQuery, [sessionId]);

    return res.status(200).json({
      success: true,
      proposals: result.rows,
    });
  } catch (error) {
    console.error("Get committee thesis proposals error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve thesis proposals.",
    });
  }
};

module.exports = {
  getCommitteeProposalSessions,
  getCommitteeThesisProposals,
};
