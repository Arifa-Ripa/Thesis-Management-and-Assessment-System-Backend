const pool = require("../../db");

//GET ALL COMMITTEES
const getCommittees = async (req, res) => {
  try {
    //Fetching all academic sessions and their committee information.
    const committeeQuery = `
      SELECT
        ac.session_id,
        ac.session_name,

        tc.committee_id,
        tc.academic_year,
        tc.department,
        tc.group_count,

        -- Chairman
        chairman.teacher_id AS chairman_teacher_id,
        chairman_user.full_name AS chairman_name,
        chairman.designation AS chairman_designation,
        chairman.department AS chairman_department,
        chairman.university AS chairman_university,

        -- External examiner (registered teacher)
        external_teacher.teacher_id AS external_teacher_id,
        external_user.full_name AS external_name,
        external_teacher.designation AS external_designation,
        external_teacher.department AS external_department,
        external_teacher.university AS external_university,

        -- External examiner (manually entered)
        tc.manual_external_name,
        tc.manual_external_university,
        tc.manual_external_department

      FROM academic_sessions ac

      LEFT JOIN thesis_committees tc
        ON tc.academic_session_id = ac.session_id

      LEFT JOIN teachers chairman
        ON chairman.teacher_id = tc.chairman_teacher_id

      LEFT JOIN user_accounts chairman_user
        ON chairman_user.user_id = chairman.user_id

      LEFT JOIN teachers external_teacher
        ON external_teacher.teacher_id = tc.external_examiner_teacher_id

      LEFT JOIN user_accounts external_user
        ON external_user.user_id = external_teacher.user_id

      ORDER BY ac.session_name DESC, tc.academic_year DESC;
    `;

    const committeeResult = await pool.query(committeeQuery);

    //Fetch all departmental committee members.
    const membersQuery = `
      SELECT
        tcm.committee_id,
        t.teacher_id,
        ua.full_name AS name,
        t.designation,
        t.department,
        t.university

      FROM thesis_committee_members tcm

      JOIN teachers t
        ON t.teacher_id = tcm.teacher_id

      JOIN user_accounts ua
        ON ua.user_id = t.user_id

      ORDER BY ua.full_name ASC;
    `;

    const membersResult = await pool.query(membersQuery);

    // Group members by committee ID.
    const membersByCommittee = {};

    membersResult.rows.forEach((member) => {
      if (!membersByCommittee[member.committee_id]) {
        membersByCommittee[member.committee_id] = [];
      }

      membersByCommittee[member.committee_id].push({
        id: member.teacher_id,
        name: member.name,
        designation: member.designation,
        department: member.department,
        university: member.university,
      });
    });

    // Format the committee data.
    const committees = committeeResult.rows
      .filter((row) => row.committee_id !== null)
      .map((row) => {
        let externalMember = null;

        if (row.external_teacher_id) {
          externalMember = {
            id: row.external_teacher_id,
            name: row.external_name,
            designation: row.external_designation,
            department: row.external_department,
            university: row.external_university,
            source: "teacher",
          };
        } else if (row.manual_external_name) {
          externalMember = {
            id: null,
            name: row.manual_external_name,
            designation: "External Examiner",
            department: row.manual_external_department,
            university: row.manual_external_university,
            source: "manual",
          };
        }

        return {
          committeeId: row.committee_id,
          sessionId: row.session_id,
          session: row.session_name,
          academicYear: row.academic_year,
          department: row.department,
          groupCount: row.group_count,

          chairman: {
            id: row.chairman_teacher_id,
            name: row.chairman_name,
            designation: row.chairman_designation,
            department: row.chairman_department,
            university: row.chairman_university,
          },

          members: membersByCommittee[row.committee_id] || [],

          externalMember,
        };
      });

    // Return all sessions, including sessions without a committee.
    const sessions = committeeResult.rows.map((row) => ({
      sessionId: row.session_id,
      session: row.session_name,
    }));

    // Remove duplicate sessions.
    const uniqueSessions = [
      ...new Map(
        sessions.map((session) => [session.sessionId, session])
      ).values(),
    ];

    return res.status(200).json({
      success: true,
      sessions: uniqueSessions,
      committees,
    });
  } catch (error) {
    console.error("Get committees error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch committee details.",
      error: error.message,
    });
  }
};

module.exports = {
  getCommittees,
};