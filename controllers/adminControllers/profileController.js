
const bcrypt = require("bcryptjs");
const pool = require("../../db");

const PASSWORD_ROUNDS = 12;

// Get the logged-in system administrator's profile.
async function getProfile(req, res) {
  try {
    if (req.user.account_type !== "system_admin") {
      return res.status(403).json({
        message: "Only the system administrator can access this profile.",
      });
    }

    const result = await pool.query(
      `SELECT
          u.user_id AS id,
          u.full_name AS name,
          u.email,
          u.phone,
          u.account_type AS "accountType",
          COALESCE(t.department, 'Software Engineering') AS department
       FROM user_accounts u
       LEFT JOIN teachers t ON t.user_id = u.user_id
       WHERE u.user_id = $1`,
      [req.user.user_id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        message: "Profile not found.",
      });
    }

    const user = result.rows[0];

    return res.status(200).json({
      message: "Profile retrieved successfully.",
      profile: {
        ...user,
        role: "System Admin",
      },
    });
  } catch (error) {
    console.error("Get profile error:", error);

    return res.status(500).json({
      message: "Failed to retrieve profile.",
    });
  }
}

// Update the logged-in administrator's personal information.
async function updateProfile(req, res) {
  try {
    if (req.user.account_type !== "system_admin") {
      return res.status(403).json({
        message: "Only the system administrator can update this profile.",
      });
    }

    const { name, email, phone } = req.body;

    if (
      typeof name !== "string" ||
      typeof email !== "string" ||
      typeof phone !== "string" ||
      !name.trim() ||
      !email.trim() ||
      !phone.trim()
    ) {
      return res.status(400).json({
        message: "Name, email, and phone number are required.",
      });
    }

    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    const cleanPhone = phone.trim();

    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailPattern.test(cleanEmail)) {
      return res.status(400).json({
        message: "Please enter a valid email address.",
      });
    }

    const result = await pool.query(
      `UPDATE user_accounts
       SET
         full_name = $1,
         email = $2,
         phone = $3,
         updated_at = CURRENT_TIMESTAMP
       WHERE user_id = $4
       RETURNING
         user_id AS id,
         full_name AS name,
         email,
         phone,
         account_type AS "accountType"`,
      [cleanName, cleanEmail, cleanPhone, req.user.user_id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        message: "Profile not found.",
      });
    }

    return res.status(200).json({
      message: "Profile updated successfully.",
      profile: {
        ...result.rows[0],
        department: "Software Engineering",
        role: "System Admin",
      },
    });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({
        message: "An account with this email already exists.",
      });
    }

    console.error("Update profile error:", error);

    return res.status(500).json({
      message: "Failed to update profile.",
    });
  }
}

// Change the logged-in administrator's password.
async function changePassword(req, res) {
  try {
    if (req.user.account_type !== "system_admin") {
      return res.status(403).json({
        message: "Only the system administrator can change this password.",
      });
    }

    const { current, newPassword, confirm } = req.body;

    if (
      typeof current !== "string" ||
      typeof newPassword !== "string" ||
      typeof confirm !== "string" ||
      !current ||
      !newPassword ||
      !confirm
    ) {
      return res.status(400).json({
        message: "Please fill in all password fields.",
      });
    }

    if (newPassword !== confirm) {
      return res.status(400).json({
        message: "New passwords do not match.",
      });
    }

    if (newPassword.length < 8) {
      return res.status(400).json({
        message: "The new password must contain at least 8 characters.",
      });
    }

    if (current === newPassword) {
      return res.status(400).json({
        message: "The new password must be different from the current password.",
      });
    }

    const result = await pool.query(
      `SELECT password_hash
       FROM user_accounts
       WHERE user_id = $1`,
      [req.user.user_id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        message: "Account not found.",
      });
    }

    const isCurrentPasswordCorrect = await bcrypt.compare(
      current,
      result.rows[0].password_hash
    );

    if (!isCurrentPasswordCorrect) {
      return res.status(400).json({
        message: "Your current password is incorrect.",
      });
    }

    const newPasswordHash = await bcrypt.hash(
      newPassword,
      PASSWORD_ROUNDS
    );

    await pool.query(
      `UPDATE user_accounts
       SET
         password_hash = $1,
         password_changed = TRUE,
         updated_at = CURRENT_TIMESTAMP
       WHERE user_id = $2`,
      [newPasswordHash, req.user.user_id]
    );

    return res.status(200).json({
      message: "Password changed successfully.",
    });
  } catch (error) {
    console.error("Change password error:", error);

    return res.status(500).json({
      message: "Failed to change password.",
    });
  }
}

module.exports = {
  getProfile,
  updateProfile,
  changePassword,
};
