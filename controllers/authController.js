
const pool = require("../db");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

async function login(req, res) {
    const { email, password } = req.body;

    if (
        typeof email !== "string" ||
        typeof password !== "string" ||
        !email.trim() ||
        !password
    ) {
        return res.status(400).json({
            message: "Please enter your email and password.",
        });
    }

    try {
        const result = await pool.query(
            `SELECT user_id, full_name, email, account_type, password_hash
             FROM user_accounts
             WHERE LOWER(email) = LOWER($1)`,
            [email.trim()]
        );

        if (result.rowCount === 0) {
            return res.status(401).json({
                message: "Invalid email or password.",
            });
        }

        const user = result.rows[0];

        const passwordMatches = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!passwordMatches) {
            return res.status(401).json({
                message: "Invalid email or password.",
            });
        }

        if (!process.env.JWT_SECRET) {
            throw new Error("JWT_SECRET is not configured.");
        }

        // Check whether the user is an appointed faculty Chairman.
        // This applies to BOTH Director and Teacher accounts.
        let isChairman = false;

        if (
            user.account_type === "teacher" ||
            user.account_type === "director"
        ) {
            const chairmanResult = await pool.query(
                `SELECT EXISTS (
                    SELECT 1
                    FROM teachers t
                    INNER JOIN thesis_committees tc
                        ON tc.chairman_teacher_id = t.teacher_id
                    WHERE t.user_id = $1
                      AND t.teacher_category = 'faculty'
                ) AS is_chairman`,
                [user.user_id]
            );

            isChairman = chairmanResult.rows[0].is_chairman;
        }

        // Keep the original account role in the JWT.
        const token = jwt.sign(
            {
                user_id: user.user_id,
                account_type: user.account_type,
            },
            process.env.JWT_SECRET,
            { expiresIn: "8h" }
        );

        return res.json({
            message: "Login successful.",
            token,
            user: {
                id: user.user_id,
                name: user.full_name,
                email: user.email,
                account_type: user.account_type,
                is_chairman: isChairman,
            },
        });

    } catch (error) {
        console.error("Login error:", error);

        return res.status(500).json({
            message: "Unable to log in right now. Please try again.",
        });
    }
}

module.exports = { login };
