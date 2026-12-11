
const pool = require("../../db");
const bcrypt = require("bcryptjs");

const PASSWORD_ROUNDS = 12;

// Check that the logged-in account is a teacher.

function isTeacher(req, res) {
    const accountType = req.user?.account_type;

    if (
        !["teacher", "director"].includes(accountType) ||
        !req.teacher?.teacher_id
    ) {
        res.status(403).json({
            message: "Access denied. Teacher Portal access required."
        });

        return false;
    }

    return true;
}



// GET SUPERVISOR PROFILE
async function getSupervisorProfile(req, res) {
  if (!isTeacher(req, res)) return;

  try {
    const result = await pool.query(
      `SELECT
          u.user_id,
          u.full_name AS name,
          u.email,
          u.phone,
          t.designation,
          t.department,
          t.teacher_category,
          t.university
       FROM user_accounts u
       INNER JOIN teachers t
          ON t.user_id = u.user_id
       WHERE u.user_id = $1
        
         AND u.is_active = TRUE`,
      [req.user.user_id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        message: "Teacher profile not found.",
      });
    }

    return res.status(200).json({
      profile: result.rows[0],
    });
  } catch (error) {
    console.error("Get supervisor profile error:", error);

    return res.status(500).json({
      message: "Unable to load profile.",
    });
  }
}


// UPDATE SUPERVISOR PROFILE
async function updateSupervisorProfile(req, res) {
  if (!isTeacher(req, res)) return;

  const { name, email, phone } = req.body;

  if (
    typeof name !== "string" ||
    typeof email !== "string" ||
    (phone !== undefined && phone !== null && typeof phone !== "string")
  ) {
    return res.status(400).json({
      message: "Invalid profile information.",
    });
  }

  const cleanName = name.trim();
  const cleanEmail = email.trim().toLowerCase();
  const cleanPhone = phone ? phone.trim() : null;

  if (!cleanName || !cleanEmail) {
    return res.status(400).json({
      message: "Name and email are required.",
    });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  if (!emailRegex.test(cleanEmail)) {
    return res.status(400).json({
      message: "Please enter a valid email address.",
    });
  }

  try {
    const result = await pool.query(
      `UPDATE user_accounts
       SET
          full_name = $1,
          email = $2,
          phone = $3,
          updated_at = CURRENT_TIMESTAMP
       WHERE user_id = $4
         
         AND is_active = TRUE
       RETURNING user_id, full_name AS name, email, phone`,
      [cleanName, cleanEmail, cleanPhone, req.user.user_id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        message: "Teacher account not found.",
      });
    }

    return res.status(200).json({
      message: "Profile updated successfully.",
      profile: result.rows[0],
    });
  } catch (error) {
    console.error("Update supervisor profile error:", error);

    if (error.code === "23505") {
      return res.status(409).json({
        message: "This email address is already used by another account.",
      });
    }

    return res.status(500).json({
      message: "Unable to update profile.",
    });
  }
}


// CHANGE SUPERVISOR PASSWORD
async function changeSupervisorPassword(req, res) {
  if (!isTeacher(req, res)) return;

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
      message: "New password must be at least 8 characters long.",
    });
  }

  if (current === newPassword) {
    return res.status(400).json({
      message: "New password must be different from the current password.",
    });
  }

  try {
    const result = await pool.query(
      `SELECT password_hash
       FROM user_accounts
       WHERE user_id = $1
         
         AND is_active = TRUE`,
      [req.user.user_id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        message: "Teacher account not found.",
      });
    }

    const passwordMatches = await bcrypt.compare(
      current,
      result.rows[0].password_hash
    );

    if (!passwordMatches) {
      return res.status(401).json({
        message: "Your current password is incorrect.",
      });
    }

    const hashedPassword = await bcrypt.hash(
      newPassword,
      PASSWORD_ROUNDS
    );

    await pool.query(
      `UPDATE user_accounts
       SET
          password_hash = $1,
          updated_at = CURRENT_TIMESTAMP
       WHERE user_id = $2
         AND account_type = 'teacher'
         AND is_active = TRUE`,
      [hashedPassword, req.user.user_id]
    );

    return res.status(200).json({
      message: "Password changed successfully.",
    });
  } catch (error) {
    console.error("Change supervisor password error:", error);

    return res.status(500).json({
      message: "Unable to change password.",
    });
  }
}

module.exports = {
  getSupervisorProfile,
  updateSupervisorProfile,
  changeSupervisorPassword,
};
