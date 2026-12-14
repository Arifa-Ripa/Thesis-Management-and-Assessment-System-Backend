
const bcrypt = require("bcryptjs");
const pool = require("../../db");

const PASSWORD_ROUNDS = 12;

// Shared authorization condition:
// 1. Director accounts are allowed.
// 2. Teacher accounts are allowed only if they are faculty
//    and appointed as a thesis committee chairman.
const AUTHORIZED_ACCOUNT_CONDITION = `
    (
        ua.account_type = 'director'
        OR (
            ua.account_type = 'teacher'
            AND EXISTS (
                SELECT 1
                FROM teachers t
                JOIN thesis_committees tc
                    ON tc.chairman_teacher_id = t.teacher_id
                WHERE t.user_id = ua.user_id
                  AND t.teacher_category = 'faculty'
            )
        )
    )
`;

// GET AUTHORIZED PROFILE
async function getDirectorProfile(req, res) {
    try {
        const result = await pool.query(
            `SELECT
                ua.user_id AS id,
                ua.full_name AS name,
                ua.email,
                ua.phone,
                ua.account_type AS "accountType",
                COALESCE(
                    (
                        SELECT NULLIF(t.department, '')
                        FROM teachers t
                        WHERE t.user_id = ua.user_id
                        LIMIT 1
                    ),
                    'Software Engineering'
                ) AS department,
                CASE
                    WHEN ua.account_type = 'director' THEN 'Director'
                    ELSE 'Chairman'
                END AS role
             FROM user_accounts ua
             WHERE ua.user_id = $1
               AND ua.is_active = TRUE
               AND ${AUTHORIZED_ACCOUNT_CONDITION}`,
            [req.user.user_id]
        );

        if (result.rows.length === 0) {
            return res.status(403).json({
                message: "You are not authorized to access this profile."
            });
        }

        return res.status(200).json({
            message: "Profile retrieved successfully.",
            profile: result.rows[0]
        });

    } catch (error) {
        console.error("Get profile error:", error);

        return res.status(500).json({
            message: "Failed to retrieve profile."
        });
    }
}


// UPDATE AUTHORIZED PROFILE
async function updateDirectorProfile(req, res) {
    try {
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
                message: "Name, email, and phone number are required."
            });
        }

        const cleanName = name.trim();
        const cleanEmail = email.trim().toLowerCase();
        const cleanPhone = phone.trim();

        const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

        if (!emailPattern.test(cleanEmail)) {
            return res.status(400).json({
                message: "Please enter a valid email address."
            });
        }

        // Verify that this account is authorized.
        const authorizedAccount = await pool.query(
            `SELECT ua.user_id
             FROM user_accounts ua
             WHERE ua.user_id = $1
               AND ua.is_active = TRUE
               AND ${AUTHORIZED_ACCOUNT_CONDITION}`,
            [req.user.user_id]
        );

        if (authorizedAccount.rows.length === 0) {
            return res.status(403).json({
                message: "You are not authorized to update this profile."
            });
        }

        await pool.query(
            `UPDATE user_accounts
             SET
                full_name = $1,
                email = $2,
                phone = $3,
                updated_at = CURRENT_TIMESTAMP
             WHERE user_id = $4
               AND is_active = TRUE`,
            [
                cleanName,
                cleanEmail,
                cleanPhone,
                req.user.user_id
            ]
        );

        // Return the updated profile in the same format as GET.
        const updatedProfile = await pool.query(
            `SELECT
                ua.user_id AS id,
                ua.full_name AS name,
                ua.email,
                ua.phone,
                ua.account_type AS "accountType",
                COALESCE(
                    (
                        SELECT NULLIF(t.department, '')
                        FROM teachers t
                        WHERE t.user_id = ua.user_id
                        LIMIT 1
                    ),
                    'Software Engineering'
                ) AS department,
                CASE
                    WHEN ua.account_type = 'director' THEN 'Director'
                    ELSE 'Chairman'
                END AS role
             FROM user_accounts ua
             WHERE ua.user_id = $1`,
            [req.user.user_id]
        );

        return res.status(200).json({
            message: "Profile updated successfully.",
            profile: updatedProfile.rows[0]
        });

    } catch (error) {
        if (error.code === "23505") {
            return res.status(409).json({
                message: "An account with this email already exists."
            });
        }

        console.error("Update profile error:", error);

        return res.status(500).json({
            message: "Failed to update profile."
        });
    }
}


// CHANGE AUTHORIZED ACCOUNT PASSWORD
async function changeDirectorPassword(req, res) {
    try {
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
                message: "Please fill in all password fields."
            });
        }

        if (newPassword !== confirm) {
            return res.status(400).json({
                message: "New passwords do not match."
            });
        }

        if (newPassword.length < 8) {
            return res.status(400).json({
                message: "The new password must contain at least 8 characters."
            });
        }

        if (current === newPassword) {
            return res.status(400).json({
                message: "The new password must be different from the current password."
            });
        }

        const accountResult = await pool.query(
            `SELECT ua.password_hash
             FROM user_accounts ua
             WHERE ua.user_id = $1
               AND ua.is_active = TRUE
               AND ${AUTHORIZED_ACCOUNT_CONDITION}`,
            [req.user.user_id]
        );

        if (accountResult.rows.length === 0) {
            return res.status(403).json({
                message: "You are not authorized to change this password."
            });
        }

        const isCurrentPasswordCorrect = await bcrypt.compare(
            current,
            accountResult.rows[0].password_hash
        );

        if (!isCurrentPasswordCorrect) {
            return res.status(400).json({
                message: "Your current password is incorrect."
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
             WHERE user_id = $2
               AND is_active = TRUE`,
            [newPasswordHash, req.user.user_id]
        );

        return res.status(200).json({
            message: "Password changed successfully."
        });

    } catch (error) {
        console.error("Change password error:", error);

        return res.status(500).json({
            message: "Failed to change password."
        });
    }
}


module.exports = {
    getDirectorProfile,
    updateDirectorProfile,
    changeDirectorPassword
};
