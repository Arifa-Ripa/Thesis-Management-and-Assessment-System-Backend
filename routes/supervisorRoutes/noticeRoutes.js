
const express = require("express");
const router = express.Router();

const {
    getAssignedGroups,
    getDirectorNotices,
    getMyNotices,
    createNotice
} = require("../../controllers/teacherControllers/supervisorNoticeController");

const {
    authenticateToken,
    requireTeacherPortal
} = require("../../middleware/authMiddleware");

router.use(authenticateToken);
router.use(requireTeacherPortal);

// Get groups assigned to the logged-in supervisor.
router.get("/groups", getAssignedGroups);

// Get notices published by the Chairman.
router.get("/director", getDirectorNotices);

// Get notices created by the logged-in supervisor.
router.get("/", getMyNotices);

// Create a notice for selected groups.
router.post("/", createNotice);

module.exports = router;
