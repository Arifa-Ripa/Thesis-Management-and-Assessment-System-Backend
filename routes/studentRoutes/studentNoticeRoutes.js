
const express = require("express");
const router = express.Router();

const {
    getStudentNotices
} = require("../../controllers/studentControllers/studentNoticeController");

const {
    authenticateToken
} = require("../../middleware/authMiddleware");

// All routes require authentication
router.use(authenticateToken);

// Only students can access this endpoint
router.get("/", (req, res, next) => {
    if (req.user.account_type !== "student") {
        return res.status(403).json({
            message: "Access denied. Students only."
        });
    }

    next();
}, getStudentNotices);

module.exports = router;
