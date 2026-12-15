
const express = require("express");
const router = express.Router();

const {
    authenticateToken,
    requireChairmanPortal
} = require("../../middleware/authMiddleware");

const {
    getAllNotices,
    getChairmanSessions,
    createNotice,
    updateNotice,
    deleteNotice,
    getMyNotices
} = require("../../controllers/directorControllers/noticeController");

// Logged-in user's recipient notifications.
// Keep this before Chairman-only middleware.
router.get(
    "/my",
    authenticateToken,
    getMyNotices
);

// Chairman-only notice management routes.
router.use(authenticateToken, requireChairmanPortal);

router.get("/", getAllNotices);

router.get(
    "/chairman-sessions",
    getChairmanSessions
);

router.post("/", createNotice);

router.put("/:noticeId", updateNotice);

router.delete("/:noticeId", deleteNotice);

module.exports = router;
