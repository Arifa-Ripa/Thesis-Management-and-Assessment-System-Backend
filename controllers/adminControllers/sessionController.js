
const pool = require("../../db");


const getAllSessions = async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        session_id,
        session_name,
        created_at
      FROM academic_sessions
      ORDER BY created_at DESC, session_id DESC
    `);

    const sessions = result.rows.map((row) => ({
      id: row.session_id,
      session: row.session_name,
      createdAt: row.created_at,
    }));

    return res.status(200).json(sessions);
  } catch (error) {
    console.error("Error fetching sessions:", error.message);

    return res.status(500).json({
      message: "Failed to fetch academic sessions.",
    });
  }
};


const createSession = async (req, res) => {
  try {
    const sessionName =
      typeof req.body.session === "string"
        ? req.body.session.trim()
        : "";

    if (!sessionName) {
      return res.status(400).json({
        message: "Academic session is required.",
      });
    }

    if (sessionName.length > 20) {
      return res.status(400).json({
        message: "Academic session cannot exceed 20 characters.",
      });
    }

    const result = await pool.query(
      `INSERT INTO academic_sessions (session_name)
       VALUES ($1)
       RETURNING session_id, session_name, created_at`,
      [sessionName]
    );

    const row = result.rows[0];

    return res.status(201).json({
      message: "Academic session created successfully.",
      session: {
        id: row.session_id,
        session: row.session_name,
        createdAt: row.created_at,
      },
    });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({
        message: "This academic session already exists.",
      });
    }

    console.error("Error creating session:", error.message);

    return res.status(500).json({
      message: "Failed to create academic session.",
    });
  }
};

module.exports = {
  getAllSessions,
  createSession,
};
